#!/bin/bash
# Writes /opt/lms/shared/.env from deploy/env.production.template, with secrets
# generated here on the server, so they never exist anywhere else. Run once, as
# the deploy user, from an unpacked release:
#
#   deploy/init-env.sh lms.example.com [test-phone] [cloudflare-tunnel-token]
#
# Without a tunnel token the server serves HTTPS itself through Caddy; with one,
# visitors come in through the Cloudflare Tunnel instead.
#
# It refuses to overwrite an existing .env: the database passwords in it are the
# ones SQL Server already has, and a new SECRET_KEY signs everybody out.
set -euo pipefail

DOMAIN="${1:?usage: init-env.sh DOMAIN [TEST_PHONE] [TUNNEL_TOKEN]}"
TEST_PHONE="${2:-}"
TOKEN="${3:-}"
if [ -n "$TOKEN" ]; then EDGE=tunnel; else EDGE=caddy; fi
SHARED=/opt/lms/shared
TARGET="$SHARED/.env"
TEMPLATE="$(dirname "$0")/env.production.template"

if [ -e "$TARGET" ]; then
    echo "$TARGET already exists; edit it instead of regenerating it." >&2
    exit 1
fi

# SQL Server wants three character classes; the suffix guarantees them whatever
# the random part holds. token_urlsafe only uses A-Z a-z 0-9 - _, none of which
# Docker Compose treats specially in an .env file.
gen() { python3 -c "import secrets,sys; print(secrets.token_urlsafe(int(sys.argv[1])) + 'Aa9-')" "$1"; }

umask 077
python3 - "$TEMPLATE" "$TARGET" <<EOF
import sys
text = open(sys.argv[1], encoding="utf-8").read()
for key, value in {
    "__MSSQL_SA_PASSWORD__": "$(gen 24)",
    "__DB_PASSWORD__": "$(gen 24)",
    "__SECRET_KEY__": "$(gen 64)",
    "__CLOUDFLARE_TUNNEL_TOKEN__": "$TOKEN",
    "__EDGE__": "$EDGE",
    "__DOMAIN__": "$DOMAIN",
    "__MESSAGE_TEST_RECIPIENT__": "$TEST_PHONE",
}.items():
    text = text.replace(key, value)
open(sys.argv[2], "w", encoding="utf-8").write(text)
EOF
chmod 600 "$TARGET"
echo "Wrote $TARGET for https://$DOMAIN (way in: $EDGE)"
