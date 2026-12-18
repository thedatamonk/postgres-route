# Full scan and the ring buffer

**The question:** if a query reads a table bigger than Postgres's memory, does it push everything else out?

## Run it

1. Press **Drop caches**.
2. Run:

```sql
SELECT count(*) FROM users
```

## What to look for

**In the timeline.** There are too many misses to draw one by one, so the lane shows bars: the taller the bar, the more pages. Drag across a small part to zoom in. Now you see single reads, most of them feeding 16 pages at once.

![Timeline of the full scan](../img/timeline-scan.png)

**In the cache maps.** The orange outline covers the whole table: every page was touched. Compare the two *after* rows.

![Cache maps after the full scan](../img/maps-scan.png)

## What it means

| | Pages of `users` after the scan |
|---|---|
| Read by the query | 10,300 |
| In the Linux cache | 10,300 |
| In the buffer pool | 32 |

Postgres read 10,300 pages but kept only 32. For a big scan it takes a small set of buffers and uses them again and again, like a ring. One large query then cannot push out the pages that all other queries need.

The Linux cache has no such rule for this scan, so there the whole table stays.

> [!WARNING]
> **32 pages is the minimum, not a fixed number.** Many articles say the ring is always 256 KB (32 pages). In Postgres 19 that is only the smallest size. This tool uses a very small buffer pool, so you see the minimum. See [the ring buffer](../concepts/ring-buffer.md) for what we measured with bigger pools.

## Try next

Run the count again without dropping the caches. Postgres still misses almost every page, 10,268 of them. But the reads are now served from the Linux cache. The time barely changes, which tells you that most of it was not spent waiting for the disk.

**Learn more:** [the ring buffer](../concepts/ring-buffer.md), [query plans](../concepts/plans.md)
