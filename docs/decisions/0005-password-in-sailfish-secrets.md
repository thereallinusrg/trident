# 0005 — The key storage password in Sailfish Secrets, behind the device lock

## Context

Upstream's key storage needs a password at every start; Desktop asks for it in its frontend, which Trident replaces
(0001). Typing it after every boot, and for every backend restart, is not workable on a phone.

## Decision

Unlock (#13): the app keeps the password in Sailfish Secrets behind the device lock ("Remember password", on by
default) and calls `unlock` itself. After a boot, Sailfish asks for the device lock code once. The app reads with
`SystemInteraction` (one prompt per boot) and saves or deletes with `PreventInteraction`.

## Evidence

Jolla Phone, 5.2.0.22: with the sailjail permission `Secrets`, the app stores and reads a standalone DeviceLock secret
(`OwnerOnlyMode`); `libsailfishsecrets-devel` installs into the 5.2.0.15 SDK target. **But** unlocking the phone does
not unlock Secrets: after each boot a read fails with "Collection is locked and requires device lock authentication"
until the device lock code is entered once in the system's prompt (`SystemInteraction`), which sends the app to the
background meanwhile. A missing secret is `InvalidSecretError`; a standalone secret can't be overwritten (delete
first).

**Key storage cost (#136, Jolla, 2026-12-11):** the key storage linked on the phone uses Argon2id with 512 MiB and
3 iterations (upstream aims at ~2 s and never goes below 128 MiB). It takes 1.7 s on the phone, but a backend restart
with the screen off took 13–64 s to `ready`: the phone suspended in the middle (2–20 suspends counted in
`/sys/power/suspend_stats/success`), in the hash as well as in loading the worker. The app now holds MCE's CPU
keepalive (`Nemo.KeepAlive`, allowed by sailjail's `Base` permission) from each backend start until `ready`, at most
60 s and not while the Secrets prompt or the password field waits for the user: 5.5–11.5 s, screen off.

## Consequences

- The unlock flow lives in the window, not in a page (0006).
- After boot with start at login, the prompt comes without a window; a notification says what it is for (0004).
- The app tries the saved password once per connection to the backend, so a backend that restarted (#63) unlocks
  again; before, it stayed locked until the user typed the password.
