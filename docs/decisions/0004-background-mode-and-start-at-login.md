# 0004 — Background mode and start at login, sandboxed, by D-Bus activation

## Context

With 0003, messages arrive only while the app runs. Users expect notifications with the app closed and after a
reboot. A sandboxed service is impossible (0003).

## Decision

- **Background mode (#30, 2026-12-09):** Whisperfish's model, all sandboxed. An opt-in setting keeps the app, and so
  the backend, running when its window is closed; a second launch calls `show()` on the running one.
- **Start at login (task 44, 2026-12-10):** Threesea's model (its ADRs 0004 and 0010) instead of `invoker -prestart`.
  The launcher starts Trident by D-Bus activation: `X-Maemo-Service/Object-Path/Method` (`show`, called with a string
  list) in the `.desktop`, and `ExecDBus=harbour-trident` in `[X-Sailjail]`, so sailjail activates the app in its
  usual sandbox. A oneshot systemd user unit wanted by `post-user-session.target` only calls `background()` with gdbus
  when the opt-in setting "Start when the phone starts" is on (`RemainAfterExit=yes`, `Requires=`/`After=`
  `lipstick.service`, so lipstick's restart starts the app again). The window is shown by the call that started the
  app; a shell start shows it after 2 s; `background()` shows none. Started in the background with nothing to do, the
  app quits. The Secrets prompt after boot is announced by a notification.

## Evidence

- **Activation (alpha.15, Jolla):** the service file sailjail writes (`invoker --type=silica-qt5 --id=harbour-trident`)
  works. The launcher calls the `.desktop`'s method with one `as` argument (libcontentaction's dbus.cpp always appends
  the URI list, empty for an icon tap), so a `show()` without arguments never matched and the icon started nothing,
  while `gdbus call … show` and a shell start worked. Fixed in alpha.16 with `show(as)`, confirmed on the Jolla.
- **Passed on the Jolla (alpha.16, 2026-12-10):** with the setting on, the unit started Trident without a window ~60 s
  after boot, the notice and the lock-code prompt came, and a message notified; the launcher, a notification tap and
  a second launch show the window. With it off, two boots logged the unit's check as `false`, saw no D-Bus call to
  `ch.linusrg.trident` (dbus-monitor from boot) and nothing ran. One earlier boot with it off still started Trident
  (activated at ~100 s, together with other apps; Trident had been running in the background before that reboot);
  not reproduced. The unit runs twice per boot, ~50 s apart (lipstick restarts once). A user unit can call `gdbus`
  and `dconf read`; `post-user-session.target` and `lipstick.service` exist.
- **Confirmed again (2026-12-23, the user):** start at login works, including the Secrets prompt after boot. Which
  Secrets error codes a locked collection and a dismissed prompt return wasn't logged; the app's handling of both works.

## Consequences

- Background mode costs about 0.6 %/h, ~14 % a day (#132, measured 2026-12-11/12; accepted by the user 2026-12-23):
  no periodic-connect mode for now.
- An update leaves a running old version behind unless the package restarts it (#128).
