# How long does the mediator keep messages for offline linked devices?

Ticket: #11. Researched 2026-10-24.

Sources read:
- threema-desktop at the commit we pin, `93a6615c` (`v2.0-beta66`, same as `UPSTREAM`), including the
  protocol spec it vendors at `packages/libthreema-wasm/libs/libthreema/threema-protocols/src/`
  (`version.txt` = 23).
- threema-android at `d44a2b53` (2026-09-23).
- The Threema Cryptography Whitepaper of 2026-06-26, §"Multi-Device Protocol".
- The threema.com FAQ pages linked below.

The mediator server is closed source. Anything about how it behaves inside is limited to what the spec and the
FAQ say.

Labels: **Confirmed** means a primary source says it. **Inferred** means it follows from those sources but no
source says it outright.

## Short answer

- **Time limit:** no source gives a time limit for the reflection queue (the mediator's queue of messages
  waiting for one device). The only stated limit is a **length limit**. When a queue reaches it, the server
  drops the device with close code `4114`, and the user has to link it again. The limit's value isn't
  published.
- **Device slots:** we register with the `PERSISTENT` policy, which means "kept as long as possible". The spec
  doesn't say how long that is.
- **Messages nobody has fetched:** if no device in the group is online, incoming messages stay on the
  **chat server**, which keeps them for **at most 14 days**.
- **Advice:** Threema tells users to open every linked device **at least once a week** while online.
- **Push:** linked devices that aren't Apple or Google devices have **no push wake-up**. The push token types
  are only APNs, FCM and HMS, and threema-desktop never registers a token.
- **Battery mode:** a periodic-connect mode is allowed by the protocol and is safe if we connect often enough
  (daily, or a few times a day). That keeps the queue from hitting the length limit.

## Findings

### 1. Where messages wait while Trident is offline

- **Confirmed:** only one device at a time, the *leader*, fetches messages from the chat server. The leader
  reflects each one into the reflection queue of every other device. For offline devices the mediator
  "buffers [them] into the devices reflection queue". (Whitepaper, "Sending and Receiving Messages";
  `md-d2m.proto` `RolePromotedToLeader`; `csp.struct.yml` step "(MD) If the device is currently not declared
  _leader_ … abort".)
- **Confirmed:** messages the user sends from another device are reflected to our queue the same way.
- **Confirmed:** messages flagged as ephemeral (flag `0x0001`) are forwarded **only to devices that are
  connected at that moment**, and are never queued for us (`md-d2m.struct.yml`, `reflect.flags`). Typing
  indicators and similar events are examples of this kind of message.
- **Inferred:** if the phone is also offline, no device is leader. Incoming messages then wait on the chat
  server. The chat server keeps a message "until they are successfully delivered or until 14 days have
  elapsed (whichever happens first)" ([FAQ message-storage](https://threema.com/en/faq/message-storage)). The
  whitepaper also calls 14 days the "maximum message lifetime".

  So a group whose devices are **all** offline for more than 14 days loses messages. If the phone stays
  online, Trident does not depend on that 14-day limit. It depends only on the reflection queue.

### 2. Reflection queue retention

- **Confirmed:** there is a server-side queue **length** limit. Close code `4114` means "Dropped by server
  because the reflection queue length limit was reached" (`md-d2m.struct.yml`, Close Codes).
- **Confirmed:** codes `41xx` "do not allow for automatic reconnect and require user interaction".
  threema-desktop handles `4114` with `disconnectAndDisableAutoConnect` followed by a
  `TODO(DESK-487)` throw (`apps/desktop/src/common/dom/network/protocol/connection.ts` ~L963).

  **Inferred:** in practice the device is unusable until the user links it again.
- **Not found:** the numeric length limit, and any time-based expiry of queued reflected messages. Neither the
  spec, the whitepaper nor the FAQ states one.
- **Confirmed:** on connect, `ServerInfo.reflection_queue_length` gives the backlog size. `ReflectionQueueDry`
  marks the point where the backlog has been sent. threema-desktop uses that number for its loading progress
  bar (`common/dom/backend/loading-screen-progress.ts`).

### 3. Device slot lifetime

- **Confirmed:** `DeviceSlotExpirationPolicy` has two values:
  - `VOLATILE`: the slot is removed a few minutes after the device disconnects.
  - `PERSISTENT`: the slot "should be kept as long as possible".

  threema-desktop always sends `PERSISTENT` (`connection.ts` L185, L357). No duration is specified.
- **Confirmed:** slots are limited (`ServerInfo.max_device_slots`). A connecting device can choose
  `DROP_LEAST_RECENT` when all slots are taken (`ClientHello.DeviceSlotsExhaustedPolicy`).

  **Inferred risk:** if another device links or connects with that policy while all slots are full, a
  long-offline Trident is the least recently used device and loses its slot. The FAQ says the beta allows one
  mobile device plus at most two computers ([FAQ md-limit](https://threema.com/en/faq/md-limit)).
- **Confirmed:** if the slot was dropped while we were offline, reconnecting fails with `4115`
  (expected-slot-state mismatch). If we were dropped while connected, the code is `4113`. Upstream shows a
  "client-was-dropped" dialog for both and turns off auto-connect (`connection.ts` ~L905–960).
- **Confirmed (client side only):** the Android app has no timer that unlinks inactive devices. It drops
  devices only on user action (`LinkedDevicesViewModel` → `DropDevicesStepsTask`) and switches multi-device
  off when the phone is alone (`DeactivateMultiDeviceIfAloneTask`). It shows `lastDisconnectAt` in the
  linked-devices list.
- **Not found:** any rule that removes a device on the server after a period of inactivity. Threema's only
  stated rule about inactivity covers **IDs** (an ID is grayed out after three months), not devices.

### 4. Official guidance

- **Confirmed:** Threema recommends to "open the app on each device at least once a week while connected to
  the Internet" so that "new messages are downloaded to both devices"
  ([FAQ md-limit](https://threema.com/en/faq/md-limit)).

  **Inferred:** this is Threema's practical safe margin. It fits with the 14-day chat-server lifetime and an
  unpublished queue length limit.

### 5. Push wake-ups and periodic connections

- **Confirmed:** the push token types are `0x00` none, APNs (`0x01`/`0x02`/`0x05`/`0x06`), FCM (`0x11`) and
  HMS (`0x13`) (`csp.struct.yml` `set-push-notification-token`). Tokens are stored per CSP device ID
  (`delete-push-notification-token`). A linked device *may* register its own token.
- **Confirmed:** threema-desktop never registers a push token (no use of `SET_PUSH`, `pushToken` or similar in
  `apps/desktop/src`).
- **Inferred:** Sailfish has no FCM, APNs or HMS, so Trident has **no server push**. A push relay can't be
  self-hosted either: the whitepaper notes that the push relay "cannot practically be run by an end user"
  because of the FCM/APNs keys.
- **Confirmed:** nothing in the protocol stops a client from connecting, draining its queue and
  disconnecting. Connecting again is an ordinary login (`DeviceSlotState.EXISTING`). Disconnect codes
  `1000`/`40xx` allow automatic reconnect.

  One limit applies: `queue-send-complete` says "A client should not disconnect prior to having received this
  payload". That rule covers the CSP queue when we are leader.
- **Confirmed:** while connected, upstream uses CSP echo every 10 s, a server idle timeout of 30 s and a client
  idle timeout of 10 s (`connection.ts` L174–178, marked `TODO(DESK-775)`). The spec allows an idle timeout of
  30–600 s (default 5 min, `set-connection-idle-timeout`).

  **Inferred:** in always-connected mode, the 10 s echo is the obvious first thing to tune for battery.

## What this means for Trident

1. **Process model:** the backend doesn't have to stay up all the time. A periodic-connect mode works with the
   protocol:
   1. Start (or wake) the backend.
   2. Connect.
   3. Wait for `ReflectionQueueDry`. If we were promoted to leader, also wait for `queue-send-complete`.
   4. Let ack and outbox tasks settle.
   5. Disconnect cleanly with `1000`.

   Do not register with `VOLATILE`. Keep `PERSISTENT`.
2. **Battery mode interval:** no push means notifications arrive only as fast as we poll.
   - Hours apart is safe for retention.
   - The hard ceiling is set by the unknown `4114` queue length limit and by `DROP_LEAST_RECENT` slot
     eviction, not by a known time limit.
   - Aim for at least daily. Warn the user when the last successful sync (`lastMediatorConnection`) is older
     than about 5 days, inside Threema's weekly guidance.
3. **Recovery UX:** handle `4113`, `4114` and `4115` by showing a "relink this device" screen. Never
   reconnect in a loop. Upstream only leaves a `TODO` here.
4. **Measure, don't assume:** use a test device group to probe the queue length limit, and whether a
   `PERSISTENT` slot survives about 2–4 weeks offline. That needs a real primary phone, so a human has to do
   it.
5. **Always-on mode:** if we keep it, raise the CSP echo interval and idle timeout toward the 600 s maximum.
   Upstream's 10 s echo is tuned for desktops, not phones.
