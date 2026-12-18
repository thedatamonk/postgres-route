# Cold and warm lookup

**The question:** why is the same query slow the first time and fast the second time?

## Run it

1. Press **Drop caches**. This empties both caches.
2. Run this, then run it again:

```sql
SELECT * FROM users WHERE id = 520
```

## What to look for

**First run, in the timeline.** Five red lines in the *Buffer pool* lane. Each one is a miss: a page Postgres needed and did not have. Under each miss is a bar in the *File reads* lane, the read that fetched it.

![Timeline of the cold lookup](../img/timeline-cold.png)

**In the event list.** The pages have names: `users_pkey` blocks 0, 412, 3 and 2, then `users` block 4. Postgres walked down the index, one page per level, and then went to the page that holds the row.

**In the cache maps.** Four pages of `users_pkey` are now in the buffer pool. But the Linux cache holds 15. Linux guessed that the neighbouring pages would be needed and read them too. They are marked **A**, for read ahead.

![Cache maps after the cold lookup](../img/maps-lookup.png)

**Second run.** Only blue lines, no file reads.

![Timeline of the warm lookup](../img/timeline-warm.png)

## What it means

| | Cold | Warm |
|---|---|---|
| Pages missed | 5 | 0 |
| Pages hit | 0 | 4 |
| Time | 8.55 ms | 0.34 ms |

The work is the same, but the pages come from memory instead of files.

Not all of the saved time comes from these five pages. In the cold run Postgres also had to look up its own notes about the table, which took another 50 misses. They are in the *System catalog* lane.

<details>
<summary>Why 4 hits and not 5?</summary>

Block 0 of an index only says where the search starts. After the first run, the session remembers that, so it skips the page.

</details>

## Try next

Press **Drop caches** and run `SELECT * FROM orders WHERE user_id = 520`. It uses a different index. How many pages does it need?

**Learn more:** [the buffer pool](../concepts/buffer-pool.md), [the OS page cache](../concepts/os-cache.md), [the read path](../concepts/read-path.md)
