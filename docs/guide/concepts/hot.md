# HOT updates

**The problem.** An update writes a new version of the row in a new place. Indexes point to places. So every index on the table needs a new entry, even if you changed a column that is not in any index.

**The idea.** If the new version fits on the *same page*, leave the indexes alone. They keep pointing to the old version, and the old version points to the new one. This is a **HOT update**. HOT stands for *heap-only tuple*: "heap" is Postgres's word for the table itself, so this row version is only in the table and in no index.

## A picture

Think of a book with an index at the back that says "user 520: page 4".

- **Page 4 is full.** The new text goes on page 93. The index needs another entry.
- **Page 4 has room.** The new text goes on page 4 too. "Page 4" is still right, so the index stays as it is.

## When it happens

Both must be true:

1. No indexed column changes. (Summarizing indexes, such as BRIN, do not count.)
2. The page has room for the new version.

You can leave room on purpose with the table setting `fillfactor`. With `fillfactor = 90`, Postgres fills pages to 90% when it adds rows.

## An example

The same update on two tables with the same rows:

| | `users`, packed | `users_spaced`, fillfactor 90 |
|---|---|---|
| HOT | no | yes |
| New index entries | 1 | 0 |
| WAL | 32,172 bytes | 15,692 bytes |
| Table size | 10,300 pages | 11,484 pages |

Less work per update, paid for with a table that is about 11% bigger.

## Where you see it

- The [WAL panel](../views.md#wal-panel) says `HOT_UPDATE` or `UPDATE`.
- The [page inspector](../views.md#page-inspector) marks the old version `HEAP_HOT_UPDATED` and the new one `HEAP_ONLY_TUPLE`, and draws an arrow between them.

The [HOT tutorial](../tutorials/hot-updates.md) runs both.

**Postgres docs:** [heap-only tuples](https://www.postgresql.org/docs/current/storage-hot.html), [fillfactor](https://www.postgresql.org/docs/current/sql-createtable.html#RELOPTION-FILLFACTOR)
