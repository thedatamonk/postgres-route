# Introduction

postgres-route is a microscope for Postgres. You type a SQL query, it runs on a real Postgres, and you see what the database did to answer it: which pages it needed, which were already in memory, what it read from files, and what it wrote to its log.

## The problem it solves

A query hides a lot of work. Postgres tells you the answer and, if you ask with `EXPLAIN`, how much work each step took. It does not show you the work itself: *this* page, at *this* moment, from *this* cache.

Here is one example. Looking up one user by id, twice in a row:

| | First time | Second time |
|---|---|---|
| Time | 8.55 ms | 0.34 ms |
| Pages found in memory | 0 | 4 |
| Pages fetched from files | 5 | 0 |

The SQL is the same and the answer is the same, but the second run is 25 times faster. This tool shows you why, page by page.

![The workbench after a cold lookup](./img/workbench.png)

## What you can see

- **A timeline** of every page request, file read and log record, in the order they happened.
- **Maps of two caches**: Postgres's own and the one Linux keeps below it, before and after your query.
- **The WAL**: every record your query added to Postgres's log.
- **The inside of a page**: row versions, index entries and free space, drawn to scale.

## Who it is for

Anyone who writes SQL and wonders what happens underneath. You do not need to know Postgres internals. The [concepts](./concepts/pages.md) start from zero.

It is a learning tool, not a monitoring tool. It runs its own small Postgres with sample data, and it does not connect to your production database.

## Where to go next

- New here? [Getting started](./getting-started.md), about five minutes after the first build.
- Want to learn by doing? Start with the [cold and warm lookup](./tutorials/cold-and-warm.md) tutorial.
- Looking at the screen and wondering what a colour means? [Reading the views](./views.md).
