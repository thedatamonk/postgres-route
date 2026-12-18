# Postgres Workbench: project brief

A "microscope" into Postgres. You type any SQL into a workbench, and live views show what that request did under the hood: which pages it touched, what entered or changed in the buffer pool, what the OS page cache held, what WAL it wrote, and what the touched pages look like inside.

The goal is learning by applying. It should turn database-internals concepts into things you can see on a real Postgres.

---

## 1. Background: concepts the tool should make visible

These come from a study session on Hussein Nasser's article [Database Pages – A deep dive](https://hnasr.substack.com/p/database-pages-a-deep-dive) (third-party blog) and the official docs.

| Concept | What the tool should show |
|---|---|
| Fixed-size pages (Postgres: 8 KB) | Tables and indexes as arrays of pages. Page *n* is at offset *n* × 8192. |
| Files on disk | One file per table/index, split into 1 GB segments (`16384`, `16384.1`, ...), plus `_fsm` and `_vm` side files. |
| Page layout | 24-byte header, 4-byte line pointers (offset, length) growing forward, tuples growing backward from the end, special space (B-tree sibling links). |
| `ctid` (page, slot) | Which page and slot each row came from. |
| Buffer pool (shared_buffers) | Pages cached in Postgres memory: hit vs read, clean vs dirty. |
| OS page cache | A second cache below Postgres. A "read" from Postgres may still come from RAM. |
| Read path | Find page → buffer pool? → OS cache? → disk → load into buffer. Neighbouring rows come for free. |
| Write path / WAL | Change the page in memory (dirty) → append a WAL record → commit → flush the page later. |
| Checkpoint | Dirty pages flushed. WAL before that point is no longer needed for recovery. |
| MVCC: row vs tuple vs item | An UPDATE writes a new tuple. The old one stays until vacuum. HOT updates stay on the same page. |
| Scan vs index | A sequential scan touches every page. An index scan touches a few index pages plus one heap page. |
| Large scans | A ring buffer stops a big scan from flushing the whole buffer pool (to verify). |

---

## 2. Product idea

- **Free-form workbench, not fixed scenarios.** The user types any SQL and gets a trace of that request.
- **Traced request history.** Every run is kept, and you can click back to its trace.
- **Views per request** (the first idea, not final):
  1. **Trace / timeline:** the path the request took through the system.
  2. **Buffer pool map:** pages of a table: not cached / clean / dirty, with touched pages highlighted.
  3. **OS page cache map:** the same pages in the Linux file cache.
  4. **WAL written:** the WAL records this request produced.
  5. **Page inspector:** click a page to see its header, line pointers and tuples.
- Helpful controls: "Drop caches" (to get cold reads), "Checkpoint", pick a table to map.

**Mock UI, illustrative only** (it does not fix the design or the level of detail): https://claude.ai/artifact/1QPrBthrsshsooAgktbSJN

**Agreed working order:** research each data source (what it reports, at what granularity, what it can't tell) → decide the views → design the UI. The level of detail per view is still open. For example: should the trace be cards or a real timeline?

---

## 3. Research so far: what Postgres can actually expose

The key design constraint: **the tool can only show what can be measured.** There are four levels of detail for per-request tracing, from coarse to fine.

### Level 1: `EXPLAIN (ANALYZE, BUFFERS, WAL)`, built in
- Per plan node: time, plus counts of shared blocks hit / read / dirtied / written. "Hit" means found in the buffer pool. "Dirtied" means previously clean blocks changed by this query. "Written" means dirty blocks evicted by this backend.
- WAL option: number of records, full-page images, bytes ([docs](https://www.postgresql.org/docs/current/sql-explain.html)).
- `track_io_timing` adds I/O time.
- **Missing:** which pages, and in what order.
- Note: `EXPLAIN ANALYZE` really executes the statement, UPDATEs included.

### Level 2: before/after snapshots, then a diff
- [`pg_buffercache`](https://www.postgresql.org/docs/current/pgbuffercache.html): one row per buffer, with `relfilenode`, `relblocknumber` (page number), `isdirty`, `usagecount` (clock-sweep). It can also evict, for testing.
- [`pg_walinspect`](https://www.postgresql.org/docs/current/pgwalinspect.html): `pg_get_wal_records_info(start_lsn, end_lsn)`, `pg_get_wal_block_info`, `pg_get_wal_stats`. Read the WAL between the LSNs before and after the request. `pg_current_wal_lsn()` gives the position.
- [`pageinspect`](https://www.postgresql.org/docs/current/pageinspect.html): `get_raw_page`, `page_header`, `heap_page_items` (all line pointers and tuples, visible or not). **Superuser only.**
- Hidden column `ctid` = (page, slot) of each row version ([docs](https://www.postgresql.org/docs/current/ddl-system-columns.html)).
- **Missing:** order and timing. **Noise:** autovacuum, the checkpointer and the background writer also touch pages between snapshots.

### Level 3: wait events (`pg_stat_activity.wait_event_type`, `wait_event`)
- Shows what a backend is waiting on right now. One fast query is over before you can catch it. Too coarse for per-request tracing ([docs](https://www.postgresql.org/docs/current/monitoring-stats.html)).

### Level 4: dynamic tracing probes, the true timeline
- Postgres has built-in trace points. They need a build with `configure --enable-dtrace` and a tracer: DTrace, or SystemTap on Linux ([docs](https://www.postgresql.org/docs/current/dynamic-trace.html)). bpftrace with USDT probes is a likely option on Linux (not verified yet).
- Useful probes:
  - `query-start` (query string), `query-execute-start`
  - `buffer-read-start` / `buffer-read-done`: fork, **block number**, relation OIDs; `done` has "true if the buffer was found in the pool"
  - `smgr-md-read-start` / `smgr-md-read-done`: an actual read from the file, with bytes read
  - `buffer-flush-start`: before writing a shared buffer
  - `wal-insert`: each WAL record (resource manager, flags)
- With timestamps, these events in order **are** a per-page timeline of a request.
- Cost: build Postgres yourself, and the tracer needs Linux tracing privileges.

### The OS page cache: the hard part
- Postgres can't see it. Its I/O stats "do not differentiate between data which had to be fetched from disk and that which already resided in the kernel page cache" ([docs](https://www.postgresql.org/docs/current/monitoring-stats.html)).
- Needs Linux-side tools: [`fincore`](https://man7.org/linux/man-pages/man1/fincore.1.html) (util-linux) gives per-file counts of cached pages. Per-page maps likely need `mincore()` or the third-party `pgfincore` extension (not verified).
- **Docker on macOS:** the OS cache is the Linux VM's, not macOS's.

### Current recommendation
Build levels 1 and 2 first, since they work on stock Postgres. Then add level 4 (a custom build plus a tracer) as the upgrade to a true timeline. Add OS-cache visibility through Linux-side tools.

---

## 4. Open questions / next research

1. **OS cache, page by page:** how to read which 8 KB blocks of a Postgres file are in the Linux page cache (`mincore`, `pgfincore`, `fincore`), and how this works inside Docker Desktop on a Mac.
2. **Level 4 in practice:** building Postgres with `--enable-dtrace` in Docker; SystemTap vs bpftrace USDT; the privileges needed (privileged container?); overhead.
3. **Timeline granularity:** what goes in one request's trace (per page? per plan node?), and how to merge level 1 counts with level 4 events.
4. **Noise control:** filter background-process activity out of snapshot diffs (by backend PID in level 4; by relation in level 2).
5. **Architecture:** browser UI ↔ small backend server ↔ Postgres (Docker). The backend runs the snapshot → run → snapshot → diff flow, plus the tracer.
6. **Views:** the right visual form for each data source (grid for snapshots, timeline for events, table for WAL), decided after research.
7. Facts to verify: the ring buffer size for large seq scans; full-page images on the first change after a checkpoint.

---

## 5. Sources (all official unless marked)
- Postgres: [Page layout](https://www.postgresql.org/docs/current/storage-page-layout.html) · [File layout](https://www.postgresql.org/docs/current/storage-file-layout.html) · [EXPLAIN](https://www.postgresql.org/docs/current/sql-explain.html) · [pg_buffercache](https://www.postgresql.org/docs/current/pgbuffercache.html) · [pg_walinspect](https://www.postgresql.org/docs/current/pgwalinspect.html) · [pageinspect](https://www.postgresql.org/docs/current/pageinspect.html) · [System columns](https://www.postgresql.org/docs/current/ddl-system-columns.html) · [WAL intro](https://www.postgresql.org/docs/current/wal-intro.html) · [Vacuuming](https://www.postgresql.org/docs/current/routine-vacuuming.html) · [Monitoring stats](https://www.postgresql.org/docs/current/monitoring-stats.html) · [Dynamic tracing](https://www.postgresql.org/docs/current/dynamic-trace.html)
- Linux: [fincore(1)](https://man7.org/linux/man-pages/man1/fincore.1.html)
- Article: [Database Pages – A deep dive](https://hnasr.substack.com/p/database-pages-a-deep-dive), Hussein Nasser (third-party)
- Study notes, visual: [Database pages map](https://claude.ai/artifact/6svTgCEjeTNiBJML7QZPzK)
