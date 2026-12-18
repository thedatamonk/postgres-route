# WAL and checkpoints

**The problem.** Changes happen in memory first. If the power fails before they reach the table's file, they would be lost, even though you were told "committed".

**The idea.** Before anything else, write a short note of each change to a log, and make sure the log is on disk when you commit. After a crash, Postgres replays the notes. This log is the **write-ahead log**, or **WAL**.

Writing a note at the end of one file is much cheaper than updating pages all over the disk.

## An example

`UPDATE users_spaced SET name = 'x' WHERE id = 520` writes two records of its own:

- `Heap HOT_UPDATE`: the change on the table page
- `Transaction COMMIT`: this transaction counts

Each record has a position in the log, called an **LSN**, such as `0/B58E98F8`.

## Checkpoints

The log cannot grow forever. From time to time, Postgres writes all dirty pages to their files. This is a **checkpoint**. After a crash, replay only has to start from the last one.

Postgres does this by itself, every 5 minutes by default. The **Checkpoint** button does it now.

## Full-page images

If the machine crashes while a page is being written, the file can end up with half a page. A short note cannot repair that. So the first time a page changes after a checkpoint, Postgres logs a copy of the whole page. This copy is a **full-page image**.

It makes a big difference. The same one-row update wrote 15,700 bytes right after a checkpoint, and 160 bytes the next time.

## Where you see it

The [WAL panel](../views.md#wal-panel) lists every record with its size and its page images. The *WAL* lane of the timeline shows when each one was written.

**Postgres docs:** [write-ahead logging](https://www.postgresql.org/docs/current/wal-intro.html), [WAL configuration](https://www.postgresql.org/docs/current/wal-configuration.html), [full_page_writes](https://www.postgresql.org/docs/current/runtime-config-wal.html#GUC-FULL-PAGE-WRITES)
