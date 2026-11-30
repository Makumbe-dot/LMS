#!/bin/bash
# Deploys a version straight from GitHub, so what runs is exactly what is in the
# repository (nothing uncommitted from anyone's PC). Runs on the server:
#
#   /opt/lms/current/deploy/github-release.sh                # the newest commit on main
#   /opt/lms/current/deploy/github-release.sh some-branch    # or a branch, tag or commit
#
# From your PC, the same in one line:  ssh deploy@SERVER /opt/lms/current/deploy/github-release.sh
# The very first time, before /opt/lms/current exists:
#   ssh deploy@SERVER 'bash -s' -- main < deploy/github-release.sh
#
# The repository is LMS_REPO in /opt/lms/shared/.env, or the default below. A
# private repository needs a read-only deploy key on the server and the
# git@github.com: address (see deploy/README.md).
set -euo pipefail

REF="${1:-main}"
LMS=/opt/lms
ENV_FILE="$LMS/shared/.env"
REPO=""
[ -f "$ENV_FILE" ] && REPO="$(grep -E '^LMS_REPO=' "$ENV_FILE" | tail -1 | cut -d= -f2- || true)"
REPO="${REPO:-https://github.com/Makumbe-dot/LMS.git}"

INCOMING="$(mktemp -d "$LMS/releases/.incoming-XXXXXX")"
trap 'rm -rf "$INCOMING"' EXIT

echo "== fetching $REF from $REPO"
git -C "$INCOMING" init -q
git -C "$INCOMING" remote add origin "$REPO"
# Only the one commit, not the history: quick, and enough to build.
git -C "$INCOMING" fetch -q --depth 1 origin "$REF"
git -C "$INCOMING" -c advice.detachedHead=false checkout -q FETCH_HEAD
COMMIT="$(git -C "$INCOMING" rev-parse --short=10 HEAD)"
echo "   $(git -C "$INCOMING" log -1 --format='%h %s (%cd)' --date=short)"

STAMP="$(date +%Y%m%d-%H%M%S)-$COMMIT"
DIR="$LMS/releases/$STAMP"
mv "$INCOMING" "$DIR"
trap - EXIT

if [ ! -f "$ENV_FILE" ]; then
    echo
    echo "Fetched to $DIR. First release: create the settings, then start it:"
    echo "  $DIR/deploy/init-env.sh <domain> [test-phone] [cloudflare-tunnel-token]"
    echo "  $DIR/deploy/release.sh"
    exit 0
fi
exec "$DIR/deploy/release.sh"
