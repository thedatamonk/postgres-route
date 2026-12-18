// Decodes the raw bytes of a page that pageinspect does not decode for us. Pure functions.
// Numbers are little-endian, as on the arm64 and x86 machines this runs on.
import type { LpState } from "@pgroute/shared";

export interface Column {
  name: string;
  type: string; // pg_type.typname
  len: number; // bytes, -1 = variable
  align: string; // c = 1, s = 2, i = 4, d = 8 bytes
}

const LP_STATES: LpState[] = ["unused", "normal", "redirect", "dead"];

/** The line pointer array: 4 bytes per item, right after the 24-byte page header. */
export function linePointers(page: Buffer): { lp: number; state: LpState; offset: number; length: number }[] {
  const lower = page.readUInt16LE(12);
  return Array.from({ length: Math.max(Math.floor((lower - 24) / 4), 0) }, (_, i) => {
    const v = page.readUInt32LE(24 + 4 * i);
    return { lp: i + 1, offset: v & 0x7fff, state: LP_STATES[(v >>> 15) & 3]!, length: v >>> 17 };
  });
}

/** Names of the bits that are set. */
export const bitNames = (bits: number, names: string[]): string[] => names.filter((_, i) => bits & (1 << i));

const hex = (b: Buffer) => `0x${b.toString("hex")}`;
const EPOCH = Date.UTC(2000, 0, 1); // Postgres counts dates from here
const isTime = (ms: number) => Math.abs(ms) < 8.64e15; // what a JS Date can hold; also rules out "infinity"

/** One column's bytes as text. Types we do not decode are shown as hex. */
export function decodeValue(type: string, len: number, b: Buffer): string {
  if (len === -1) {
    // Variable length values start with their length, in 1 or 4 bytes. The lowest bits say which.
    if (b[0] === 1) return "(stored in the TOAST table)";
    if (!(b[0]! & 1) && b[0]! & 2) return "(compressed)";
    b = b.subarray(b[0]! & 1 ? 1 : 4);
  }
  switch (type) {
    case "int2": return String(b.readInt16LE());
    case "int4": return String(b.readInt32LE());
    case "int8": return String(b.readBigInt64LE());
    case "oid": return String(b.readUInt32LE());
    case "float4": return String(b.readFloatLE());
    case "float8": return String(b.readDoubleLE());
    case "bool": return b[0] ? "true" : "false";
    case "text": case "varchar": case "bpchar": return b.toString("utf8");
    case "name": return b.toString("utf8").replace(/\0+$/, "");
    case "date": {
      const ms = EPOCH + b.readInt32LE() * 86_400_000;
      return isTime(ms) ? new Date(ms).toISOString().slice(0, 10) : hex(b);
    }
    case "timestamp": case "timestamptz": {
      const ms = EPOCH + Number(b.readBigInt64LE() / 1000n);
      return isTime(ms) ? new Date(ms).toISOString().slice(0, 19).replace("T", " ") + (type === "timestamptz" ? "+00" : "") : hex(b);
    }
    // ponytail: numeric, arrays, json and the rest stay hex. Add a case when a table needs one.
    default: return hex(b);
  }
}

const ALIGN: Record<string, number> = { c: 1, s: 2, i: 4, d: 8 };

/** The key columns of an index entry without nulls. Entries on upper pages may hold only the first columns. */
export function decodeKey(columns: Column[], data: Buffer): string[] {
  const values: string[] = [];
  let at = 0;
  for (const { type, len, align } of columns) {
    const aligned = Math.ceil(at / ALIGN[align]!) * ALIGN[align]!;
    let size = len;
    if (len === -1) {
      // Short values are not aligned. A zero byte here is padding before a long one.
      if (at < data.length && data[at]! & 1) size = data[at]! >> 1;
      else {
        at = aligned;
        if (at + 4 > data.length) break;
        size = data.readUInt32LE(at) >>> 2;
      }
    } else at = aligned;
    if (size <= 0 || at + size > data.length) break;
    values.push(decodeValue(type, len, data.subarray(at, at + size)));
    at += size;
  }
  return values;
}
