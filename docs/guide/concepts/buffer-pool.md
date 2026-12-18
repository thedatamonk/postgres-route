# The buffer pool

**The problem.** Files are slow compared to memory, and queries ask for the same pages again and again.

**The idea.** Keep copies of recently used pages in memory, shared by all sessions. This memory is the **buffer pool**. Its size is the setting `shared_buffers`.

## Hit, miss, dirty

- **Hit:** the page is already in the buffer pool. Nothing is read.
- **Miss:** it is not, so Postgres has to fetch it from the file first.
- **Dirty:** the page was changed in memory, and the file does not have the change yet. A page that matches its file is **clean**.

## An example

A lookup of user 520 with empty caches: 5 misses, 8.55 ms. The same lookup right after: 4 hits, 0.34 ms.

## When it is full

Something has to leave before a new page can come in. Postgres prefers pages that have not been used for a while. If the page that leaves is dirty, it has to be written to its file first.

This tool uses a very small pool on purpose: 32 MB, or 4,096 pages. The `users` table does not fit, so you can watch pages leave. The Postgres default is 128 MB, and real servers usually have much more.

## Where you see it

- The *Buffer pool* lane of the [timeline](../views.md#timeline): red is a miss, blue is a hit.
- The *Buffer pool* rows of the [cache maps](../views.md#cache-maps): which pages were in memory before and after.

**Postgres docs:** [shared_buffers](https://www.postgresql.org/docs/current/runtime-config-resource.html#GUC-SHARED-BUFFERS), [pg_buffercache](https://www.postgresql.org/docs/current/pgbuffercache.html)
