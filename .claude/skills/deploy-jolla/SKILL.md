---
name: deploy-jolla
description: Install the current Trident build on the Jolla Phone over SSH and check it runs - devel-su password comes from Proton Pass, no human needed. Use when the user says "deploy", "install on the phone", "try it on the Jolla", or a change needs testing on the device.
---

# Deploy Trident to the Jolla

Device: `defaultuser@jolla` (passwordless SSH, BatchMode works; busybox userland). Root goes through `devel-su`;
`scripts/deploy.sh` feeds it the developer-mode password from Proton Pass when `DEVEL_SU_PASS_SHARE` is set
(`.claude/settings.local.json` `env`). The password is piped `pass-cli` → `ssh` → `devel-su` stdin. Never print it,
never pass it as an argument, never read it into a variable you echo.

Access is a pass-cli **agent** (`trident-deploy`) that can read only the "Jolla SSH" item, with its own session dir
(`PROTON_PASS_SESSION_DIR`). Its session lasts 2 hours; `deploy.sh` logs in again from `PROTON_PASS_TOKEN_FILE`
on its own. Every read is audited (`pass-cli agent monitor trident-deploy`, user session needed).

## 1. Preflight

```sh
[ -n "$DEVEL_SU_PASS_SHARE" ] && [ -r "$PROTON_PASS_TOKEN_FILE" ] && command -v pass-cli
ssh -o BatchMode=yes -o ConnectTimeout=5 defaultuser@jolla true   # fails → phone off/asleep/not on the network: ask
```

Missing settings or no `pass-cli` → fall back: tell the user to run `scripts/deploy.sh` in their own terminal (not
via `!`; devel-su needs a tty there). Re-login failing (token expired, created 2026-12-07 for 3 months) → ask the
user to `! pass-cli login` (their own session, default dir) and `! pass-cli agent renew trident-deploy --expiration 3m`
and to save the new token to the token file. Don't try to work around it with their personal session.

## 2. Pick the deploy

- **Only files under `app/qml/` changed** since the installed build → `scripts/deploy.sh --qml` (seconds, no build).
- **Anything else** (C++ in `app/src/`, backend, rpm spec) → an RPM is needed in `build/rpm/out/`:
  - local: `scripts/assemble.sh && scripts/build-backend.sh && scripts/build-addons.sh && scripts/build-rpm.sh`
    (see `docs/PLAN.md`; never cp into `build/`, re-run `assemble.sh`)
  - or CI: ask before `gh workflow run release.yml --ref <branch>`, then download the artifact into `build/rpm/out/`.
  - then `scripts/deploy.sh`.

A nonzero exit means devel-su or rpm failed: report the output, don't retry blindly (3 wrong passwords can lock the
Proton Pass session).

## 3. Verify it landed

Compare a changed file on the phone with the local copy:

```sh
md5sum app/qml/pages/SomePage.qml
ssh defaultuser@jolla md5sum /usr/share/harbour-trident/qml/pages/SomePage.qml
```

## 4. Run it and read the log

Ask the user to close the app if it's open (killing processes on the phone needs their OK), then:

```sh
ssh defaultuser@jolla 'QT_LOGGING_TO_CONSOLE=1 sh -c "sailjail -v -o stdout -p harbour-trident.desktop /usr/bin/harbour-trident; echo EXIT=\$?" > /tmp/trident-run.log 2>&1 &'
ssh defaultuser@jolla 'cat /tmp/trident-run.log'
```

Look for `QML`/`qml:` errors, `TypeError`, `ReferenceError`, `BackendProcess:` lines. The phone runs Qt 5.6.3;
local qmllint (5.15) misses Qt 5.6 errors, so this log is the real check. Backend state: run
`/usr/share/harbour-trident/node/bin/node` with a one-line `getState` JSON-RPC request against
`~/.local/share/ch.linusrg/trident/trident.sock`.

Things you can't check (UI looks right, taps work, linking): ask the user to look and report.
