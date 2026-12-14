#!/bin/bash
# The nightly run on the server, started by the deploy user's cron at 22:00
# (installed by server-setup.sh):
#
#   1. the application's batch and a verified database backup (the `jobs`
#      service: backend/docker/nightly.sh), into the backups volume;
#   2. a copy of that volume to off-site storage, encrypted by rclone before it
#      leaves the server, so losing the server does not lose the loan book;
#   3. a ping to HEALTHCHECK_URL, if set, so a failure (or a night that never
#      ran) reaches a person.
#
# Output is appended to /opt/lms/logs/nightly.log by cron.
set -uo pipefail

LMS=/opt/lms
ENV_FILE="$LMS/shared/.env"
cd "$LMS/current" || exit 1

# One value from .env. (Not sourced: values such as APP_NAME hold spaces.)
setting() { grep -E "^$1=" "$ENV_FILE" | tail -n 1 | cut -d= -f2-; }
compose() { docker compose -f docker-compose.yml -f docker-compose.prod.yml "$@"; }
log() { echo "$(date '+%F %T')  $*"; }

failures=0
log "===== nightly run starting ($(basename "$(readlink -f "$LMS/current")")) ====="

compose run --rm jobs "$@" || { failures=$((failures + 1)); log "FAILED: batch or backup"; }

REMOTE="$(setting OFFSITE_REMOTE)"
if [ -z "$REMOTE" ] || [ ! -s "$LMS/shared/rclone/rclone.conf" ]; then
    log "FAILED: no off-site copy (OFFSITE_REMOTE or shared/rclone/rclone.conf missing)"
    failures=$((failures + 1))
else
    # copy, never sync: a backup pruned or deleted here stays off-site until the
    # bucket's own lifecycle rule expires it.
    if docker run --rm \
            -v lms_backups:/backups:ro \
            -v "$LMS/shared/rclone:/config/rclone" \
            rclone/rclone:latest copy /backups "$REMOTE" \
            --include '*.bak' --include 'media-*.tar.gz' --stats-one-line -v; then
        log "OK: backups copied to $REMOTE"
    else
        failures=$((failures + 1)); log "FAILED: off-site copy to $REMOTE"
    fi
fi

PING="$(setting HEALTHCHECK_URL)"
if [ -n "$PING" ]; then
    if [ "$failures" -eq 0 ]; then url="$PING"; else url="$PING/fail"; fi
    curl -fsS -m 10 --retry 3 -o /dev/null "$url" || log "could not reach HEALTHCHECK_URL"
fi

log "===== nightly run finished, $failures failure(s) ====="
exit "$failures"
