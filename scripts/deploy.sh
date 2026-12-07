#!/usr/bin/env bash
# Install the locally built app on the phone over SSH (development only).
#
#   scripts/deploy.sh          install build/rpm/out/*.aarch64.rpm (scripts/build-rpm.sh first)
#   scripts/deploy.sh --qml    copy only app/qml/ over the installed app's QML, no RPM build needed
#
# Root on the phone goes through devel-su, which asks for the developer-mode password; run this from a real terminal
# (devel-su needs a tty). A failed devel-su fails the script. Environment:
#   DEVICE   SSH destination (default: defaultuser@jolla)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEVICE="${DEVICE:-defaultuser@jolla}"

if [[ "${1:-}" == "--qml" ]]; then
    tar -C "$ROOT/app" -czf - qml | ssh "$DEVICE" 'cat > /tmp/trident-qml.tar.gz'
    ssh -t "$DEVICE" 'devel-su tar -C /usr/share/harbour-trident -xzf /tmp/trident-qml.tar.gz; s=$?; rm -f /tmp/trident-qml.tar.gz; exit $s'
    exit 0
fi

rpms=("$ROOT"/build/rpm/out/harbour-trident-*.aarch64.rpm)
[[ -f "${rpms[0]}" ]] || { echo "deploy.sh: no RPM in build/rpm/out (run scripts/build-rpm.sh)" >&2; exit 1; }
scp "${rpms[0]}" "$DEVICE:/tmp/harbour-trident.rpm"
# --force: every local build is version 0.0.0-1, so a plain upgrade would refuse it.
ssh -t "$DEVICE" 'devel-su rpm -U --force /tmp/harbour-trident.rpm; s=$?; rm -f /tmp/harbour-trident.rpm; exit $s'
