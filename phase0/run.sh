#!/usr/bin/env bash
# Phase 0: prove per-page tracing works on this machine's Docker.
# Run from the repo root:  ./phase0/run.sh
# Writes results to phase0/out/. Works with macOS's bash 3.2.
set -euo pipefail

C=pgroute-postgres
OUT=phase0/out
mkdir -p "$OUT"
PSQL="docker exec -i $C psql -U postgres -X -q -v ON_ERROR_STOP=1"

log() { printf '\n== %s\n' "$*"; }

wait_ready() {
  for i in $(seq 1 60); do
    docker exec $C pg_isready -U postgres -q && return 0
    sleep 1
  done
  echo "Postgres did not become ready"; docker logs --tail 50 $C; exit 1
}

log "Build and start (first build compiles Postgres, ~5-10 min)"
docker compose build postgres
docker compose up -d postgres
wait_ready
docker exec $C postgres --version | tee "$OUT/version.txt"
uname -a > "$OUT/kernel.txt"; docker exec $C uname -a >> "$OUT/kernel.txt"
docker exec $C bpftrace --version >> "$OUT/kernel.txt" || true
cat "$OUT/kernel.txt"

log "Seed sample data (skipped if already there)"
if [ "$($PSQL -tAc "select to_regclass('public.users') is not null")" != "t" ]; then
  $PSQL < phase0/seed.sql | tee "$OUT/seed.txt"
else
  echo "users already exists"
fi

log "List the probes bpftrace can see"
docker exec $C bpftrace -l 'usdt:/usr/local/pgsql/bin/postgres:*' | tee "$OUT/probes.txt" | head -60
echo "probe count: $(wc -l < "$OUT/probes.txt")"

$PSQL -tAc "select relname, relfilenode, pg_relation_filepath(oid) from pg_class where relname in ('users','users_pkey')" \
  | tee "$OUT/relations.txt"
HEAP=$($PSQL -tAc "select current_setting('data_directory') || '/' || pg_relation_filepath('users')")
IDX=$($PSQL -tAc "select current_setting('data_directory') || '/' || pg_relation_filepath('users_pkey')")

cache_summary() {  # $1 = label
  docker exec $C sh -c "pg-mincore $HEAP $HEAP.* $IDX 2>/dev/null" > "$OUT/cache-$1.jsonl" || true
  # print file, blocks, resident, partial (without the long map)
  sed -E 's/,"map":"[0-9]*"//' "$OUT/cache-$1.jsonl"
}

trace_query() {  # $1 = label, $2 = SQL
  local f="$OUT/trace-$1.jsonl"
  docker exec $C pkill -INT bpftrace 2>/dev/null || true
  docker exec $C bpftrace /phase0/trace.bt > "$f" 2> "$OUT/trace-$1.err" &
  local bp=$!
  for i in $(seq 1 30); do
    grep -q TRACER_READY "$f" 2>/dev/null && break
    sleep 1
  done
  if ! grep -q TRACER_READY "$f" 2>/dev/null; then
    echo "bpftrace did not attach. stderr:"; cat "$OUT/trace-$1.err"; kill $bp 2>/dev/null || true; return 1
  fi
  # Parallel workers are separate processes the tracer does not follow, so turn
  # them off for this session only.
  $PSQL -c "SET max_parallel_workers_per_gather = 0" -c '\timing on' \
        -c "/* trace:phase0 */ $2" > "$OUT/result-$1.txt"
  sleep 1
  docker exec $C pkill -INT bpftrace || true
  wait $bp 2>/dev/null || true
  echo "events: $(grep -c '"ev"' "$f" || true)"
  echo "buffer hits:   $(grep -c '"ev":"buffer_read_done".*"found":1' "$f" || true)"
  echo "buffer misses: $(grep -c '"ev":"buffer_read_done".*"found":0' "$f" || true)"
  echo "file reads:    $(grep -c '"ev":"file_read"' "$f" || true)"
  grep '^Time' "$OUT/result-$1.txt" || true
  grep -i lost "$f" "$OUT/trace-$1.err" || true
  docker exec $C python3 /phase0/summarize.py "/$f" | tee "$OUT/summary-$1.txt"
}

LOOKUP="SELECT * FROM users WHERE id = 520;"

log "COLD point lookup: restart Postgres (empty buffer pool) + drop OS page cache"
docker compose restart postgres; wait_ready
docker exec $C sh -c 'sync; echo 3 > /proc/sys/vm/drop_caches'
echo "-- OS cache before:"; cache_summary cold-before
trace_query cold-lookup "$LOOKUP"
echo "-- first 20 events:"; grep '"ev"' "$OUT/trace-cold-lookup.jsonl" | head -20
echo "-- OS cache after:"; cache_summary cold-after

log "WARM point lookup (same query again)"
trace_query warm-lookup "$LOOKUP"
grep '"ev"' "$OUT/trace-warm-lookup.jsonl" | head -20

log "Overhead check: full scan, untraced vs traced"
$PSQL -c "SET max_parallel_workers_per_gather = 0" -c "\\timing on" -c "SELECT count(*) FROM users;" | tee "$OUT/scan-untraced.txt"
trace_query traced-scan "SELECT count(*) FROM users;"

log "Done. Results are in $OUT/"
