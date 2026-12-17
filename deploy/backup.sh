#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Back up the production database and media volume: verified, rotated and,
# optionally, copied off-site.
#
#   deploy/backup.sh               scheduled run (cron): database + media
#   deploy/backup.sh --pre-deploy  database only; deploy-production.sh runs it
#                                  before replacing any container
#
# Layout under BACKUP_DIR (default /var/backups/lksystem, owner-only files):
#   db/daily/       pg_dump custom format, newest KEEP_DAILY kept (14 = 7 days at 2 runs/day)
#   db/weekly/      first run of each Sunday, newest KEEP_WEEKLY kept (8)
#   db/monthly/     first run of each 1st, newest KEEP_MONTHLY kept (6)
#   db/pre-deploy/  one per deploy, newest KEEP_PRE_DEPLOY kept (5)
#   media/          tar.gz of the media volume, newest KEEP_MEDIA kept (7)
#
# A dump only counts once it has been read back in full (pg_restore to
# /dev/null); a failed check deletes it and exits non-zero.
#
# Off-site: set BACKUP_RCLONE_REMOTE (e.g. "lkcrypt:lksystem", an rclone
# *crypt* remote) and every run copies BACKUP_DIR there. `rclone copy` never
# deletes on the remote, so a compromised or broken VPS cannot wipe the
# off-site copies: give the bucket its own retention rule instead.
#
# Settings may also come from deploy/lksystem.env (BACKUP_DIR,
# BACKUP_RCLONE_REMOTE, KEEP_*). See deploy/README.md for setup and restore.
# ---------------------------------------------------------------------------
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$ROOT_DIR/deploy/lksystem.env" ]]; then
  set -a
  # shellcheck source=/dev/null
  source "$ROOT_DIR/deploy/lksystem.env"
  set +a
fi

DB_CONTAINER="${DB_CONTAINER:-lksystem_prod_db}"
MEDIA_VOLUME="${MEDIA_VOLUME:-lksystem-prod_media_volume}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/lksystem}"
BACKUP_RCLONE_REMOTE="${BACKUP_RCLONE_REMOTE:-}"
KEEP_DAILY="${KEEP_DAILY:-14}"
KEEP_WEEKLY="${KEEP_WEEKLY:-8}"
KEEP_MONTHLY="${KEEP_MONTHLY:-6}"
KEEP_PRE_DEPLOY="${KEEP_PRE_DEPLOY:-5}"
KEEP_MEDIA="${KEEP_MEDIA:-7}"
# Any image with tar that is already on the host; the database image always is.
TAR_IMAGE="${TAR_IMAGE:-postgres:15-alpine}"

mode="scheduled"
case "${1:-}" in
  --pre-deploy) mode="pre-deploy" ;;
  "") ;;
  *) echo "usage: $0 [--pre-deploy]" >&2; exit 2 ;;
esac

log() { echo "$(date '+%Y-%m-%dT%H:%M:%S%z') [backup:$mode] $*"; }
fail() { log "ERROR: $*"; exit 1; }

umask 077  # dumps contain customer data
mkdir -p "$BACKUP_DIR"/db/daily "$BACKUP_DIR"/db/weekly "$BACKUP_DIR"/db/monthly \
         "$BACKUP_DIR"/db/pre-deploy "$BACKUP_DIR"/media \
  || fail "cannot create $BACKUP_DIR - run once: sudo install -d -m 700 -o \"\$USER\" $BACKUP_DIR"

# One run at a time: a slow dump must not overlap the next one.
exec 9>"$BACKUP_DIR/.lock"
flock -n 9 || fail "another backup is still running"

[[ "$(docker inspect -f '{{.State.Running}}' "$DB_CONTAINER" 2>/dev/null)" == "true" ]] \
  || fail "database container $DB_CONTAINER is not running"

stamp="$(date '+%Y%m%d-%H%M%S')"
today="$(date '+%Y%m%d')"

# keep_newest DIR N: delete everything but the N newest backups in DIR.
keep_newest() {
  local dir="$1" keep="$2"
  # (grep finds nothing in an empty folder: that is not an error)
  ls -1t "$dir" | { grep -v '\.partial$' || true; } | tail -n +"$((keep + 1))" | while read -r f; do
    rm -f -- "$dir/$f"
  done
}

dump_db() {
  local target="$1" tmp="$1.partial"
  log "Dumping the database from $DB_CONTAINER..."
  docker exec "$DB_CONTAINER" sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' >"$tmp" \
    || { rm -f "$tmp"; fail "pg_dump failed"; }
  # Read the whole archive back: a truncated or corrupt dump fails here, not
  # on the day it is needed.
  docker exec -i "$DB_CONTAINER" pg_restore -f /dev/null <"$tmp" \
    || { rm -f "$tmp"; fail "dump verification failed (pg_restore could not read it back)"; }
  mv "$tmp" "$target"
  log "Database dump OK: $target ($(du -h "$target" | cut -f1))"
}

if [[ "$mode" == "pre-deploy" ]]; then
  dump_db "$BACKUP_DIR/db/pre-deploy/lksystem-db-$stamp.dump"
  keep_newest "$BACKUP_DIR/db/pre-deploy" "$KEEP_PRE_DEPLOY"
else
  daily="$BACKUP_DIR/db/daily/lksystem-db-$stamp.dump"
  dump_db "$daily"
  # Weekly / monthly copies are hard links: no extra disk space.
  if [[ "$(date +%u)" == "7" ]] && ! ls "$BACKUP_DIR/db/weekly" | grep -q "$today"; then
    ln "$daily" "$BACKUP_DIR/db/weekly/"
  fi
  if [[ "$(date +%d)" == "01" ]] && ! ls "$BACKUP_DIR/db/monthly" | grep -q "$today"; then
    ln "$daily" "$BACKUP_DIR/db/monthly/"
  fi
  keep_newest "$BACKUP_DIR/db/daily" "$KEEP_DAILY"
  keep_newest "$BACKUP_DIR/db/weekly" "$KEEP_WEEKLY"
  keep_newest "$BACKUP_DIR/db/monthly" "$KEEP_MONTHLY"

  media="$BACKUP_DIR/media/lksystem-media-$stamp.tar.gz"
  log "Archiving the media volume $MEDIA_VOLUME..."
  docker run --rm -v "$MEDIA_VOLUME":/media:ro --entrypoint tar "$TAR_IMAGE" czf - -C /media . >"$media.partial" \
    && gzip -t "$media.partial" \
    || { rm -f "$media.partial"; fail "media archive failed"; }
  mv "$media.partial" "$media"
  log "Media archive OK: $media ($(du -h "$media" | cut -f1))"
  keep_newest "$BACKUP_DIR/media" "$KEEP_MEDIA"
fi

if [[ -n "$BACKUP_RCLONE_REMOTE" ]]; then
  command -v rclone >/dev/null || fail "BACKUP_RCLONE_REMOTE is set but rclone is not installed"
  log "Copying to the off-site remote $BACKUP_RCLONE_REMOTE..."
  rclone copy "$BACKUP_DIR" "$BACKUP_RCLONE_REMOTE" --exclude ".lock" --exclude "*.partial" \
    || fail "off-site copy failed (the local backup is fine)"
fi

log "Done."
