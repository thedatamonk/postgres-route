# Glossary

| Word | Meaning |
|---|---|
| **Autovacuum** | The background process that runs vacuum by itself. |
| **Block** | A page's position in its file, starting at 0. Often used as another word for page. |
| **Buffer pool** | Postgres's own cache of pages in memory. See [the buffer pool](./concepts/buffer-pool.md). |
| **Catalog** | Postgres's own tables, where it keeps notes about your tables. |
| **Checkpoint** | Writing all dirty pages to their files. See [WAL and checkpoints](./concepts/wal.md). |
| **Clean, dirty** | A clean page in memory matches its file. A dirty one has changes the file does not have yet. |
| **Cold, warm** | Cold: nothing is cached yet. Warm: the needed pages are in memory. |
| **ctid** | The address of a row version: its block and its item number, such as (4, 92). |
| **Fillfactor** | How full Postgres fills a page when adding rows. See [HOT updates](./concepts/hot.md). |
| **Full-page image** | A copy of a whole page in the WAL. See [WAL and checkpoints](./concepts/wal.md). |
| **Heap** | Postgres's word for the table itself, as opposed to its indexes. |
| **Hit, miss** | Hit: the page was in the buffer pool. Miss: it had to be fetched. |
| **HOT update** | An update that leaves the indexes alone. See [HOT updates](./concepts/hot.md). |
| **Item, line pointer** | A numbered entry at the start of a page that says where a row is. |
| **LSN** | A position in the WAL. |
| **MVCC** | Keeping several versions of a row, so readers and writers do not wait for each other. See [MVCC](./concepts/mvcc.md). |
| **OS page cache** | The cache of file contents that Linux keeps. See [the OS page cache](./concepts/os-cache.md). |
| **Page** | A block of 8 KB, the smallest unit Postgres reads or writes. See [pages and files](./concepts/pages.md). |
| **Plan** | The steps Postgres chose to answer a query. See [query plans](./concepts/plans.md). |
| **Readahead** | Linux reading more of a file than it was asked for. |
| **Ring buffer** | The small set of buffers a big scan reuses. See [the ring buffer](./concepts/ring-buffer.md). |
| **Trace** | Everything the tool recorded about one run. |
| **Tuple** | One version of a row. |
| **Vacuum** | Cleaning up row versions that nobody can see any more. |
| **WAL** | The write-ahead log, where changes are written first. See [WAL and checkpoints](./concepts/wal.md). |
| **xmin, xmax** | The transactions that wrote and ended a row version. See [MVCC](./concepts/mvcc.md). |
