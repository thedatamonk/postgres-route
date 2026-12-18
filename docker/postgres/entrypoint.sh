#!/bin/sh
# Runs as root: mount tracing filesystems for bpftrace, init the cluster
# on first start, then run Postgres (as the postgres user) and the agent (as root).
set -e

mountpoint -q /sys/kernel/debug   || mount -t debugfs debugfs /sys/kernel/debug   2>/dev/null || true
mountpoint -q /sys/kernel/tracing || mount -t tracefs tracefs /sys/kernel/tracing 2>/dev/null || true

chown -R postgres:postgres /var/lib/postgresql

if [ ! -s "$PGDATA/PG_VERSION" ]; then
  setpriv --reuid=postgres --regid=postgres --init-groups \
    initdb -D "$PGDATA" --auth=trust --username=postgres
  cat /etc/postgresql.extra.conf >> "$PGDATA/postgresql.conf"
  echo "host all all 0.0.0.0/0 trust" >> "$PGDATA/pg_hba.conf"
fi

# This shell stays the parent of both. If Postgres were exec'd over it, Postgres
# would inherit the agent as an unknown child process.
(while :; do node /agent/src/index.ts || true; sleep 1; done) &

setpriv --reuid=postgres --regid=postgres --init-groups postgres -D "$PGDATA" &
PG=$!
# SIGINT = fast shutdown. The default SIGTERM would wait for the backend's
# always-open session to disconnect.
trap 'kill -INT $PG' TERM INT
wait $PG || true   # returns early when the trap runs
wait $PG
