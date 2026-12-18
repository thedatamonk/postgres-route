# The ring buffer

**The problem.** One query reads a huge table. If every page went into the buffer pool in the normal way, it would push out the pages that all other queries use. Most pages of a big scan are only needed once.

**The idea.** Give the scan a small set of buffers, and let it use them again and again. This is a **buffer ring**. Postgres uses one when the table is bigger than a quarter of the buffer pool.

## An example

`SELECT count(*) FROM users` reads 10,300 pages. Afterwards only 32 of them are in the buffer pool: the last 32 of the table.

## How big is the ring?

You will often read "256 KB", which is 32 pages. In Postgres 19 that is only the minimum. The source code adds room for reads that are in progress:

```
ring = 256 KB + 8 KB x io_combine_limit x effective_io_concurrency
```

Then it applies an upper limit: the session's fair share of the buffer pool. That share grows with `shared_buffers` and shrinks with `max_connections`. The result is never below 256 KB.

We measured it by changing the settings on a copy of this tool and counting the pages of `users` left after a scan:

| `shared_buffers` | `effective_io_concurrency` | Pages left | Size |
|---|---|---|---|
| 32 MB (this tool) | 16 (default) | 32 | 256 KB |
| 128 MB (default) | 16 | 94 | 752 KB |
| 256 MB | 16 | 188 | 1.5 MB |
| 256 MB | 1 | 48 | 384 KB |

The last row shows the formula without the limit: 32 pages + 16 x 1 = 48.

## Where you see it

In the [cache maps](../views.md#cache-maps) after a full scan: everything outlined as touched, almost nothing left in the buffer pool. The [full scan tutorial](../tutorials/full-scan.md) shows it.

**Postgres source:** [`GetAccessStrategy` in freelist.c](https://github.com/postgres/postgres/blob/REL_19_0/src/backend/storage/buffer/freelist.c), version 19.0. The README file next to it still says 256 KB.
