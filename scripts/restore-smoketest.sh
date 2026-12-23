#!/usr/bin/env bash
#
# scripts/restore-smoketest.sh
#
# Proves the off-site backup can actually be restored. Spins up a DISPOSABLE
# Postgres 18 cluster in a temp dir on port 5433 (so it never touches remi_test
# / remi_demo, which run on Postgres 16 at 5432), restores the LATEST R2 backup
# into it via restore-from-backup.ts (which fails unless every table came back
# with every row), then tears everything down. Leaves no trace.
#
# Usage: bash scripts/restore-smoketest.sh  (R2_* and BACKUP_ENCRYPTION_KEY from .env)
set -euo pipefail

PG18="/opt/homebrew/opt/postgresql@18/bin"
PORT=5433
DB="remi_restore_check"
CLUSTER="$(mktemp -d -t remi-restore-cluster)"

cleanup() {
  "$PG18/pg_ctl" -D "$CLUSTER" stop -m immediate >/dev/null 2>&1 || true
  rm -rf "$CLUSTER"
}
trap cleanup EXIT

echo "• initialising throwaway pg18 cluster in $CLUSTER"
"$PG18/initdb" -D "$CLUSTER" -U postgres -A trust --no-locale -E UTF8 >/dev/null

echo "• starting it on 127.0.0.1:$PORT"
"$PG18/pg_ctl" -D "$CLUSTER" \
  -o "-p $PORT -k $CLUSTER -c listen_addresses=127.0.0.1" \
  -l "$CLUSTER/server.log" -w start

"$PG18/createdb" -h 127.0.0.1 -p "$PORT" -U postgres "$DB"

echo "• restoring latest backup into the throwaway db"
PG_RESTORE_PATH="$PG18/pg_restore" \
  npx tsx scripts/restore-from-backup.ts \
  --key=latest \
  --target="postgresql://postgres@127.0.0.1:$PORT/$DB"

echo "✓ restore smoketest passed — backup is recoverable"
