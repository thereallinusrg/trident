# Sailjail, systemd user services and background behaviour on Sailfish 5.2

Research for issue #10. Date: 2026-10-24. Nothing here was tested on a device. Each claim is marked
**confirmed** (read in primary source code or official docs, linked) or **inferred** (follows from
sources but not tested, or comes only from community reports).

Sources read (commit / date of HEAD at time of reading):

| Source | Commit |
| --- | --- |
| [sailfishos/sailjail](https://github.com/sailfishos/sailjail) | `b64134d` (2026-04-22, tag 1.2.0) |
| [sailfishos/sailjail-permissions](https://github.com/sailfishos/sailjail-permissions) | HEAD 2026-10 |
| [sailfishos/mapplauncherd](https://github.com/sailfishos/mapplauncherd) (invoker) | `994414b` (2026-08-14) |
| [sailfishos/lipstick](https://github.com/sailfishos/lipstick) (notification server) | `b220a97` (2026-10-21) |
| [sailfishos/nemo-keepalive](https://github.com/sailfishos/nemo-keepalive) | `c38d05b` (2025-03-21) |
| [sailfishos/mce](https://github.com/sailfishos/mce) | HEAD 2026-10 |
| [sailfishos/sdk-harbour-rpmvalidator](https://github.com/sailfishos/sdk-harbour-rpmvalidator) | `7dd7dd5` (2026-09-10) |
| [Whisperfish](https://gitlab.com/whisperfish/whisperfish) | `edb676c` (2026-10-15) |
| [Fernschreiber](https://github.com/Wunderfitz/harbour-fernschreiber) | `efef0cc` (2026-10-11) |
| [Amazfish](https://github.com/piggz/harbour-amazfish) | `ef1f44d` (2026-10-22) |
| [SailfishConnect](https://github.com/R1tschY/harbour-sailfishconnect) | `f87c3fb` (2026-08-15) |
| [Kaidan](https://invent.kde.org/network/kaidan) | `e41a79d`: **has no Sailfish port** (no sailjail/sailfish references), so it is not a useful example. |

Paths below such as `sailjail/daemon/sailjailclient.c` point into these repos.

---

## TL;DR

1. **Sandbox (confirmed).** A Sailjail app is a Firejail sandbox. It can write only to
   `~/.local/share/<Org>/<App>`, `~/.cache/<Org>/<App>` and `~/.config/<Org>/<App>`, plus the XDG dirs
   its permissions grant. It can read `/usr/share/<app>`. Network needs `Internet`. Unix sockets are
   always allowed (`protocol unix` in Base). D-Bus is filtered: the app may own `<Org>.<App>` and talk
   only to the names its permissions list. `/usr/bin` holds only the app's own binary (`--private-bin`),
   and the process runs with `nonewprivs`, `caps.drop all` and `seccomp`.
2. **systemd user services (confirmed).** An OpenRepos RPM can install `/usr/lib/systemd/user/*.service`.
   **systemd does not sandbox it.** A unit whose `ExecStart` runs a plain binary (`node …`) runs fully
   **outside** Sailjail, with all of the user's rights. It is sandboxed only when `ExecStart` goes through
   `invoker` (which wraps it in sailjail when the binary has a sandboxed desktop file) or through
   `sailjail -p <desktop>` explicitly.
3. **Harbour (confirmed) cannot do any of this.** Its validator allows files only in `/usr/bin/<name>`,
   `/usr/share/<name>/…`, the desktop file and icons. It does not allow the `AppLaunch` permission or the
   `Sandboxing` key. Jolla said in 2023: "Background services are already possible in apps on Sailfish,
   but not allowed in Harbour." **OpenRepos has no validator, so all options are open.**
4. **How comparable apps do it.**
   - **Whisperfish** runs its **single Qt binary** as a systemd user service through `invoker`, so it is
     sandboxed. The UI window is hidden on close and the process keeps running.
   - **Amazfish** and **SailfishConnect** run an unsandboxed daemon and set `Sandboxing=Disabled`.
   - **Fernschreiber** (Harbour) has no background mode.

   All of them post notifications through Nemo `Notification` (D-Bus `org.freedesktop.Notifications`).
5. **Suspend (confirmed API, inferred behaviour).** When the display is off, Sailfish goes into *late
   suspend*. Timers stop, and only hardware wake sources (such as WLAN/modem packets, depending on the
   driver) and IPHB/RTC wakeups resume the CPU. `nemo-keepalive`'s `BackgroundActivity` offers aligned
   periodic wakeups (30 s … 24 h) and holds an MCE CPU keepalive while you work. Community apps (old
   Whisperfish, Shmoose) report that long-lived TCP connections drop in late suspend unless the user runs
   `mcetool -searly`. **This must be measured on the Jolla Phone (5.2).**

---

## 1. What a Sailjail-sandboxed app can access

### Launch path (confirmed)

`sailjail` is "a thin Firejail wrapper". It reads `[X-Sailjail]` from the desktop file, builds Firejail
arguments and execs Firejail (`sailjail/README.md`). `sailjail/daemon/sailjailclient.c`
(around lines 780–870) adds these to every Normal-mode launch:

- `--private-bin=<binary_name>`: only the app's own binary is visible in the bin dirs. A sandboxed app
  **cannot exec `/usr/bin/<anything else>`**, including `sh`.
- `--whitelist=/usr/share/<desktop-name>` (or the `DataDirectory` key): the app's install dir.
- `--mkdir` + `--whitelist` for `${HOME}/.cache/<Org>/<App>`, `${HOME}/.local/share/<Org>/<App>` and
  `${HOME}/.config/<Org>/<App>`.
- `--dbus-user.own=<Org>.<App>`.
- the profiles for each granted permission, plus `Base`.

Since 4.4.0 apps without an `[X-Sailjail]` section are sandboxed with a default profile (Compatibility
mode). `Sandboxing=Disabled` opts out (`sailjail-permissions/README.md`,
`sailjail/daemon/appinfo.c:930-975`).

### Base profile (confirmed, `sailjail-permissions/permissions/Base.permission`)

| Area | Rule | Meaning for Trident |
| --- | --- | --- |
| Network | `protocol unix` + `net none`. `Internet.permission` adds `ignore net none` and `protocol inet,inet6,netlink`. | Unix sockets are always allowed. TCP/WebSocket needs `Internet`. |
| Filesystem | `include disable-common.inc`, whitelist of fonts/icons/locale etc. XDG dirs (`Documents`, `Pictures`, …) are replaced by **empty read-only dirs** unless the matching permission is granted. | Everything the app keeps must live in the three `<Org>/<App>` dirs. |
| `/run/user/$UID` | `writable-run-user`, plus whitelists of only `${RUNUSER}/maliit-server`, `${RUNUSER}/mapplauncherd` and `${RUNUSER}/dconf`. | **Inferred:** in Firejail, whitelisting anything below a directory turns that directory into a tmpfs that holds only the whitelisted entries. So `/run/user/$UID/trident/…` is **not** visible to the UI. Put the RPC socket in `~/.cache/<Org>/<App>/` or `~/.local/share/<Org>/<App>/` instead. |
| Process | `caps.drop all`, `nonewprivs`, `seccomp`. `disable-exec.inc` is **not** included. | **Inferred:** the app can exec a binary that lives under its whitelisted `/usr/share/<app>` (such as a bundled `node`), because `private-bin` only filters the bin dirs. Not tested. |
| D-Bus (system) | talk to `com.nokia.mce`, `com.nokia.time` and `com.nokia.dsme` signals | Even a sandboxed app can make MCE CPU-keepalive calls, which is what libkeepalive uses. |
| D-Bus (session) | talk to `org.freedesktop.Notifications` (Base includes `Notifications.permission`), `com.nokia.time`, dconf, maliit | **Every sandboxed app can post notifications.** No extra permission is needed. |

`AppLaunch.permission` adds `dbus-user.talk org.freedesktop.systemd1`, so the sandboxed UI can
start, stop, enable or disable user units. Whisperfish and Amazfish use this to offer an "autostart"
switch.

### D-Bus activation of the sandboxed app (confirmed)

`sailjaild` writes a session-bus activation file
`/run/user/<uid>/dbus-1/services/<Org>.<App>.service` from the `ExecDBus=` key
(`sailjail/daemon/appservices.c`). A notification's remote action that targets `<Org>.<App>`
therefore launches the UI sandboxed even when it is not running. Fernschreiber uses this
(`ExecDBus=harbour-fernschreiber` + `Notification::remoteAction(... "de.ygriega.fernschreiber" ...)`).

### Changes in sailjail 1.2.0 (confirmed in source, not confirmed in 5.2)

Commit `b934730` (2026-04-15, "Fixes JB#56600") adds the following: "Applications that set
`Sandboxing=Disabled` … now show a single warning prompt the first time they are launched via Sailjail.
This warning explains that the application runs outside the sandbox." Whether 5.2 ships sailjail ≥1.2.0
is **unverified**. Check with `rpm -q sailjail` on the device. Either way, opting the *UI* out of the
sandbox now costs us a scary prompt.

## 2. Can an OpenRepos app ship and enable a systemd user service, and does it run outside the sandbox?

**Yes, and yes unless we route it through sailjail (confirmed).**

- **Shipping.** Install the unit into `%{_userunitdir}` (`/usr/lib/systemd/user`). Whisperfish
  (non-harbour build), Amazfish and SailfishConnect all do this. Harbour forbids it
  (`sdk-harbour-rpmvalidator/rpmvalidation.sh` `validatepaths`).
- **Enabling.** There are three patterns in the wild.
  - Whisperfish's `%post` calls `systemctl-user daemon-reload` and `%preun` calls `stop` and `disable`.
    It does **not** enable the unit.
  - Whisperfish and Amazfish UIs call `org.freedesktop.systemd1.Manager.EnableUnitFiles` over the
    session bus (`qml/components/SystemdUserService.qml`, `ui/qml/harbour-amazfish.qml:157-178`). This
    needs `AppLaunch` when the UI is sandboxed.
  - Targets used: Whisperfish/SailfishConnect `WantedBy=post-user-session.target`, Amazfish
    `WantedBy=user-session.target`.

  **Recommendation:** ship the unit disabled and let the UI enable it from a "Run in background" switch
  through `AppLaunch`. That mirrors Whisperfish, and the user stays in control.
- **Sandboxing of the service.**
  - Plain `ExecStart=/usr/bin/harbour-amazfishd` runs **unsandboxed**. Amazfish even makes the daemon
    setgid `privileged` (`%attr(2755,root,privileged)`).
  - `ExecStart=/usr/bin/invoker --type=qtquick2 /usr/bin/harbour-whisperfish -prestart` runs
    **sandboxed**. `invoker` asks sailjaild whether the binary's desktop file is sandboxed and, if so,
    prepends `/usr/bin/sailjail -p <id> --` (`mapplauncherd/src/invoker/invoker.c:1112-1140`).
  - `ExecStart=/usr/bin/sailjail -p trident.desktop -- /usr/bin/trident …` also runs sandboxed. sailjail
    then **requires the command line to match the desktop file's `Exec` or `ExecDBus` template**
    (`sailjailclient_validate_argv`, `sailjail/daemon/sailjailclient.c`). Only `-prestart`-style optional
    args are accepted, which is why Whisperfish rewrites `-prestart` to `--prestart`.
- **Jolla's position (confirmed,
  [IRC meeting 2023-01-12](https://irclogs.sailfishos.org/meetings/sailfishos-meeting/2023/sailfishos-meeting.2023-01-12-08.00.log.html)).**
  Jolla said: "Background services are already possible in apps on Sailfish, but not allowed in Harbour
  … we would need automated screening of service files using rpmvalidator to ensure services are
  sandboxed to the same level as the associated app … to allow sandbox compliant DBus communication
  between service and app." **Implication:** a sandboxed service is the future-proof shape. An
  unsandboxed Node service works today on OpenRepos but goes against where Jolla is heading.

## 3. How comparable apps stay connected and notify

| App | Store | Process model | Sandboxed? | Background | Notifications | Wakeups |
| --- | --- | --- | --- | --- | --- | --- |
| **Whisperfish** (Signal, Rust+Qt) | OpenRepos (+ reduced Harbour build) | One binary. A systemd user unit starts it with `-prestart`, no window. Closing the UI hides the window when "Background mode" is on (`quit_on_ui_close`). `Type=dbus`, `BusName=be.rubdos.harbour-whisperfish`. | Yes: `invoker` → sailjail, with its own `/etc/sailjail/permissions/harbour-whisperfish.profile` (adds `AppLaunch`, `Privileged`, `Notifications`, extra `dbus-user.own be.rubdos.harbour-whisperfish.*`). | WebSocket kept open by the process. Harbour build forces `may_exit = true` (no background). | `Nemo.Notifications` QML, category files in `/usr/share/lipstick/notificationcategories/` | No nemo-keepalive use found. Relies on the socket plus Signal WS keepalive. |
| **Amazfish** (watch sync) | OpenRepos + Chum | Separate daemon `harbour-amazfishd` (systemd user unit, `Restart=always`) plus UI over D-Bus. | No. UI has `Sandboxing=Disabled`, daemon is unsandboxed and setgid `privileged`. | Daemon always on. | From the daemon. | `BackgroundActivity::setWakeupRange` + `wait()` for calendar alerts (`daemon/src/deviceinterface.cpp:1016-1046`). |
| **SailfishConnect** (KDE Connect) | OpenRepos | One binary with `--daemon` mode, `Type=dbus` unit (`WantedBy=post-user-session.target`). Unit file shipped in `/usr/share/<name>/`. | No (`Sandboxing=Disabled`). | Daemon always on. | `Notification` C++ with remote actions to its UI D-Bus path. | `BackgroundActivity` `ThirtySeconds` heartbeat while devices are connected, calling `wait()` right away "hope that is sufficient to keep connections alive" (`app/src/appdaemon.cpp`). |
| **Fernschreiber** (Telegram/TDLib) | Harbour | One process. Notifications only while it runs. | Yes (Normal, `ExecDBus`). | None. | Nemo `Notification` C++ with `remoteAction` → own D-Bus name (`src/notificationmanager.cpp:337`). | none |

### Notification server details (confirmed, `lipstick/src/notifications/notificationmanager.cpp`)

- Any session-bus client may call `org.freedesktop.Notifications.Notify`. Remote actions are hints
  `x-nemo-remote-action-<name>` = "service path iface method args". `x-nemo-*` category files live in
  `/usr/share/lipstick/notificationcategories/`.
- lipstick identifies the sender by PID. If the sender is the sandbox's `xdg-dbus-proxy`, it asks the
  proxy (`org.sailfishos.sailjailed.Identify`) for the real PID. It then takes the
  **process cmdline basename** and looks up `/usr/share/applications/<basename>.desktop` for the app
  name and icon.
  - **Consequence for a Node backend:** a process whose argv[0] is `.../node` gets no desktop match and
    falls back to the name `node`. Pass `app_name`/`app_icon` explicitly, or start Node with
    `argv[0]=trident` (systemd `ExecStart=@/usr/share/trident/node trident …`). This is inferred.
- Only processes in the `privileged` group may post non-user-removable (persistent) notifications. We
  don't need those.

## 4. Timers, keepalive and power management

**Confirmed from source:**

- `nemo-keepalive` (`libkeepalive`, QML `Nemo.KeepAlive 1.2`, allowed in Harbour) offers three things:
  - `DisplayBlanking`: keeps the screen on.
  - `BackgroundActivity`: IPHB (DSME heartbeat) wakeups "even if the system has entered late suspend",
    with aligned slots `ThirtySeconds`, `TwoAndHalfMinutes`, `FiveMinutes`, … `TwentyFourHours`, or a
    free `Range`. In state `Running` it holds an MCE CPU keepalive (`req_cpu_keepalive_start/stop`,
    renewed every `req_cpu_keepalive_period`, default 60 s) until you call `wait()` or `stop()`.
  - The README warns: "The application … must set it back to false after finishing to allow normal
    suspend policy to take effect."
- MCE `cpu-keepalive.c` logs warnings when one session lasts more than 3 min or keepalive stays active
  more than 5 min. That is the intended budget, but MCE does not enforce it. Suspend policies are
  `enabled` (late suspend, default), `early` (no late suspend), `disabled` and `disable_on_charger`
  (`mce/modules/display.h:539-565`).
- User-side escape hatch ([official cheat sheet](https://docs.sailfishos.org/Reference/Sailfish_OS_Cheat_Sheet/)):
  `zypper in mce-tools; mcetool -searly` disables late suspend, and `mcetool -senabled` restores it.
- `com.nokia.mce` system-bus calls are allowed by `Base`. A process that cannot link libkeepalive, such
  as Node, can still make MCE CPU-keepalive calls over D-Bus. IPHB wakeups, however, need `libiphb`'s
  socket protocol, so in practice they need a small native helper or the Qt process.

**Inferred / community reports (must measure on device):**

- In late suspend, Node's timers (WebSocket ping, reconnect backoff) do not run. Incoming packets wake
  the SoC only if the WLAN/modem driver is set up as a wake source, which depends on the device.
  - The Go-era Whisperfish README said "every time your device goes into deep sleep, the Websocket
    connection is broken" and recommended `mcetool --set-suspend-policy=early`.
  - Shmoose (XMPP) says the same since SFOS 3.3: "Without this, the longterm TCP connection will drop
    after a short amount of time", with "only slightly more" battery drain.
  - These are old reports. Behaviour on the Jolla Phone (2026) is unknown.
- A periodic `BackgroundActivity` wakeup (e.g. every 2.5–5 min) can be used for two things: sending a
  mediator ping, and noticing that the socket is dead and reconnecting. That bounds message latency even
  if packet wakeups don't work. It is also the natural hook for PLAN §5.6's "periodic-connect mode".

## 5. Options this opens and closes for the process model (#12)

| Option | Works on OpenRepos? | Sandbox | Notifications while UI closed | Keepalive | Notes |
| --- | --- | --- | --- | --- | --- |
| **A. Sandboxed Qt host process as systemd user service (Whisperfish model).** `trident` (Qt) is started by a user unit through `invoker`/`sailjail`, keeps running headless, spawns bundled Node from `/usr/share/trident/` as a child **inside the same sandbox**, and talks to it over a Unix socket in `~/.cache/<Org>/<App>/`. Qt owns Nemo notifications and `BackgroundActivity`. UI view is created and destroyed on demand. | Yes | Yes (matches Jolla's stated direction) | Yes (Qt, Nemo.Notifications) | Yes (libkeepalive in Qt) | Most proven pattern. Risk: executing `node` from `/usr/share/trident` inside the sandbox and V8 under `seccomp` are untested. A Qt process stays resident (≈ tens of MB). |
| **B. Unsandboxed Node service + sandboxed UI (current PLAN §1).** `trident-backend.service` runs Node directly. | Yes | Backend no, UI yes | Backend must speak D-Bus itself (new npm dep, or a native helper). Set app name/icon explicitly. | Node can only make MCE D-Bus calls. IPHB needs a native helper. | Socket and DB must sit in the UI's `<Org>/<App>` dir. Goes against Jolla's stated direction. Never Harbour-able. |
| **C. B, but the backend is wrapped in `sailjail -p`.** Needs a second (NoDisplay) desktop file whose `Exec` matches the unit's command line, with the same Org/App so data dirs are shared. | Probably | Yes | as B | as B | Untested. Fragile because of `Exec` template matching and `private-bin`. |
| **D. `Sandboxing=Disabled` for everything (Amazfish/SailfishConnect).** | Yes | No | any | any | Simplest, but sailjail ≥1.2.0 shows an "outside the sandbox" warning, and it is a bad look for a messenger. |
| **E. Harbour** | – | – | – | – | Closed: no user units, no `AppLaunch`, no background. |

**What this closes:**

- Putting the socket in `$XDG_RUNTIME_DIR`, if the UI is sandboxed.
- Any plan that needs Harbour.
- Relying on the UI process alone for notifications once it is closed (it must stay alive or a service
  must post them).

**What this opens:**

- Option A, a single sandboxed host with Node as a child process. It removes the "which process owns
  the DB" question in PLAN §5.7: everything lives in `~/.local/share/<Org>/<App>`.

## 6. Still to verify on device (needs a human)

1. Does `sailjail` ≥1.2.0 ship in 5.2 (`rpm -q sailjail`)? Does `Sandboxing=Disabled` prompt?
2. Can a sandboxed process exec `/usr/share/trident/node`, and does V8 run under the sailjail seccomp
   filter? (Run `sailjail -p trident.desktop -- /usr/bin/trident` with a test that spawns node.)
3. Is `/run/user/$UID/<x>` hidden inside the sandbox, as the Firejail whitelist rules suggest?
4. Do WLAN and mobile-data packets wake the Jolla Phone from late suspend? Does a mediator WebSocket
   survive 30+ min of screen-off with policy `enabled` vs `early`? Measure the battery cost of each and
   of a `BackgroundActivity` heartbeat every 2.5 and 5 min.
5. Is a user unit started via `invoker … -prestart` with `WantedBy=post-user-session.target` still the
   accepted way on 5.2? Does lipstick list such a headless instance as running?
