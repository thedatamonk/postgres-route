# Getting started

## What you need

- **[Docker Desktop](https://docs.docker.com/desktop/)**, running. The tool has been built and tested on a Mac with Apple silicon.
- **Three free ports** on your machine: 5173 (the app), 4000 (its backend) and 5433 (Postgres).

You do not need to install Postgres. If you already have one on the usual port 5432, it is left alone.

## Start it

In the project folder:

```bash
docker compose up -d --build
```

The first time, this compiles Postgres from source, which takes 5 to 15 minutes. After that it starts in seconds. The first start also loads the sample data.

Then open **<http://127.0.0.1:5173>**.

## Run your first query

1. The SQL box already holds `SELECT * FROM users WHERE id = 520`. Press **Drop caches**, so nothing is in memory yet.
2. Press **Run and trace**, or Cmd+Enter (Ctrl+Enter on other keyboards).
3. Look at the top line. **Pages missed** says 5: Postgres needed five pages and had none of them.
4. Press **Run and trace** again. Now it says 0 missed and 4 hit, and the time drops from milliseconds to a fraction of one.

That is the main idea of the tool: change one thing, run again, compare. Every run stays in the **History** on the left.

> [!TIP]
> **Your numbers will differ.** Times depend on your machine and change from run to run. Page counts are much more stable. The numbers in these docs come from real runs of this tool.

## Take the tour

The tour opens by itself on your first visit. Later, press **Take the tour** at the top. It has ten short steps, and nothing runs until you click.

![Step 2 of the tour](./img/tour.png)

## The sample data

| Table | Rows | Why it is there |
|---|---|---|
| `users` | 1,000,000 | Its pages are packed full, so an update has to move the row to another page |
| `users_spaced` | 1,000,000, the same rows | Its pages are 90% full, so an update can stay on the same page |
| `orders` | 300,000 | Each order belongs to a user. It also has a second index, on `user_id` |

To look at the tables and their columns, open the [Data tab](./data.md).

You can create your own tables too. **Reset data** only touches these three.

## Stop it

```bash
docker compose down
```

Your data and your history are kept for next time.
