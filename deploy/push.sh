#!/bin/bash
# Ships this working copy to the server and makes it live. Run from the
# repository root in Git Bash (Windows) or any shell (Linux, macOS):
#
#   deploy/push.sh deploy@SERVER_IP
#
# What it sends is exactly what git would: every tracked file plus new files that
# are not ignored, as they are on disk now. So .env files, node_modules, media,
# logs and builds never leave this machine. The server builds the images itself.
set -euo pipefail

TARGET="${1:?usage: deploy/push.sh deploy@SERVER_IP}"
cd "$(git rev-parse --show-toplevel)"

STAMP="$(date +%Y%m%d-%H%M%S)-$(git rev-parse --short HEAD)"
if [ -n "$(git status --porcelain)" ]; then
    STAMP="$STAMP-dirty"
    echo "Note: uncommitted changes are included ($(git status --porcelain | wc -l) files)."
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
git ls-files -co --exclude-standard | while IFS= read -r f; do
    [ -f "$f" ] && printf '%s\n' "$f"
done > "$WORK/files"
tar -czf "$WORK/release.tgz" -T "$WORK/files"
echo "Packed $(wc -l < "$WORK/files") files ($(du -h "$WORK/release.tgz" | cut -f1)) as $STAMP"

scp -q "$WORK/release.tgz" "$TARGET:/opt/lms/releases/$STAMP.tgz"
ssh "$TARGET" bash -s -- "$STAMP" <<'REMOTE'
set -euo pipefail
STAMP="$1"
DIR="/opt/lms/releases/$STAMP"
mkdir -p "$DIR"
tar -xzf "$DIR.tgz" -C "$DIR"
rm -f "$DIR.tgz"
# A tar made on Windows carries no executable bits; the containers need them.
find "$DIR" -name '*.sh' -exec chmod +x {} +
# Nor, from a Windows editor, necessarily Unix line endings, which bash, the
# Docker entrypoints and nginx need. (git would normalise them; a tar does not.)
find "$DIR" \( -name '*.sh' -o -name '*.yml' -o -name '*.template' -o -name Dockerfile \) \
    -not -path '*/node_modules/*' -exec sed -i 's/\r$//' {} +
if [ ! -f /opt/lms/shared/.env ]; then
    echo
    echo "Uploaded to $DIR. First release: create the settings, then start it:"
    echo "  $DIR/deploy/init-env.sh <domain> [test-phone] [cloudflare-tunnel-token]"
    echo "  $DIR/deploy/release.sh"
    exit 0
fi
"$DIR/deploy/release.sh"
REMOTE
