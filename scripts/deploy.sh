#!/usr/bin/env bash
# Install the locally built app on the phone over SSH (development only).
#
#   scripts/deploy.sh          install build/rpm/out/*.aarch64.rpm (scripts/build-rpm.sh first)
#   scripts/deploy.sh --qml    copy only app/qml/ over the installed app's QML, no RPM build needed
#
# Root on the phone goes through devel-su, which asks for the developer-mode password; run this from a real terminal
# (devel-su needs a tty), or set SFOS_AS_ROOT. A failed devel-su fails the script. Environment:
#   DEVICE        SSH destination (default: defaultuser@jolla)
#   SFOS_AS_ROOT  command run as `$SFOS_AS_ROOT <ssh-destination> <shell command>` that runs the command as root on
#                 the device, in place of the interactive devel-su
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEVICE="${DEVICE:-defaultuser@jolla}"

as_root() { # <shell command>
    if [[ -n "${SFOS_AS_ROOT:-}" ]]; then
        "$SFOS_AS_ROOT" "$DEVICE" "$1"
    else
        ssh -t "$DEVICE" "devel-su $1"
    fi
}

if [[ "${1:-}" == "--qml" ]]; then
    # root:root in the archive: extracting as root keeps the archive's uid, and local uid 1000 is `system` on the phone.
    tar -C "$ROOT/app" --owner=0 --group=0 -czf - qml | ssh "$DEVICE" 'cat > /tmp/trident-qml.tar.gz'
    s=0
    as_root 'tar -C /usr/share/harbour-trident -xzf /tmp/trident-qml.tar.gz' || s=$?
    ssh "$DEVICE" 'rm -f /tmp/trident-qml.tar.gz'
    exit $s
fi

rpms=("$ROOT"/build/rpm/out/harbour-trident-*.aarch64.rpm)
[[ -f "${rpms[0]}" ]] || { echo "deploy.sh: no RPM in build/rpm/out (run scripts/build-rpm.sh)" >&2; exit 1; }
scp "${rpms[0]}" "$DEVICE:/tmp/harbour-trident.rpm"
# --force: every local build is version 0.0.0-1, so a plain upgrade would refuse it.
s=0
as_root 'rpm -U --force /tmp/harbour-trident.rpm' || s=$?
ssh "$DEVICE" 'rm -f /tmp/harbour-trident.rpm'
exit $s
