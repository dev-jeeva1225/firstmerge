#!/usr/bin/env bash
# Nightly backup (DECISIONS D29): a pg_dump of the database, without session rows, encrypted
# with a passphrase. Used by .github/workflows/backup.yml; runs the same way locally.
#
#   DATABASE_URL=... PGUSER=... PGPASSWORD=... BACKUP_PASSPHRASE=... scripts/backup.sh OUT_FILE
#
# DATABASE_URL may be a JDBC URL (jdbc:postgresql://host/db?sslmode=require). pg_dump runs in
# Docker (postgres:$PG_VERSION-alpine, default 17). Needs docker and gpg.
set -euo pipefail

out=${1:?usage: scripts/backup.sh OUT_FILE}
: "${DATABASE_URL:?DATABASE_URL is required}" "${PGUSER:?PGUSER is required}"
: "${PGPASSWORD:?PGPASSWORD is required}" "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is required}"
url=${DATABASE_URL#jdbc:}
# JDBC spells it channelBinding; libpq wants channel_binding.
url=${url//channelBinding=/channel_binding=}
# The client must match the server's major version (Neon: 17 by default). A newer pg_dump
# writes settings an older server rejects on restore.
: "${PG_VERSION:=17}"

# Session rows are left out: they are short-lived login state, and nothing to restore.
# The URL goes in through the environment, never as an argument, so it cannot show up in
# `ps` or `docker inspect` even if it carries credentials.
PGURL=$url docker run --rm -e PGURL -e PGUSER -e PGPASSWORD "postgres:${PG_VERSION}-alpine" \
  sh -c 'exec pg_dump "$PGURL" --format=custom --no-owner --no-privileges --exclude-table-data="spring_session*"' \
  | gpg --batch --yes --quiet --pinentry-mode loopback --symmetric --cipher-algo AES256 \
      --passphrase-fd 3 --output "$out" 3<<<"$BACKUP_PASSPHRASE"

echo "Backup written: $out ($(wc -c <"$out" | tr -d ' ') bytes, encrypted)"
