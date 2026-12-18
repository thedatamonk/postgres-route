# Checkpoints and page images

**The question:** why does the same tiny update sometimes write 100 times more log than before?

## Run it

1. Press **Reset data** and confirm. This discards your changes, and it ends with a checkpoint.
2. Run this twice:

```sql
UPDATE users_spaced SET age = 30 WHERE id = 520
```

3. Press **Checkpoint**.
4. Run the update once more.

## What to look for

**In the WAL panel.** Compare the *Page images* column of the three updates.

| Update | WAL | Of which page images |
|---|---|---|
| First after a checkpoint | 15,700 bytes | 15,588 |
| Second | 160 bytes | 0 |
| First after the next checkpoint | 7,613 bytes | 7,400 |

Your totals can be higher, because Postgres sometimes logs a little housekeeping of its own. That is in the folded *system catalog* line.

**In the cache maps.** After the first update, `users_spaced` has a red square: a dirty page, changed in memory but not yet written to the table's file. To see a checkpoint clean it, open the `CHECKPOINT` run in the history, choose `users_spaced` and click the far left of a strip. Then switch between **Before** and **After**: the red square, block 5, turns blue.

## What it means

The change itself is tiny. But the first time a page changes after a checkpoint, Postgres also logs a full copy of that page. This is a **full-page image**.

It protects against a crash in the middle of writing a page, which would leave half old and half new data in the file. With the copy in the log, Postgres can restore the whole page.

So frequent checkpoints make recovery faster, but they also make more page images. That is the trade-off behind the [`checkpoint_timeout`](https://www.postgresql.org/docs/current/runtime-config-wal.html#GUC-CHECKPOINT-TIMEOUT) setting.

**Learn more:** [WAL and checkpoints](../concepts/wal.md)
