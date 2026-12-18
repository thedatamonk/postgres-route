# Browsing the data

Before you can write a query, you need to know what is there: which tables, which columns, how they belong together. That is the **Data** tab at the top of the app.

![The Data tab with rows of the users table](./img/data-viewer.png)

## Find a table

The tree on the left goes from the database to its schemas, tables and columns. The search box finds tables, columns and indexes by name.

Click a table to open its page:

| Tab | What it shows |
|---|---|
| **Overview** | Size, number of pages, [fillfactor](./concepts/hot.md), dead rows, and when it was last vacuumed |
| **Columns** | Names and types. **PK** marks the primary key, **FK** a foreign key, with a link to the other table. |
| **Indexes** | Which columns each index covers, and how big it is |
| **Relationships** | Foreign keys in both directions |
| **Sample data** | The rows themselves, 50 at a time |

The row count and the dead rows are Postgres's own estimates. They can lag behind a little.

## From a row to its page

In **Sample data**, the first column is the **ctid**: the place of the row, as page and slot. Postgres has this column in every table, but hides it.

Click a ctid, and the workbench opens that [page](./concepts/pages.md) with the row marked.

Try this with `users_spaced`:

1. Filter by `id = 520` and note the ctid: 5, 40.
2. In the workbench, run `UPDATE users_spaced SET name = 'x' WHERE id = 520`.
3. Go back to the Data tab. The ctid is now 5, 97.

The update did not change the row in place. It wrote a [new version](./concepts/mvcc.md) in another slot of the same page. Tick **Show xmin and xmax** to see which transaction wrote it.

## Filter, sort, and your own SELECT

- **WHERE** takes any condition, such as `age > 70 AND name LIKE 'user_1%'`.
- Click a column name to sort, and again to turn the order around.
- **Read-only SQL** runs one `SELECT` of your own and shows the first 200 rows.

Nothing here can change your data: the connection may only read. A query may run for 10 seconds.

## From a table to a query

- **Query this table** puts a `SELECT` for it into the workbench.
- In the workbench, open **Tables** below the Run button. Click a table or column name to add it to your SQL.

## It is not traced, but it leaves a mark

What you do here is not traced and not in the history. But reading is still reading: the pages you look at end up in the [buffer pool](./concepts/buffer-pool.md) and the Linux cache. Your next trace may then find them there. Press **Drop caches** in the workbench to start cold again.
