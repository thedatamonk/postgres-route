# Vacuum and dead rows

**The question:** if an update leaves the old row behind, what cleans it up?

## Run it

1. Press **Reset data** and confirm. This discards your changes.
2. Run:

```sql
UPDATE users_spaced SET name = 'x' WHERE id = 520
```

3. In the WAL panel, click `Heap HOT_UPDATE`, then **Read this page** in the page inspector. Look at items 40 and 97.
4. Press **Vacuum**.
5. Select the same page again and read it: run `SELECT * FROM users_spaced WHERE id = 520`, choose `users_spaced` in the cache maps and click the square for block 5.

## What to look for

**Before the vacuum.** Item 40 is the old row, with `name` still `user_520`. Its `xmax` is filled in, which means a later transaction replaced it. No new query can see it, but it still takes up 72 bytes.

**After the vacuum.** Item 40 has no row any more. It only says *redirect to item 97*.

![The same page after a vacuum](../img/inspector-vacuum.png)

## What it means

| | Before | After |
|---|---|---|
| Item 40 | the old row, 72 bytes | a redirect, no row |
| Item 97 | the new row | the new row |
| Free space on the page | 804 bytes | 876 bytes |

The old row's 72 bytes are free again. The small pointer stays, because the index still points to item 40. The redirect sends it on to item 97.

Vacuum gives the space back to the *table*, not to your disk. The file stays the same size, and new rows reuse the space.

> [!TIP]
> **Postgres also cleans up by itself.** Autovacuum runs in the background. And a query that visits a page with old versions may tidy that page on the way. Look for a `Heap2 PRUNE_ON_ACCESS` record in the WAL panel. So you may find item 40 already cleaned up before you press the button.

## Try next

A rollback leaves a dead row too. Run this, then look at the page it changed. The new version with the name `oops` is there, although it never counted.

```sql
BEGIN; UPDATE users_spaced SET name = 'oops' WHERE id = 1000; ROLLBACK
```

**Learn more:** [MVCC and row versions](../concepts/mvcc.md)
