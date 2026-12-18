# HOT and normal updates

**The question:** two tables hold the same rows. Why does the same update do twice the work in one of them?

## Run it

1. Press **Reset data** and confirm. This discards any changes you made to the sample tables.
2. Run these two, one at a time:

```sql
UPDATE users SET name = 'x' WHERE id = 520
```

```sql
UPDATE users_spaced SET name = 'x' WHERE id = 520
```

## What to look for

**In the WAL panel, for `users`.** There is a `Heap UPDATE` about blocks 93 and 4 of `users`: the new version of the row went to a different page. Then there is a `Btree INSERT_LEAF`: the index needed a new entry.

![WAL records of the update on users](../img/wal-update.png)

**Inside the index.** Click `Btree INSERT_LEAF`, then **Read this page** in the page inspector. There are two entries for key 520. One points to block 4, the old version. The red one is new and points to block 93.

![The index page with two entries for id 520](../img/inspector-index.png)

**In the WAL panel, for `users_spaced`.** The record is called `Heap HOT_UPDATE`, and there is no index record at all.

**Inside the table page.** Click `Heap HOT_UPDATE` and read the page. Both versions are on it, and an arrow goes from the old one to the new one.

![The table page after the HOT update](../img/inspector-hot.png)

## What it means

| | `users` | `users_spaced` |
|---|---|---|
| Where the new version went | another page (4 to 93) | the same page (5) |
| Index entries added | 1 | 0 |
| WAL for the update | 32,172 bytes in 4 records | 15,692 bytes in 2 records |

The pages of `users` are full, so the new version did not fit. Every index on the table then has to learn the new place. This table has one index. With five, all five would need a new entry.

The pages of `users_spaced` have 10% free space, so the new version fitted next to the old one. The index still points to the old place, and the old version points to the new one.

That second kind is a **HOT update**. The price is a bigger table: 11,484 pages instead of 10,300.

## Try next

Create an index on `name`, then change the name again:

```sql
CREATE INDEX ON users_spaced (name)
```

```sql
UPDATE users_spaced SET name = 'y' WHERE id = 520
```

It is no longer HOT, because an indexed column changed. Both indexes get a new entry. **Reset data** removes the index.

**Learn more:** [MVCC and row versions](../concepts/mvcc.md), [HOT updates](../concepts/hot.md)
