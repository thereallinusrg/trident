#!/usr/bin/env bash
# Install the locally built app on the phone over SSH (development only).
#
#   scripts/deploy.sh          install build/rpm/out/*.aarch64.rpm (scripts/build-rpm.sh first)
#   scripts/deploy.sh --qml    copy only app/qml/ over the installed app's QML, no RPM build needed
#
# Root on the phone goes through devel-su, which asks for the developer-mode password. Two ways to answer it:
#   - DEVEL_SU_PASS_REF set (a Proton Pass secret reference, e.g. pass://<vault>/<item>/password): the password
#     comes from `pass-cli item view` and is piped to devel-su, which reads it from stdin when there is no tty.
#     It never appears in the terminal. Needs pass-cli logged in (`pass-cli login`). Works without a tty.
#   - otherwise devel-su prompts, so run this from a real terminal.
# A failed devel-su fails the script. Environment:
#   DEVICE             SSH destination (default: defaultuser@jolla)
#   DEVEL_SU_PASS_REF  see above
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEVICE="${DEVICE:-defaultuser@jolla}"

as_root() { # <remote shell command>; run through devel-su on the phone
    if [[ -n "${DEVEL_SU_PASS_REF:-}" ]]; then
        PROTON_PASS_AGENT_REASON="${PROTON_PASS_AGENT_REASON:-Trident deploy: devel-su on the Jolla}" \
            pass-cli item view "$DEVEL_SU_PASS_REF" | ssh -T "$DEVICE" "devel-su $1"
    else
        ssh -t "$DEVICE" "devel-su $1"
    fi
}

if [[ "${1:-}" == "--qml" ]]; then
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
