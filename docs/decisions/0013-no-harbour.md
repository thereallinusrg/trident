# 0013 — Not in Jolla's Harbour store

## Context

PLAN said "Not targeting Harbour or Chum for now" without evidence. Trident runs in Sailjail with all its permissions
(0003, 0004), so the question was whether anything other than the background service keeps it out of Harbour.

## Decision

Trident is not published in Harbour. The main reason is the bundled Node runtime: Harbour allows one executable, the
app's own binary in `/usr/bin`, and Trident's architecture (0001, 0002, 0003) runs upstream's backend under a
separate Node binary in `/usr/share/harbour-trident/node`, with native Node addons next to it. The background
service is a second blocker: Harbour allows no systemd user unit and no RPM scriptlets, which start at login (0004)
and restarting the app on update (#128) need. OpenRepos and GitHub Releases have no such validator.

## Evidence

The Harbour validator (`rpmvalidation` v1.111, suite `harbour`, target SailfishOS-5.2.0.15-aarch64, in the
`trident-sfos` SDK image) on `harbour-trident-0.1.0~alpha.20-1.aarch64.rpm`, 2026-12-24: 7 of 17 checks fail.

- **Node:** `ELF binary in wrong location (must be /usr/bin/harbour-trident)` for `node/bin/node`, `argon2.node` and
  `better_sqlcipher.node`; `File must not be executable` for `node` and the addons.
- **Background service:** `Installation not allowed in this location` for `/usr/lib/systemd/user/harbour-trident.service`
  and its `post-user-session.target.wants` link; `preuninstall` and `posttrans` scripts not allowed.
- **QML APIs:** `Import 'Amber.QrFilter 1.0' is not allowed` (QR scanning, #39); the dependencies
  `qr-filter-qml-plugin`, `sailfish-components-pickers-qt5` (file pickers), `sailjail`, `/bin/sh` and `/usr/bin/env`
  are not allowed.
- **Fixable packaging:** the version may only hold digits and dots; `/usr/share/licenses/` and
  `/usr/share/lipstick/notificationcategories/` are not allowed; executable `.js` files in `node-gyp-build`.
- **Passed:** Sandboxing (all twelve Sailjail permissions are accepted), desktop file, icons, RPATH, symbols, provides,
  dependencies, architecture.

To run it again: copy the RPM under `/home/mersdk` in the SDK container (sb2 maps only that) and run
`rpmvalidation -t SailfishOS-5.2.0.15-aarch64 <rpm>`.

## Consequences

- Getting into Harbour would mean embedding Node in the Qt binary (`libnode`) or dropping upstream's backend, which is
  Trident's reason to exist (0001). Neither is planned.
- Releases go to GitHub Releases and later OpenRepos (PLAN, distribution target).
