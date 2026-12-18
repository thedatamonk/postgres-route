# The read path

**The problem.** A query asks for a row. The row is on a page, and that page could be in any of three places. Postgres needs to find it as cheaply as possible.

**The idea.** Look in the fastest place first.

```mermaid
flowchart LR
  Q[Query needs a page] --> B{In the buffer pool?}
  B -- yes, a hit --> D[Use it]
  B -- no, a miss --> L{In the Linux cache?}
  L -- yes --> C[Copy it into the buffer pool]
  L -- no --> F[Read it from disk] --> C
  C --> D
```

## An example

The cold lookup `SELECT * FROM users WHERE id = 520` needs five pages, in this order:

1. `users_pkey` block 0: where does the index start?
2. `users_pkey` block 412: the top page. Which way to 520?
3. `users_pkey` block 3: one level down.
4. `users_pkey` block 2: the bottom level. Key 520 is in `users` at block 4.
5. `users` block 4: the row.

The index has a million entries, but finding one takes only a few pages. Each page on the way down holds hundreds of keys, so each step rules out almost everything.

![Events of the cold lookup](../img/events.png)

## Several pages in one read

Reading one page at a time is wasteful when you want all of them. During a scan, Postgres asks for up to 16 pages in one read. The full scan of `users` fetched 10,300 pages with about 690 reads.

## Where you see it

In the [timeline](../views.md#timeline), each miss ends just after the file read that fed it. In the [event list](../views.md#event-list), the reads and the pages they fed are on the same line.

**Postgres docs:** [B-tree indexes](https://www.postgresql.org/docs/current/btree.html), [I/O settings](https://www.postgresql.org/docs/current/runtime-config-resource.html#GUC-EFFECTIVE-IO-CONCURRENCY)
