#!/usr/bin/env bash
# Install the locally built app on the phone over SSH (development only).
#
#   scripts/deploy.sh          install build/rpm/out/*.aarch64.rpm (scripts/build-rpm.sh first)
#   scripts/deploy.sh --qml    copy only app/qml/ over the installed app's QML, no RPM build needed
#
# Root on the phone goes through devel-su, which asks for the developer-mode password. Two ways to answer it:
#   - DEVEL_SU_PASS_SHARE set: the password comes from Proton Pass (`pass-cli item view`, field "password") and is
#     piped to devel-su, which reads it from stdin when there is no tty. It never appears in the terminal. Meant for
#     a pass-cli agent that sees only this item (an item share). When the pass-cli session has expired and
#     PROTON_PASS_TOKEN_FILE is set, logs in again with the agent token in that file.
#   - otherwise devel-su prompts, so run this from a real terminal.
# A failed devel-su fails the script. Environment:
#   DEVICE                  SSH destination (default: defaultuser@jolla)
#   DEVEL_SU_PASS_SHARE     Proton Pass share ID holding the password item
#   DEVEL_SU_PASS_ITEM      item title (default: Jolla SSH)
#   PROTON_PASS_TOKEN_FILE  file with the agent token (pst_…), for re-login
#   PROTON_PASS_SESSION_DIR pass-cli's session directory, keep the agent's apart from a personal login
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEVICE="${DEVICE:-defaultuser@jolla}"

password() { # print the devel-su password from Proton Pass
    if ! pass-cli info >/dev/null 2>&1 && [[ -n "${PROTON_PASS_TOKEN_FILE:-}" ]]; then
        PROTON_PASS_PERSONAL_ACCESS_TOKEN="$(<"$PROTON_PASS_TOKEN_FILE")" pass-cli login >/dev/null
    fi
    PROTON_PASS_AGENT_REASON="${PROTON_PASS_AGENT_REASON:-Trident deploy: devel-su on the Jolla}" \
        pass-cli item view --share-id "$DEVEL_SU_PASS_SHARE" --item-title "${DEVEL_SU_PASS_ITEM:-Jolla SSH}" --field password
}

as_root() { # <remote shell command>; run through devel-su on the phone
    if [[ -n "${DEVEL_SU_PASS_SHARE:-}" ]]; then
        password | ssh -T "$DEVICE" "devel-su $1"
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
