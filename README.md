# postgres-route

A microscope for Postgres: send any SQL and get back what it did under the hood. See [PROJECT_BRIEF.md](PROJECT_BRIEF.md) for the idea. It shows a timeline of each run, maps of both caches, the WAL it wrote, and what is inside each page.

## Start it

```
docker compose up -d --build
```

The first build compiles Postgres (5-15 minutes). The first start loads the sample data. Then open http://127.0.0.1:5173.

| Table | Rows | Why it is there |
|---|---|---|
| `users` | 1M | Pages packed full, so an `UPDATE` has to move the row to another page |
| `users_spaced` | 1M, the same | Pages 90% full, so an `UPDATE` can stay on the page (a HOT update) |
| `orders` | 300k | References `users`, for joins and a second index |

If your database is older than `users_spaced`, press "Reset data" to add it.

**Documentation:** [docs/guide](docs/guide/index.md), also in the app under "Docs" (http://127.0.0.1:5173/docs/). It covers the views, the ideas behind them and five tutorials.

New here? Press "Take the tour": ten short steps with real queries. Its text is in [apps/web/src/tour/steps.ts](apps/web/src/tour/steps.ts).

Or without the browser:

```
curl -s 127.0.0.1:4000/runs -H 'content-type: application/json' -d '{"sql":"SELECT * FROM users WHERE id = 520"}'
```

To reach Postgres directly: `psql -h 127.0.0.1 -p 5433 -U postgres`.

## Endpoints (http://127.0.0.1:4000)

| Endpoint | What it does |
|---|---|
| `POST /runs` `{"sql": "..."}` | Runs the SQL once, traced, and returns the whole trace. Writes are committed. An SQL error is returned in the trace's `error`. |
| `GET /runs` | Past runs: id, sql, time, summary |
| `GET /runs/:id` | One saved trace |
| `GET /pages/:relfilenode/:fork/:block` | What one page holds now (fork 0 = main). Reading it loads it into the buffer pool. |
| `GET /catalog` | Tables, columns, indexes and foreign keys, for the Data tab |
| `POST /browse/rows`, `/browse/sql` | Rows of a table, or of one read-only `SELECT`. Not traced and not saved. |
| `POST /actions/checkpoint`, `/actions/vacuum` | Runs `CHECKPOINT` / `VACUUM` as a traced run |
| `POST /actions/drop-caches` | Empties the buffer pool and the Linux page cache, and reconnects the traced session |
| `POST /actions/reset-data` | Drops and reloads `users`, `users_spaced` and `orders`. Your edits to them are lost. |

There is no login and the API runs SQL as superuser, so it only accepts requests from this machine.

## How a run works

1. The **agent** (`apps/agent`, inside the Postgres container) starts `bpftrace` on the session that will run the SQL.
2. The **backend** (`apps/backend`) takes a snapshot: buffer pool, Linux page cache, WAL position.
3. It runs the SQL once, takes a second snapshot and stops the tracer.
4. It matches each buffer miss to its file read, finds the WAL records the request wrote, and labels every memory change as `request`, `readahead` or `background`.
5. It saves the trace in `data/traces.sqlite`.

The **web app** (`apps/web`) draws the saved trace. To work on it with live reload: `docker compose stop web`, then `npm install` and `npm run dev -w @pgroute/web`.

The **docs** (`apps/docs`) are the Markdown files in `docs/guide`, built with VitePress and served by the web app. To preview them while writing: `npm run dev -w @pgroute/docs`.

The trace shape is defined once, in [packages/shared/src/index.ts](packages/shared/src/index.ts).

## Check it

```
npm install
npm run typecheck
npm run check:docs # links and images in the docs, and the links from the app to them
npm test          # matching, diff and timeline logic, no Docker needed
npm run check     # end to end, against the running stack; resets the sample tables
```
