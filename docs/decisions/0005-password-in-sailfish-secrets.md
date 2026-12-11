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

## Consequences

- The unlock flow lives in the window, not in a page (0006).
- After boot with start at login, the prompt comes without a window; a notification says what it is for (0004).
- The app tries the saved password once per connection to the backend, so a backend that restarted (#63) unlocks
  again; before, it stayed locked until the user typed the password.
