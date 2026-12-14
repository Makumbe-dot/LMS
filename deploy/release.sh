#!/bin/bash
# Builds and starts one release on the server. deploy/push.sh uploads the code and
# calls this; it can also be run by hand to restart the current release:
#
#   /opt/lms/current/deploy/release.sh            # rebuild and restart current
#   /opt/lms/releases/<stamp>/deploy/release.sh   # switch to that release
#
# The database, borrower documents and backups live in Docker volumes, not in a
# release directory, so switching releases (or rolling back) never touches data.
# Migrations run when the backend starts; a rollback across a migration needs the
# database restored from the backup taken here, before the new code starts.
set -euo pipefail

RELEASE="$(cd "$(dirname "$0")/.." && pwd)"
LMS=/opt/lms
ENV_FILE="$LMS/shared/.env"
KEEP=5

[ -f "$ENV_FILE" ] || { echo "No $ENV_FILE yet: run deploy/init-env.sh first." >&2; exit 1; }
ln -sfn "$ENV_FILE" "$RELEASE/.env"
cd "$RELEASE"

compose() { docker compose -f docker-compose.yml -f docker-compose.prod.yml "$@"; }

echo "== building $(basename "$RELEASE")"
compose build --pull

# A backup of the live database before new migrations can touch it, when there
# is one to take (not on the very first release).
if [ -n "$(compose ps -q --status running backend 2>/dev/null)" ]; then
    echo "== backing up before switching"
    # Inside the SQL Server container, which already holds the sa password. The
    # nightly batch's retention prunes these with the other .bak files.
    compose exec -T sqlserver bash -s <<'SQL'
set -e
db="${DB_NAME:-LMS}"
file="/backups/$db-predeploy-$(date +%Y%m%d-%H%M%S).bak"
/opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$MSSQL_SA_PASSWORD" -C -b \
    -Q "BACKUP DATABASE [$db] TO DISK = N'$file' WITH INIT, CHECKSUM"
echo "Backed up to $file"
SQL
fi

echo "== starting"
# `up` itself fails when the backend does not turn healthy in time (a long
# migration, a crash): say why before stopping, rather than one line from Compose.
compose up -d --remove-orphans || {
    echo "The release did not start. Recent output:" >&2
    compose ps >&2
    compose logs --tail 80 db-init backend >&2
    echo "To go back: run the previous release's deploy/release.sh (see deploy/README.md)." >&2
    exit 1
}
# nginx looks the backend's address up once, when it starts; a backend recreated
# under an unchanged frontend may have a new one.
compose restart frontend >/dev/null

# Answering through nginx on the server itself, with the production host name,
# over "HTTPS" as Cloudflare would ask. The first start creates the database and
# runs every migration, which takes a few minutes.
DOMAIN="$(grep -E '^ALLOWED_HOSTS=' "$ENV_FILE" | cut -d= -f2 | cut -d, -f1)"
for i in $(seq 1 60); do
    if curl -fsS -H "Host: $DOMAIN" -H "X-Forwarded-Proto: https" \
            http://127.0.0.1:8080/api/health 2>/dev/null; then
        echo
        break
    fi
    [ "$i" -eq 60 ] && {
        echo "Not answering after 10 minutes. Recent backend output:" >&2
        compose ps >&2
        compose logs --tail 60 db-init backend >&2
        exit 1
    }
    sleep 10
done

ln -sfn "$RELEASE" "$LMS/current"
echo "== $(basename "$RELEASE") is live"

# Old releases, keeping the last few for a rollback.
ls -1dt "$LMS"/releases/*/ 2>/dev/null | tail -n +$((KEEP + 1)) | while read -r old; do
    [ "$(readlink -f "$old")" = "$(readlink -f "$LMS/current")" ] && continue
    rm -rf "$old"
done
docker image prune -f >/dev/null
