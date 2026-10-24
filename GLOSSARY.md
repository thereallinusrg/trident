# Trident

Trident is a Sailfish OS app that acts as a linked secondary device of a Threema account whose
primary device is a separate phone.

## Devices

**Primary device**:
The Android or iOS phone running the official app that owns the Threema identity.
_Avoid_: main phone, master device

**Linked device**:
A secondary device joined to an identity through multi-device; Trident is only ever one of these.
_Avoid_: companion, desktop client, secondary client

**Linking**:
Joining Trident to an identity by having the primary device scan a QR code Trident shows.
_Avoid_: pairing, registration

**Mediator**:
The Threema server that relays and reflects messages between all devices of one identity.
_Avoid_: relay, D2M server

## Trident's parts

**Upstream**:
The threema-desktop source that Trident vendors unchanged and reuses as its backend.
_Avoid_: Threema Desktop (as a name for our code), fork

**Backend**:
Upstream's messaging core, running in Node on the phone, that talks to Threema's servers and owns the database.
_Avoid_: worker, server, daemon

**Bridge**:
The part of the backend process that replaces upstream's desktop UI layer and exposes Trident's RPC API.
_Avoid_: adapter, API server

**App**:
The Silica UI process the user sees; it only talks to the backend through the bridge.
_Avoid_: frontend, client, GUI

**MVP**:
Linking, unlock, conversation list, reading and sending text in 1:1 and group chats, and notifications while the app is closed.
