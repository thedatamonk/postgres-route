// Reads one page with pageinspect. The page is fetched once and then picked apart,
// so everything shown comes from the same moment.
import type { BtreeItem, HeapItem, ItemPointer, PageContents, PageRef } from "@pgroute/shared";
import { query } from "./db.ts";
import { bitNames, decodeKey, decodeValue, linePointers, type Column } from "./decode.ts";

const FORKS = ["main", "fsm", "vm", "init"];
const BTREE_FLAGS = ["leaf", "root", "deleted", "meta", "half dead", "split end", "has dead items", "incomplete split", "full transaction id"];
const NO_BLOCK = [0, 0xffffffff]; // how a B-tree page says "no neighbour"

function pointer(tid: string): ItemPointer {
  const [, block, lp] = /^\((\d+),(\d+)\)$/.exec(tid)!;
  return { block: Number(block), lp: Number(lp) };
}

/** Null if the relation or the block is not there (any more). */
export async function readPage({ rel, fork, block }: PageRef): Promise<PageContents | null> {
  const [info] = await query<{ oid: number; name: string; kind: string; am: string | null; table: number | null; blocks: number }>(
    `SELECT c.oid, c.oid::regclass::text AS name, c.relkind AS kind, am.amname AS am,
            pg_relation_filenode(i.indrelid) AS table,
            (pg_relation_size(c.oid, $2) / 8192)::float8 AS blocks
     FROM pg_class c LEFT JOIN pg_am am ON am.oid = c.relam LEFT JOIN pg_index i ON i.indexrelid = c.oid
     WHERE c.oid = pg_filenode_relation(0, $1)`,
    [rel, FORKS[fork]],
  );
  if (!info || block >= info.blocks) return null;

  const [pool] = await query<{ cached: boolean }>(
    `SELECT EXISTS (SELECT FROM pg_buffercache
       WHERE reldatabase = (SELECT oid FROM pg_database WHERE datname = current_database())
         AND relfilenode = $1 AND relforknumber = $2 AND relblocknumber = $3) AS cached`,
    [rel, fork, block],
  );
  const [read] = await query<{ raw: Buffer }>("SELECT get_raw_page($1, $2, $3) AS raw", [info.name, FORKS[fork], block]);
  const raw = read!.raw;
  const [header] = await query<{ lsn: string; lower: number; upper: number; special: number; pagesize: number; flags: number }>(
    "SELECT * FROM page_header($1::bytea)",
    [raw],
  );

  const body = async (): Promise<PageContents["body"]> => {
    if (fork !== 0 || header!.upper === 0) return { kind: "other" }; // upper = 0: a page that was never filled in
    const heap = info.am === "heap" && "rtm".includes(info.kind);
    if (!heap && info.am !== "btree") return { kind: "other" };
    if (!heap && block === 0)
      return {
        kind: "btree meta",
        root: raw.readUInt32LE(32), level: raw.readUInt32LE(36),
        fastRoot: raw.readUInt32LE(40), fastLevel: raw.readUInt32LE(44),
      };
    const columns = await query<Column & { dropped: boolean }>(
      `SELECT a.attname AS name, coalesce(t.typname, '') AS type, a.attlen AS len, a.attalign AS align, a.attisdropped AS dropped
       FROM pg_attribute a LEFT JOIN pg_type t ON t.oid = a.atttypid
       WHERE a.attrelid = $1 AND a.attnum > 0 ORDER BY a.attnum`,
      [info.oid],
    );
    return heap ? heapBody(raw, info.oid, columns) : btreeBody(raw, info.table!, columns);
  };

  return {
    rel, fork, block,
    name: info.name,
    readAt: new Date().toISOString(),
    wasInPool: pool!.cached,
    header: {
      lsn: header!.lsn, lower: header!.lower, upper: header!.upper, special: header!.special, size: header!.pagesize,
      flags: bitNames(header!.flags, ["has free line pointers", "page full", "all visible"]),
    },
    body: await body(),
  };
}

async function heapBody(raw: Buffer, oid: number, columns: (Column & { dropped: boolean })[]): Promise<PageContents["body"]> {
  const rows = await query<{ lp: number; xmin: number; xmax: number; ctid: string; stored: number; flags: string[]; attrs: (Buffer | null)[] }>(
    `SELECT lp, t_xmin::text::float8 AS xmin, t_xmax::text::float8 AS xmax, t_ctid::text AS ctid,
            t_infomask2 & 2047 AS stored, f.raw_flags AS flags, t_attrs AS attrs
     FROM heap_page_item_attrs($1::bytea, $2::oid::regclass),
          LATERAL heap_tuple_infomask_flags(t_infomask, t_infomask2) f
     WHERE t_xmin IS NOT NULL`,
    [raw, oid],
  );
  const byLp = new Map(rows.map((r) => [r.lp, r]));
  const items = linePointers(raw).map(({ lp, state, offset, length }): HeapItem => {
    const row = byLp.get(lp);
    return {
      lp, state, length,
      offset: length ? offset : 0,
      redirectTo: state === "redirect" ? offset : null, // a redirect keeps its target here
      xmin: row?.xmin ?? null,
      xmax: row?.xmax ?? null,
      ctid: row ? pointer(row.ctid) : null,
      flags: row?.flags ?? [],
      values: row
        ? columns.flatMap((c, i) => {
            if (c.dropped) return [];
            if (i >= row.stored) return ["(added later)"]; // ALTER TABLE ADD COLUMN does not rewrite old rows
            const value = row.attrs[i];
            return [value ? decodeValue(c.type, c.len, value) : "null"];
          })
        : null,
    };
  });
  return { kind: "heap", columns: columns.filter((c) => !c.dropped).map((c) => c.name), items };
}

async function btreeBody(raw: Buffer, table: number, columns: Column[]): Promise<PageContents["body"]> {
  // The last 16 bytes: left and right neighbour, level, flags.
  const special = raw.readUInt16LE(16);
  const [prev, next, level] = [0, 4, 8].map((o) => raw.readUInt32LE(special + o)) as [number, number, number];
  const flags = raw.readUInt16LE(special + 12);
  const neighbour = (block: number) => (NO_BLOCK.includes(block) ? null : block);

  const rows = flags & 4 ? [] : await query<{ itemoffset: number; ctid: string; nulls: boolean; data: string; htid: string | null; tids: string | null }>(
    "SELECT itemoffset, ctid::text, nulls, data, htid::text, array_to_string(tids, ' ') AS tids FROM bt_page_items($1::bytea)",
    [raw],
  );
  const byLp = new Map(rows.map((r) => [r.itemoffset, r]));
  const items = linePointers(raw).map((pointerItem): BtreeItem => {
    const row = byLp.get(pointerItem.lp);
    const role = neighbour(next) !== null && pointerItem.lp === 1 ? "high key" : level === 0 ? "row" : "child";
    const data = Buffer.from((row?.data ?? "").replaceAll(" ", ""), "hex");
    const tids = row?.tids ? row.tids.split(" ") : row?.htid ? [row.htid] : [];
    return {
      ...pointerItem,
      role,
      // ponytail: keys with nulls are shown as bytes, decoding them needs the null bitmap.
      key: row?.nulls ? `0x${data.toString("hex")} (has nulls)` : decodeKey(columns, data).join(", "),
      rows: role === "row" ? tids.map(pointer) : [],
      child: role === "child" && row ? pointer(row.ctid).block : null,
    };
  });
  return {
    kind: "btree", table, level, prev: neighbour(prev), next: neighbour(next),
    flags: bitNames(flags, BTREE_FLAGS), items,
  };
}
