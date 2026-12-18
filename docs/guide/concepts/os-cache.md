# The OS page cache

**The problem.** When Postgres reads a file, it asks Linux for it. Disks are slow, and many programs read the same files.

**The idea.** Linux also keeps file contents in memory, in whatever memory is free. This is the **page cache**. So there are two caches, one below the other: Postgres's buffer pool on top, and the Linux page cache below.

A miss in the buffer pool does not always mean a trip to the disk. The page may still be in the Linux cache. Postgres cannot tell the difference: to Postgres, both are a read. This tool asks Linux directly, so you can see both.

## Readahead

Linux also guesses. If you read one block of a file, you will often want the next ones, so Linux may fetch some neighbours early. This is called **readahead**.

## An example

The cold lookup of user 520 touched 4 pages of the index `users_pkey`. Afterwards the buffer pool holds those 4, but the Linux cache holds 15. The other 11 are readahead, marked **A** in the maps.

![The 15 cached index pages](../img/maps-lookup.png)

## Where you see it

- The *OS page cache* rows of the [cache maps](../views.md#cache-maps).
- The *File reads* lane of the [timeline](../views.md#timeline). It shows each time Postgres asked Linux. A read that Linux serves from its cache is in this lane too.

**Postgres docs:** [a note that its statistics cannot see the OS cache](https://www.postgresql.org/docs/current/monitoring-stats.html)

**Other sources:** [page cache](https://docs.kernel.org/mm/page_cache.html) in the Linux kernel docs, [readahead](https://man7.org/linux/man-pages/man2/readahead.2.html) in the Linux manual
