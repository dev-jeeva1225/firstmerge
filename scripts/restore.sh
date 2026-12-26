#!/usr/bin/env bash
# Restores a backup from scripts/backup.sh into a database (DECISIONS D29, docs/RUNBOOK.md).
# Replaces the objects it contains (--clean), so point it at an empty or a throwaway database
# first and check the result before restoring over production.
#
#   DATABASE_URL=... PGUSER=... PGPASSWORD=... BACKUP_PASSPHRASE=... scripts/restore.sh BACKUP_FILE
set -euo pipefail

in=${1:?usage: scripts/restore.sh BACKUP_FILE}
: "${DATABASE_URL:?DATABASE_URL is required}" "${PGUSER:?PGUSER is required}"
: "${PGPASSWORD:?PGPASSWORD is required}" "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is required}"
url=${DATABASE_URL#jdbc:}
# The client must match the server's major version (Neon: 17 by default). A newer pg_dump
# writes settings an older server rejects on restore.
: "${PG_VERSION:=17}"

# Decrypt fully first: gpg checks the integrity tag only at the end of the stream, and
# pg_restore --clean would already have dropped tables if a corrupt file were streamed into it.
tmp=$(mktemp "${TMPDIR:-/tmp}/firstmerge-restore.XXXXXX")
chmod 600 "$tmp"
trap 'rm -f "$tmp"' EXIT
gpg --batch --yes --quiet --pinentry-mode loopback --decrypt --passphrase-fd 3 --output "$tmp" "$in" \
  3<<<"$BACKUP_PASSPHRASE"

url=${url//channelBinding=/channel_binding=}
PGURL=$url docker run --rm -i -e PGURL -e PGUSER -e PGPASSWORD "postgres:${PG_VERSION}-alpine" \
  sh -c 'exec pg_restore --no-owner --no-privileges --clean --if-exists --exit-on-error --dbname "$PGURL"' <"$tmp"

echo "Restored $in"
