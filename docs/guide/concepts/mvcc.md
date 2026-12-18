# MVCC and row versions

**The problem.** One session reads a row while another changes it. Making one wait for the other would be slow.

**The idea.** Never overwrite a row. An update writes a *new version* and leaves the old one in place. Readers that started earlier keep seeing the old version. This is **multi-version concurrency control**, or **MVCC**. A row version is also called a **tuple**.

## How Postgres knows which version counts

Every row version carries two transaction numbers:

- **xmin**: the transaction that wrote it
- **xmax**: the transaction that replaced, deleted or locked it. Empty if none did.

Each old version also points to the next one with its **ctid**.

## An example

After `UPDATE users_spaced SET name = 'x' WHERE id = 520`, the page holds both versions. The transaction numbers on your screen will be different.

| Item | xmin | xmax | ctid | name |
|---|---|---|---|---|
| 40 | 843 | 851 | (5, 97) | `user_520` |
| 97 | 851 | | (5, 97) | `x` |

Transaction 851 ended the old version and started the new one. The old ctid leads to item 97.

A **delete** only fills in xmax. A **rollback** leaves its new version behind, and Postgres ignores it because its transaction never committed.

## Dead rows and vacuum

Once no running transaction can see an old version any more, it is dead and only takes up space. **Vacuum** removes it. Postgres runs vacuum by itself in the background (autovacuum), and the **Vacuum** button does it now.

## Where you see it

The [page inspector](../views.md#page-inspector) lists every version on a page, including the dead ones that a query would never show you. The [vacuum tutorial](../tutorials/vacuum.md) walks through it.

**Postgres docs:** [MVCC](https://www.postgresql.org/docs/current/mvcc-intro.html), [system columns](https://www.postgresql.org/docs/current/ddl-system-columns.html), [routine vacuuming](https://www.postgresql.org/docs/current/routine-vacuuming.html)
