# Phase 0: prove the tracer works

Goal: show that a Postgres built with trace probes, plus bpftrace, can produce a
per-page, in-order timeline of one query on this Mac's Docker.

Run from the repo root:

```
./phase0/run.sh
```

It builds Postgres from source (first time only, several minutes), seeds ~1M
users, then traces `SELECT * FROM users WHERE id = 520` cold (empty caches) and
warm, and a full scan to measure tracing overhead. Output goes to `phase0/out/`:

- `probes.txt`: the USDT probes bpftrace can see in the postgres binary
- `trace-*.jsonl`: one JSON line per event (page requested, hit/miss, file read, WAL)
- `cache-*.jsonl`: which 8 KB pages of the `users` files are in the Linux page cache
- `relations.txt`: relfilenode → table/index name, to read the `rel` field in events

Pass criteria: the cold lookup shows ~3 index page requests + 1 heap page request,
misses on a cold cache, file reads for the missed pages, and the OS cache bitmap
gains those pages; the warm run shows the same pages as hits with no file reads.
