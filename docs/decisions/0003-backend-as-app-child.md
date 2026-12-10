# 0003 — The app starts the backend as its child, inside the app's sandbox

## Context

Sailfish apps run in Sailjail (firejail). The backend owns the database, the socket and the profile, and must run
sandboxed like the app. A systemd user service was the first plan.

## Decision

Task 11: the app (`BackendProcess`) starts the backend from `/usr/share/harbour-trident/node` as a child process in its
own sandbox. The backend's profile, database and socket live in `~/.local/share/ch.linusrg/trident/`. No systemd unit
runs the backend. Stdin stays a pipe from the app: when the app ends, however it ends, the backend sees it close and
exits. Messages arrive while the app runs; running on with the window closed is 0004.

## Evidence

- **Sailjail on 5.2 (#16, Jolla Phone):** sailjail 1.2.0, firejail 0.9.78. A desktop entry without the sandbox shows a
  "broad access" warning on launch. Inside the sandbox (`Seccomp:2`, `NoNewPrivs:1`) V8, workers and wasm run; a node
  binary in `/usr/share/<app>` can be spawned; `/bin/sh` cannot (`--private-bin`); `/run/user/$UID/*` is hidden, so the
  socket goes in `~/.local/share/<Org>/<App>`, where it works.
- **No sandboxed service (task 11, corrects #16):** `sailjail -p <app>.desktop` only launches the `.desktop` file's exact
  `Exec` line ("Command line does not match template"), with no extra arguments and an absolute path; the #16 units
  passed only because their command was the `Exec` line. So a unit cannot run the backend in the app's sandbox. #16's
  sandboxed oneshot units also never exited (stuck `activating`; cause unknown). The user journal is volatile; use
  `StandardOutput=file:` when debugging units, and `sailjail -v -o stdout` to see sailjail's errors (otherwise syslog).
  `systemctl-user` exists on 5.2.
- The app spawning Node works: the backend runs with `Seccomp:2`, `NoNewPrivs:1` as the app's child, and linking and
  chatting work (alpha builds since task 11).

## Consequences

- The app restarts the backend when it exits (#63) and must unlock it again each time (0005).
- Battery and background operation follow from the app's lifetime: 0004, PLAN §5 risk 6.
