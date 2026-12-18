# Troubleshooting

## Cannot connect to the Docker daemon

Docker Desktop is not running. Open it, wait until it says it is running, and try again.

## Port is already allocated

Another program uses port 5173, 4000 or 5433. Stop that program, or change the first port number in `docker-compose.yml`. For example, `"127.0.0.1:5434:5432"` moves Postgres to 5434.

The tool's Postgres uses 5433 and not the usual 5432, so it does not clash with a Postgres you already have.

## The first build takes very long

It compiles Postgres from source, which takes 5 to 15 minutes. This happens once. Later builds reuse it.

## The page does not load

Check that all three parts are up:

```bash
docker compose ps
```

If one is missing, look at its messages:

```bash
docker compose logs --tail 50
```

## Reset data wiped my changes

That is what the button does: it reloads `users`, `users_spaced` and `orders`, and there is no undo. Your own tables and your run history are not touched. To keep an experiment, use a table of your own:

```sql
CREATE TABLE my_users AS SELECT * FROM users
```

## The first run after a break is slower

The tool may have to reconnect, or the background work of Postgres has used the caches. Run it again. To compare fairly, start each run the same way, for example with **Drop caches**.

## My numbers differ from the docs

Times always differ. Page counts can differ a little if you changed the data, or if autovacuum cleaned up. Press **Reset data** to get the starting point of the tutorials.

## This page no longer exists

You opened an old run and asked for a page of a table that was reloaded since. The saved run is still correct, but the page is gone. Run the query again.

## I want to see the tour again

Press **Take the tour** at the top of the app.

## I want to start from zero

This deletes the tool's whole database, including tables you made. Your run history stays, in `data/traces.sqlite`.

```bash
docker compose down -v
```

Then start it again as in [Getting started](./getting-started.md).
