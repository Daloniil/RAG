#!/bin/bash
set -e

if [ ! -s "$PGDATA/PG_VERSION" ]; then
  echo "Waiting for postgres master..."
  until pg_isready -h postgres -p 5432 -U postgres; do
    sleep 1
  done
  rm -rf "$PGDATA"/*
  echo "Running pg_basebackup from master..."
  PGPASSWORD=replicator_pass pg_basebackup -h postgres -p 5432 -U replicator -D "$PGDATA" -Fp -Xs -P -R
  chmod 0700 "$PGDATA"
  chown -R postgres:postgres "$PGDATA"
fi

exec docker-entrypoint.sh postgres -c hot_standby=on
