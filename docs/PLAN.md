# Trident — Project Plan

Trident is a native Sailfish OS (Silica/QML) frontend for **Threema multi-device**. It runs as a
**linked secondary device only**. The primary device is always a separate Android or iOS phone
running Threema. Trident is never a standalone Threema client and never creates identities.

Distribution target: **own CI on GitHub → GitHub Releases in the public repo.** Threema AG approved an
unadvertised test build that is shown to them first (#4). No OpenRepos upload until Threema has reviewed it.
Not targeting Harbour or Chum for now.

Device target: **Jolla Phone (2026), Sailfish OS 5.2.x, aarch64**. Qt is 5.6 on Sailfish.

---

## 1. Core decision: reuse upstream's TypeScript backend, replace only the UI

Upstream: `https://github.com/threema-ch/threema-desktop` (AGPL-3.0, branch `stable`).
Baseline at time of planning: tag `v2.0-beta66`, commit `93a6615c5567f0cf8371619dc1a5e888eed1d0b6` (2026-09-14).

Why not a pure Rust client on libthreema:

- Desktop only uses libthreema for device linking (rendezvous), remote secret, identity creation and
  Work properties.
- The production messaging protocol is roughly 25k lines of TypeScript in
  `apps/desktop/src/common/network/protocol/`. This covers CSP/D2M, reflection, group and contact
  sync, polls, edits, reactions and more.
- libthreema's incoming-message task still has TODOs for forward-security envelopes and group handling.

**Therefore Trident runs upstream's backend worker unmodified under plain Node.js on the phone and
puts a Silica UI in front of it.**

### Runtime architecture (on device)

```
┌────────────────────────┐   JSON-RPC over Unix socket   ┌──────────────────────────────────┐
│ trident (C++/QML)      │ ◄───────────────────────────► │ trident-backend (Node.js)        │
│ Silica UI, QLocalSocket│                               │  bridge/  ← replaces app.ts      │
│ QAbstractListModels    │                               │  host/    ← fakes Electron worker│
└────────────────────────┘                               │  upstream backend-worker (as-is) │
                                                         │  libthreema.wasm, native addons  │
                                                         └──────────────────────────────────┘
                                started by the app as a child process, inside the app's Sailjail sandbox
```

- **host/**: provides the environment the backend expects. Upstream runs it as an Electron renderer
  Web Worker with `nodeIntegrationInWorker: true`, so it uses `self`, `postMessage`, DOM `WebSocket`,
  `node:fs`, and Electron settings loading. The host emulates this with `worker_threads`, Node 22's
  global `WebSocket` and stubs for Electron-only pieces. Entry point to reuse:
  `apps/desktop/src/worker/backend/electron/index.ts` → `~/worker/backend/backend-worker` `main()`.
- **bridge/**: does the job of `apps/desktop/src/app/app.ts`:
  - spawns the worker and constructs `BackendController` (`~/common/dom/backend/controller`)
  - runs the unlock/password flow, key-storage migration and the linking wizard state machine
  - subscribes to viewmodels (`~/common/viewmodel/*`) through upstream's modified Comlink
    (`~/common/utils/endpoint.ts`)
  - exposes a **small, versioned JSON-RPC API** to the UI.
- **trident (app/)**: C++/QML Silica app. A thin RPC client turns events into Qt models. It also
  owns notifications (Nemo notifications) and media preprocessing that upstream does with DOM APIs.
- **Linking**: Trident displays the QR code and the separate primary phone scans it. This is the same
  flow as desktop, so no special handling is needed.

---

## 2. Repository layout

```
trident/
├── CLAUDE.md                          # working rules for Claude Code (see separate file)
├── README.md                          # user-facing: what it is, install from OpenRepos, AGPL notice
├── LICENSE                            # AGPL-3.0 (required: we bundle AGPL upstream code)
├── UPSTREAM                           # pinned upstream tag + commit hash
├── upstream/threema-desktop/          # git subtree, NEVER edited directly
├── backend/                           # copied into upstream/apps/trident-backend at assembly time
│   ├── package.json                   # name: trident-backend; deps "workspace:*" / "catalog:"
│   ├── vite.config.ts                 # target node22; aliases ~/common, ~/worker → ../desktop/src/*
│   ├── tsconfig.json                  # same path aliases for typechecking
│   ├── src/host/                      # Electron-worker environment shim
│   ├── src/bridge/                    # app.ts replacement + JSON-RPC server
│   └── rpc-schema/                    # versioned API definition; source of truth for both sides
├── app/                               # Silica frontend
│   ├── harbour-trident.pro
│   ├── harbour-trident.desktop        # includes [X-Sailjail]; here because sailfishapp installs it
│   ├── icons/                         # harbour-trident.svg + rendered PNGs (sailfishapp installs them)
│   ├── src/main.cpp
│   ├── src/rpcclient.{h,cpp}
│   ├── src/backendprocess.{h,cpp}     # starts and restarts the backend
│   ├── qml/harbour-trident.qml
│   └── qml/{pages,cover,components}/
├── packaging/
│   └── rpm/harbour-trident.spec
├── docker/Dockerfile.sfos             # Sailfish platform SDK + aarch64 target + Node headers
├── patches/                           # numbered patches against upstream; goal is ZERO
├── pnpm-lock.yaml                     # lockfile for upstream workspace + trident-backend
├── scripts/
│   ├── assemble.sh                    # build/ = upstream copy + patches + backend/ → apps/trident-backend
│   ├── bump-upstream.sh               # subtree pull to a new tag, update UPSTREAM, regen lockfile
│   ├── build-backend.sh               # produce JS bundle + libthreema .wasm (arch-independent)
│   └── build-rpm.sh                   # SDK build of app/ + packaging of all artifacts
└── .github/workflows/
    ├── ci.yml
    ├── release.yml
    └── upstream-bump.yml
```

### Upstream vendoring

```sh
git subtree add  --prefix upstream/threema-desktop https://github.com/threema-ch/threema-desktop.git v2.0-beta66 --squash
git subtree pull --prefix upstream/threema-desktop https://github.com/threema-ch/threema-desktop.git <new-tag> --squash
```

- Upstream is a pnpm + Turborepo monorepo. Its `pnpm-workspace.yaml` globs `apps/*`, so copying
  `backend/` to `apps/trident-backend/` in the assembled tree registers it automatically.
- Use upstream's `catalog:` versions; do not introduce new versions of shared deps.
- Upstream's pnpm config has `minimumReleaseAge: 10080` (strict). Any new dependency must be ≥7 days
  old or install fails.
- Our `pnpm-lock.yaml` replaces upstream's in the assembled tree. Regenerate on every bump with
  `pnpm install --lockfile-only` and review the diff.
- The backend core is **not** a package. It is only reachable via the `~/common/*`, `~/worker/*`
  tsconfig aliases into `apps/desktop/src/`. Mirror those aliases in our tsconfig and vite config.
- Record every upstream change Trident had to follow (API drift, Node, native deps) in
  `docs/upstream-changes.md`, one entry per bump.

---

## 3. Build & CI

### Toolchain pins (from upstream; re-read on every bump)

- Node `22.17.0` (`upstream/.nvmrc`), pnpm via corepack, `engineStrict: true`.
- Rust `1.94` + `wasm32-unknown-unknown`, `wasm-bindgen` (version must match libthreema's `Cargo.lock`), `wasm-opt` (binaryen).
- binaryen `124` (only in upstream `.devcontainer/start.sh`), protoc `35.1` (`packages/protocol/package.json` `pins.protoc`;
  libthreema's build needs it).
- `flake.nix` reads all of these from the subtree; see `docs/dev-setup.md`.
  - libthreema location: `packages/libthreema-wasm/libs/libthreema`
  - build command: `pnpm run build:packages:libthreema-wasm`
- Native Node addons (upstream `allowBuilds`): Threema forks of `better-sqlcipher` and `argon2`, fetched as
  codeload tarballs. Upstream rebuilds them for Electron's ABI. **We must build them for plain Node 22 ABI.**

### Workflows

`ci.yml` (on push/PR):
1. `scripts/assemble.sh`
2. `pnpm install --frozen-lockfile`
3. Typecheck `trident-backend` against upstream (this is our drift detector).
4. Unit tests for host/ and bridge/.
5. Build `app/` for x86_64 or lint QML (qmllint if available in the SDK image).

`release.yml` (on tag `v*`):
- **job backend-bundle** (ubuntu-24.04, x86):
  1. Set up pnpm, Rust 1.94, wasm tools.
  2. Run `assemble.sh` and `build-backend.sh`.
  3. Upload the artifact: one JS bundle + `.wasm`. It is architecture-independent.
- **job native-addons**: build `better-sqlcipher` + `argon2` **inside the Sailfish SDK aarch64 target**
  (sb2). They must link against Sailfish's glibc/libstdc++. Do not use a generic arm64 runner.
- **job rpm** (Sailfish SDK container from `docker/Dockerfile.sfos`):
  1. Build `app/`.
  2. Bundle the JS bundle, `.wasm`, `.node` addons and the pinned Node runtime.
  3. Produce the aarch64 RPM.
- **publish**: GitHub Release with the RPM + full source tarball (includes subtree; satisfies AGPL).
  No OpenRepos upload until Threema has reviewed the test build (#4).

`upstream-bump.yml` (scheduled, e.g. daily):
1. Detect a new `v2.0-beta*` tag upstream.
2. Run `bump-upstream.sh` on a branch: subtree pull, update `UPSTREAM`, regen lockfile.
3. Run the CI typecheck.
4. Open a PR. A failing typecheck = bridge needs updating.

### Packaging

- Install layout:
  - `/usr/bin/harbour-trident`: the Qt app.
  - `/usr/share/harbour-trident/`: QML, the backend bundle, `.wasm`, `.node` addons and a bundled Node runtime.
  - No systemd unit: the app starts the backend (see risk 7).
- **Node runtime: bundle a pinned Node matching upstream `.nvmrc`.** Do not depend on the OpenRepos
  nodejs package. The official linux-arm64 tarball runs on Sailfish 5.2 (#7).
- `.desktop` declares `[X-Sailjail]` permissions: Internet, Pictures, Videos, Music, MediaIndexing, Downloads,
  Documents, Secrets, Audio, each with a comment saying what uses it (#65). Camera comes with QR scanning (#39).
- Use our own app ID, name, icon and data dir. No Threema name or logo (trademark).
- **Names (decided):** package, binary, `.desktop`, icon and `/usr/share` dir are `harbour-trident` (Sailfish
  convention against clashes; Jolla's store requires it). `[X-Sailjail]`: `OrganizationName=ch.linusrg` (reverse
  domain name, per the sailjail-permissions README; the maintainer's domain), `ApplicationName=trident`. Data dir
  and backend profile: `~/.local/share/ch.linusrg/trident/`. The visible name is "Trident".
  The data dir must not collide with anything upstream uses.
- `ClientInfo`: the test build keeps upstream's identity (`Threema Desktop/<v>`, platform code `Q`), as agreed
  for now (#4). **Open question for Threema:** whether that may stay or what Trident should send instead.

---

## 4. Bootstrap tasks for Claude Code (in order)

Each task ends with a verifiable acceptance check. Stop and report to the human at each ⏸.

1. **Repo skeleton.** Create the layout above with placeholder files, `LICENSE` (AGPL-3.0), `README.md`,
   `UPSTREAM`, `.gitignore` (ignore `build/`, `node_modules/`, `RPMS/`).
   *Accept:* tree matches §2.
2. **Vendor upstream.** `git subtree add` at `v2.0-beta66` with `--squash`. Write tag + commit to `UPSTREAM`.
   *Accept:* `upstream/threema-desktop/package.json` exists; `git log` shows one squash commit.
3. **assemble.sh.** Copy upstream to `build/`, apply `patches/*.patch` in order (none yet), copy
   `backend/` → `build/apps/trident-backend/`, copy our `pnpm-lock.yaml` if it exists.
   *Accept:* `cd build && pnpm install` succeeds; `pnpm ls --filter trident-backend` resolves.
4. **trident-backend scaffold.**
   - `package.json`, `tsconfig.json` with `~/common`, `~/worker`, `~/app` path aliases into `../desktop/src`, and a vite config with a node22 target.
   - A `src/index.ts` that only imports `~/common/config` and logs `STATIC_CONFIG`.
   - *Accept:* typecheck + build succeed; running the bundle with Node 22.17 prints config.
5. ⏸ **Host shim spike (highest-risk item).**
   - Run upstream `backend-worker` `main()` in a `worker_threads` worker under plain Node on x86 Linux.
   - Provide `self`/`postMessage`/`addEventListener`, global `WebSocket`, file paths, settings and logging.
   - Document every shim in `backend/src/host/README.md`.
   - *Accept:* the backend initialises a fresh profile directory and its database without crashing. Report all Electron/DOM APIs hit.
6. ⏸ **Bridge spike: linking.** Port the minimum of `app.ts` needed to:
   - create the `BackendController`
   - run the linking flow and print the QR payload to the terminal
   - after a human links from a real primary phone, log incoming messages.

   *Accept:* human confirms a message sent from the phone appears in the log.
7. **RPC schema v0.**
   - Define in `backend/rpc-schema/`: `getState`, `linking.start` / `linking.events`, `unlock`,
     `conversations.list` / `conversations.events`, `messages.page` / `messages.events`, `messages.sendText`.
   - Implement the server in the bridge over a Unix socket (line-delimited JSON).
   - *Accept:* a Node test client can list conversations and send a text.
8. **CI.** `ci.yml` as in §3 (x86 only).
   *Accept:* green on PR.
9. ⏸ **Sailfish SDK container + native addons.**
   - `docker/Dockerfile.sfos` with the newest available aarch64 target (check if a 5.2 target exists; else newest).
   - Cross-build `better-sqlcipher` + `argon2` for Node 22 ABI.
   - *Accept:* `.node` files load in the bundled Node **on the device** (human tests via SSH).
10. **Silica app skeleton.**
    - `app/` with `main.cpp`, `RpcClient` (QLocalSocket, reconnect logic) and pages: Linking (shows QR), ConversationList, Conversation.
    - *Accept:* builds in the SDK container.
11. **Packaging + release.yml.** spec file, `.desktop`, icons, `release.yml`. (The systemd user unit was dropped; see risk 7.)
    *Accept:* tagged build produces an installable aarch64 RPM; ⏸ human installs on Jolla Phone and links.
12. **upstream-bump.yml.**
    *Accept:* manual dispatch against current tag yields a no-op PR or "already up to date".

### Media, reactions and app options (details, decisions and RPC sketch: `docs/messaging.md`)

All with zero upstream patches. Notifications and background operation (#30) come before or with phase F.

**A. Foundation**

13. **RPC v1.** `v1.md`/`v1.ts`, `RPC_VERSION = 1` on both sides. Extended `Message`/`Conversation` (reactions, quote,
    edit, delete, file metadata, `can`); `conversations.open/close/markRead`; `messages.events` for open conversations;
    `messages.removed`. Split `session.ts` into `dto/` and `methods/`. Unit tests for the `can.*` rules and location
    parsing. *Accept:* with the Node test client, a reaction from the phone to an older message arrives as
    `messages.events`; `markRead` clears the unread count on the phone.
14. **C++ `MessageModel` + `MessageDelegate`** with Loaders per type; `markRead` while the page is active.
    *Accept:* builds; ⏸ text chat works as before and read state reaches the phone.
15. **Sailjail permissions** `Videos;Music;MediaIndexing;Audio` (names checked on the device).
    *Accept:* ⏸ starts sandboxed, the gallery picker lists pictures, a cached file plays.

**B. Receiving media**

16. **`media.fetch` + cache** (third backend argument, 0600, purge on start/exit, LRU cap, error −32004).
    *Accept:* the test client fetches thumbnail and file of a phone-sent image; cache empty after restart.
17. **Images, GIFs, stickers + viewer.** *Accept:* ⏸ photo, GIF and sticker display; the viewer zooms.
18. **Video, audio, file** display, save and open. *Accept:* ⏸ a video and a voice message play; a PDF saves and opens.
19. **Location card.** *Accept:* ⏸ a phone-sent location shows as a card and opens in Maps or the browser.

**C. Reactions, quotes, edits, deletes**

Message actions are the priority (2026-12-02): React, Quote, Copy first, then Forward (35), Edit/Delete, Details. The
bridge sends `can` per message; the rules copied from upstream's UI are in `backend/src/bridge/message-rules.ts`.

20. **Reactions** (👍 👎 + "More…", legacy rule). *Accept:* ⏸ react/withdraw both ways; 👍 to an old client arrives as ack.
21. **Quotes and reply.** Desktop calls it "Quote"; there is no separate reply. *Accept:* ⏸ replies show as quotes in
    both directions.
35. **Forward** (pulled forward from "Later", 2026-12-02): `messages.forward {conversationId, messageId,
    toConversationIds}` over the receiver list's `forwardMessage`, and a conversation picker page. Desktop's rule:
    not polls, not deleted, files only once synced. Implemented as `conversations.forwardTargets` (Desktop's list:
    own contacts not blocked or invalid, groups not left) and `messages.forward`, a multi-select `ForwardDialog`.
    *Accept:* ⏸ a text and a photo forwarded from the Jolla arrive in another chat on the phone.
22. **Edit and delete** (remorse, 6-hour rule). *Accept:* ⏸ edit and delete-for-everyone reach the phone; the
    6-hour rule is unit-tested with a mocked clock. Implemented as `messages.edit`, `messages.delete {forEveryone}` and
    `messages.removed`; Edit fills the text field, deletes run behind a remorse timer.
23. **Message details page.** *Accept:* timestamps, edit history, reactions with names. Implemented as
    `messages.details` and `MessageDetailsPage` ("Details" in the message menu).

**D. Sending media**

24. ⏸ **Spike: Qt image preparation and video frames** on Qt 5.6 in the sandbox (EXIF, WebP/AVIF, thumbnailer vs
    `QMediaPlayer`). *Accept:* report which approach works on the device.
25. **Send images and files** (picker, caption page, outbox, `messages.sendFiles`, upload state).
    *Accept:* ⏸ a 12 MP photo arrives upright, ≤2000 px, with thumbnail; a PDF arrives as file; a GIF animated.
    Done (2026-12-03, with task 38): attach button → `MultiContentPickerDialog`; the text becomes the first file's
    caption; `MediaPreparer` (Qt, thread pool) writes the scaled image and thumbnail to `<cache>/outbox/`;
    `messages.sendFiles` → upstream's `sendMessage({type: 'files'})`. Then (gaps): Desktop's media dialog as
    `SendFilesDialog` (a caption per file, "send as file" for images); "Uploading…" / "Upload failed" from the file
    state (upstream has no progress and no upload resumption, DESK-961). Videos and audio go as files until task 26.
26. **Send video and audio**: does mediabunny repackage Jolla MP4/m4a? Record in §6; files are the accepted fallback
    (#38). *Accept:* ⏸ a camera video arrives as a video message, or the fallback is documented.

**E. Polls**

27. **Display, vote, close.** *Accept:* ⏸ vote on a phone poll; close one of ours.
28. **Create poll page.** *Accept:* ⏸ a poll from the Jolla is answerable on the phone.

**F. Options**

29. **Contacts** page, read-only contact details, "New chat". *Accept:* ⏸ open a chat with a contact that had none.
30. **Add contact by Threema ID.** *Accept:* ⏸ a real test ID becomes a contact and syncs to the phone.
31. **New group + group details** (members, rename, edit members, leave, dissolve, delete).
    *Accept:* ⏸ a group created on the Jolla shows on the phone; rename and leave work.
    Done (#45, merged onto #50 by #51): the bridge never fetches a group's model store (`bridge/receivers.ts`);
    groups go through Desktop's group detail view model, their pictures through `model.groups.getProfilePicture`.
    The group page is attached to the right of a group chat, like the contact page.
32. **Conversation options** (pin, empty, delete). *Accept:* ⏸ pin survives a restart and syncs.
33. **Settings and profile** (auto-download; change password incl. the Secrets copy, forget saved password; About
    with licenses, source link and Whisperfish credits). *Accept:* ⏸ password change works; auto-download off stops
    full downloads. The own ID and the device name moved to the **Linked account** page (34).
34. **Linked account page** (pulled forward, 2026-12-02): own ID, rename this device (`device.rename`), **Remove ID and
    data** (`device.unlink`: self-kick, stop worker, delete the profile, back to `unlinked`; the app forgets the
    saved password). No Relink: Desktop's keeps a backup and restores it after linking again, which the bridge
    doesn't do; Remove already ends at the linking screen. *Accept:* ⏸ the phone shows the new device name; after
    Remove the phone no longer lists Trident and linking from scratch works.

**G. UI polish** (from the Whisperfish comparison, 2026-12-03; order agreed with the human)

36. **Group chat readability**: chat header with avatar and subtitle (ID or member count), the contact's page attached
    to the right, day separators, sender names in groups in Desktop's per-contact color (`Message.senderColor`,
    `Conversation.memberCount`, RPC v1 additive). *Accept:* ⏸ a group chat on the Jolla shows who wrote what.
37. **Notifications and cover** (#30): Nemo notifications with Reply and Mark as read; cover with unread count and
    the latest chats. *Accept:* ⏸ a message from the phone notifies while Trident is in the background.
    The backend runs as the app's child, so it stays up while the app is minimized to its cover and stops when the
    app is closed; no D-Bus activation, and the app closes its notifications on exit. Upstream's NotificationService
    decides what notifies (mute, mention-only groups, private chats without text); the bridge replaces the stubbed
    `notification` creator (`backend/src/bridge/notification-creator.ts`) and forwards `notifications.events`.
    Running on after the window is closed is #30.
38. **Compose bar**: multi-line field, send button, drafts per chat; then "+" to attach a picture or file (tasks
    25–26). *Accept:* ⏸ a multi-line text arrives with its line breaks.
    Done first: Whisperfish's growing TextArea (Enter = new line), a send button (accept while editing), drafts in
    dconf (`/apps/harbour-trident/drafts/<conversationId>`, Nemo.Configuration); a draft survives editing a message.
39. **Message text**: clickable links, Threema markup (`*bold*`, `_italic_`, `~strike~`), large emoji-only
    messages, status icons.
    Done: the bridge runs upstream's `sanitizeAndParseTextToHtml` (markup, mentions with contact names, autolinker)
    and turns its spans into StyledText (`text-html.ts`, unit-tested) as `Message.html`; `bigEmoji` for 1–3 emoji.
    Ticks ◷ ✓ ✓✓ for the status. Mentions in quotes, previews and the cover: `@Name` (`Message.plainText`, `mentionsAsText`).
40. **Chat list**: pin and archive (task 32), date sections, search, draft marker.
    Done: `Conversation.visibility`/`private`, `conversations.setVisibility` (Desktop's Pin / Archive, synced);
    pinned first, then newest (conversationCompareFn); archived chats in a second view of the page; "Draft:" first
    and "Private" instead of a private chat's message (Desktop's preview rules), also on the cover. Empty and delete
    (rest of task 32) still open.
41. **Image gallery**: swipe between a chat's images, pinch zoom. Done: SlideshowView over the loaded image messages,
    PinchZoomImage per slide (no swiping while zoomed), "n / m"; only the slides next to the current one fetch.
42. **Settings and About** (task 33), then `qsTrId` for translations.
    Done: Settings page (Desktop's auto-download: never / below 10 MB / always via `settings.get`/`update`; the saved
    password; Linked account and About in its pull-down), About page (version from the RPM, AGPL text and source link,
    Whisperfish credits; no messenger name). Still open from task 33: change password. Translations: `qsTr` already
    works with lupdate; `sailfishapp_i18n` writes `.ts` files into the source tree, which the read-only CI mount
    refuses, so the translations step needs its own decision.
43. **Message bubbles** (asked after the comparison): each message on a faint background like Whisperfish's and the
    Messages app. Done: `BubbleBackground.qml` (Whisperfish's colours and opposite rounded corners, drawn as two clipped
    halves so no shader or layer is needed); only the bubble lights up when pressed; stickers and emoji-only messages
    have none.

**H. From the Threesea comparison** (2026-12-10; [harbour-threesea](https://github.com/penttimus/harbour-threesea),
an unofficial standalone client for Sailfish, also AGPL-3.0. Its ADRs are quoted by number.)

44. **Start at login** (rest of #30), sandboxed, after Threesea's ADR 0004 and 0010:
    - The launcher starts Trident by D-Bus activation: `X-Maemo-Service/Object-Path/Method` (`show`, called with a
      string list) in the `.desktop`,
      and `ExecDBus=harbour-trident` in `[X-Sailjail]`, which makes sailjail activate the app in its usual sandbox.
      The window is shown by the call that started the app (`show`, `openConversation`); with no call (a shell
      start) after 2 s; `background()` shows none.
    - A oneshot systemd user unit, wanted by `post-user-session.target`, calls `background()` with gdbus when the
      opt-in setting "Start when the phone starts" (dconf `/apps/harbour-trident/startAtLogin`, only offered with
      background mode on) is set. `RemainAfterExit=yes` with `Requires=`/`After=lipstick.service`: lipstick's
      restart, which takes the app down (Qt's Wayland plugin exits), starts it again.
    - Started in the background without anything to do (background mode off, nothing linked, no saved password), the
      app quits.
    - The Secrets prompt after boot: the password is read without a prompt first; if Secrets is locked, a
      notification says what the coming system prompt is for. If the prompt goes away (cancel, or lipstick
      restarting) while no window is open, the app asks once more after 10 s.

    *Accept:* ⏸ with the setting on, after a reboot and the device lock code in the system's prompt, a message from
    the phone notifies without Trident having been opened; with it off, nothing starts. The launcher, a notification
    tap and a second launch still show the window.
    **Passed on the Jolla (alpha.16, 2026-12-10):** with the setting on, the unit started Trident without a window
    ~60 s after boot, the notice and the lock-code prompt came, and a message notified; the launcher, a notification
    tap and a second launch show the window. With it off, two boots logged the unit's check as `false`, saw no D-Bus
    call to `ch.linusrg.trident` (dbus-monitor from boot) and nothing ran. One earlier boot with it off still started
    Trident (activated at ~100 s, together with other apps; Trident had been running in the background before that
    reboot); not reproduced. The unit runs twice per boot, ~50 s apart (lipstick restarts once).
45. **QML without a phone** (#121): a fake backend (Node, on the RPC socket, `backend/rpc-schema/v1.md`) serving made-up
    fixture data, so that CI can open every page in the SDK image and fail on any QML warning (Threesea's `pageload`
    and `lockstate` tests, which run Silica's QML without a window system), and so README screenshots show no real
    data. Goes with #72 and #73. *Accept:* CI opens every page against the fake backend; a QML error in a page fails
    it.

Also from the comparison, as issues (not ordered; each says what to measure or check first):

- Node made cheaper rather than replaced: cache compiled JavaScript (#122); cap V8's memory after measuring it (#123);
  encode voice messages with the phone's `droidaenc` if the Jolla has it (#124); one V8 instance instead of two, only
  if memory needs it (#125).
- Ask Threema whether Trident may send its own client name, as Threesea does (#126, follows #4).
- Release file names Harpoon recognises (#127); restart a running Trident after a package update (#128;
  in alpha.16's test a hidden alpha.15 process outlived the update and answered the launcher's call).
- Decision records instead of PLAN §5 and §6 (#129, low priority).

---

## 5. Known risks / blockers (ordered by expected pain)

1. **App↔backend boundary is internal, not an API.** Modified Comlink with custom transfer handlers;
   viewmodels shaped for Svelte. ~1,100 files changed between beta61 and beta66. Mitigation: tiny,
   versioned RPC surface; typecheck bridge on every upstream bump.
2. **Electron worker emulation.** Upstream has a TODO (DESK-79) to disable `nodeIntegrationInWorker`.
   If they do, Node-side code likely moves behind IPC and the host shim must follow.
3. **Logic living in upstream's frontend must be reimplemented:**
   - unlock/password, key-storage migration and the linking wizard. Unlock (#13): the app keeps the password
     in Sailfish Secrets behind the device lock ("Remember password", on by default) and calls `unlock` itself; after
     a boot, Sailfish asks for the device lock code once (§6).
   - notifications and i18n
   - **media preprocessing** (thumbnails, image scaling, video frames use DOM APIs in
     `common/dom/ui/media.ts`, `app/ui/modal/media-message/`). Plan to do this in Qt.
4. **Native addons:** must be rebuilt per Node version, against Sailfish glibc. Mismatches show only on device.
   **Done for Node 22.17.0 (task 9):** `scripts/build-addons.sh` builds both in the 5.2.0.15 aarch64 target;
   they load on the Jolla Phone (5.2.0.22) and need at most GLIBC_2.38 / GLIBCXX_3.4.31. Rebuild on every
   Node bump.
5. **Out of scope:**
   - 1:1 and group calls (need Chromium WebRTC).
   - Voice message sending (upstream doesn't support it on Linux either).
6. **Battery/background:** a persistent Node + mediator connection. Measure idle drain early; consider a
   periodic-connect mode. Check how long the mediator keeps messages for an offline linked device.
7. **Sailjail vs systemd service:** **decided (task 11):** the app starts the backend as a child process inside
   its own sandbox; the backend owns the DB, socket and profile in `~/.local/share/ch.linusrg/trident/`. A
   sandboxed service is not possible (§6), so messages arrive only while the app runs. **Background mode (#30,
   decided 2026-12-09):** Whisperfish's model, all sandboxed: an opt-in setting keeps the app (and so the backend)
   running when its window is closed; a second launch calls `show()` on the running one. **Start at login (task 44,
   2026-12-10):** Threesea's model instead of `invoker -prestart`: a user unit only makes a D-Bus call, and D-Bus
   activation (`ExecDBus`) starts the app in its sandbox. Opt-in; the Secrets prompt after boot is announced by a
   notification. Idle drain: `scripts/measure-battery.sh` (risk 6).
8. **Upstream cadence & Threema's stance:** betas every few weeks; server may eventually reject old
   clients. Threema approved an unadvertised test build (#4); show it to them before any public release.

## 6. Unverified assumptions (verify, don't trust)

Findings come from the wayfinder map (GitHub issue #2); the findings files are in `docs/research/`.

- ~~The exact Node 22 global `WebSocket` behaviour vs what `common/dom/network/transport/websocket.ts` expects
  (`binaryType`, protocols, close codes).~~ **Confirmed compatible (#8, Node 22.17 probes):**
  `binaryType='arraybuffer'`, `bufferedAmount`, the protocols array and close-code rules behave as in browsers.
  ~~Still open: whether the mediator accepts Node's handshake (no `Origin` header, non-browser user agent).~~
  **Confirmed (#15):** rendezvous and mediator both accept it; a real phone linked and the connection reached
  `CONNECTED`.
- ~~Whether a Sailfish SDK target for 5.2 is publicly available, or only older ones.~~ **Answered (#6):** no
  official 5.2 target yet (newest official is 5.1.0.11). Community image
  `coderus/sailfishos-platform-sdk-aarch64:5.2.0.15` has a working 5.2 aarch64 target and can be rebuilt for
  5.2.0.20 from Jolla's public repos. Sailfish 5.2 ships glibc 2.41, GCC/libstdc++ 13.4.0, Qt 5.6.3. Rootless
  podman needs a subuid range ≥524288; CI runs it with `--privileged`.
- ~~Glibc compatibility of official Node 22 linux-arm64 binaries with Sailfish 5.2.~~ **Confirmed (#7, Jolla
  Phone, Sailfish 5.2.0.22, glibc 2.41, kernel 6.12.38):** the official Node 22.17.0 tarball runs unmodified.
  fs, `worker_threads`, wasm, a Unix socket and a TLS WebSocket all work, with and without the sandbox.
- ~~How Sailjail treats our processes on 5.2.~~ **Answered (#16, same device):** sailjail 1.2.0, firejail
  0.9.78. A desktop entry without the sandbox shows a "broad access" warning on launch. Inside the sandbox
  (`Seccomp:2`, `NoNewPrivs:1`) V8, workers and wasm run; a node binary in `/usr/share/<app>` can be spawned;
  `/bin/sh` cannot (`--private-bin`); `/run/user/$UID/*` is hidden, so the socket goes in
  `~/.local/share/<Org>/<App>`, where it works. A systemd user unit is sandboxed when started through
  `sailjail -p <app>.desktop` **or** plain `invoker --type=generic`; a bare `ExecStart` is not. Both sandboxed
  units ran the probe to the end but never exited (stuck `activating` as `Type=oneshot`); cause unknown, so the
  backend unit must not be `oneshot`. The user journal is volatile and showed no unit output; use
  `StandardOutput=file:` when debugging. Not checked: `invoker -prestart` with a Qt booster.
  **Corrected (task 11, Jolla Phone):** `sailjail -p <app>.desktop` only launches the `.desktop` file's exact
  `Exec` line ("Command line does not match template"), with no extra arguments and an absolute path; the #16
  units passed only because their command was the `Exec` line. So a unit cannot run the backend in the app's
  sandbox. The app spawning Node from `/usr/share/harbour-trident` works: the backend runs with `Seccomp:2`,
  `NoNewPrivs:1` as the app's child, and linking and chatting work. `systemctl-user` exists on 5.2. Use
  `sailjail -v -o stdout` to see its errors; otherwise they go to syslog.
- ~~Whether the backend touches further Electron APIs beyond those in `worker/backend/electron/index.ts`.~~
  **Partly disproven (#8):** the worker imports no `electron` module, but (a) it calls the app-side
  `IFrontendElectronService` proxy (`BackendInit.electronEndpoint`), which the bridge must implement, and
  (b) TLS certificate pinning is done by Electron main (`session.setCertificateVerifyProc`); under Node the
  host must add it via an undici global dispatcher. ~~libthreema's wasm `fetch(file:)` also fails under Node.~~
  Not an issue (#9): vite's library mode inlines the wasm as a `data:` URL.
- ~~Whether upstream's backend worker runs under plain Node at all.~~ **Confirmed (#9, Node 22.17.0, x86_64,
  0 patches):** the unchanged Electron worker entry runs in a `worker_threads` worker behind 5 small shims
  (`backend/src/host/README.md`) and creates a fresh profile: argon2 key storage plus the SQLCipher database
  with all migrations. `argon2` and `better-sqlcipher` load inside the worker thread; `mediabunny` imports
  without DOM globals. TLS pinning (shim 4) is done via an undici global dispatcher (#15). Still open: the
  argon2 key-storage cost on the phone (the benchmark picked `m=512M t=5` on the laptop).
- ~~Whether a minimal bridge can link a real primary device and receive messages.~~ **Confirmed (#15, laptop,
  0 patches):** upstream's `BackendController` with a terminal linking wizard linked a real phone; a text sent
  from the phone was received. wasm-bindgen looks globals up on `self` before `globalThis`, so the worker's
  `self` shim must fall back to `globalThis`. The updater asks for a `manual-app-update` dialog on start; the
  bridge must drop it.
- ~~Whether a sandboxed app can keep the key-storage password in Sailfish Secrets (#13).~~ **Confirmed (Jolla
  Phone, 5.2.0.22):** with the sailjail permission `Secrets`, the app stores and reads a standalone DeviceLock secret
  (`OwnerOnlyMode`); `libsailfishsecrets-devel` installs into the 5.2.0.15 SDK target. **But** unlocking the phone
  does not unlock Secrets: after each boot a read fails with "Collection is locked and requires device lock
  authentication" until the device lock code is entered once in the system's prompt (`SystemInteraction`), which
  sends the app to the background meanwhile. So the app reads with `SystemInteraction` (one prompt per boot) and
  saves/deletes with `PreventInteraction`. A missing secret is `InvalidSecretError`; a standalone secret can't be
  overwritten (delete first). In Qt 5.6, a C++ or RPC callback into a page that was destroyed meanwhile can quit the
  app: the unlock flow lives in the window.
- ~~Whether Qt 5.6 in the sandbox can prepare images for sending (task 24, image half).~~ **Confirmed (Jolla Phone,
  5.2.0.22, #46):** `QImageReader::setAutoTransform` turns camera photos upright; re-encoding with `QImageWriter`
  (≤2000 px q85, thumbnail ≤512 px q80) drops EXIF; the device has Qt image plugins for GIF, JPEG, WebP, TIFF, SVG
  and ICO, but none for AVIF or HEIC (those go as files). `Sailfish.Pickers` `MultiContentPickerDialog` lists files in
  the sandbox with `MediaIndexing` (plus `Pictures`, `Videos`, `Music`, `Documents`, `Downloads`). Still open: video
  frames for thumbnails (task 24's video half, with task 26).
- ~~Whether mediabunny repackages Jolla MP4s without WebCodecs (task 26).~~ **Confirmed on the host (#38):** in plain
  Node, upstream's `Conversion` (avc/aac, trimmed to the first timestamp) copies the tracks of an H.264/AAC MP4
  without re-encoding; the rotation (display matrix) is kept. HEVC is dropped (`undecodable_source_codec`), so
  upstream sends a file. Still open: a real Jolla camera video, and the video thumbnail (upstream uses a canvas).
- ~~Audio: AAC without WebCodecs.~~ **Confirmed on the host (#37):** `@mediabunny/aac-encoder` 1.35.1 (FFmpeg's AAC
  encoder as WebAssembly, MPL-2.0) works with upstream's mediabunny 1.34.4 in plain Node: a 16-bit PCM WAV becomes
  AAC in MP4, so upstream's `transcodeAudioToMp4Aac` sends a voice message. It starts its own worker from a `blob:`
  URL when `Worker` is defined, which the backend worker's shim must support (`host/blob-worker.ts`). Decoding other
  audio (MP3, Opus, …) still needs WebCodecs; those go as files. The Jolla has no AAC encoder (checked by the user,
  #37), so the app records WAV with QAudioInput.
  **Confirmed on the Jolla (alpha.11, 2026-12-09):** a recording from Trident arrives on Android Threema as a voice
  message.
- Notifications (task 37), not yet checked on the Jolla:
  - sailjail lets the app own the D-Bus name `ch.linusrg.trident` (its `OrganizationName.ApplicationName`), so
    lipstick can call the notification actions. Whisperfish owns its name the same way.
  - Lipstick appends the text typed into an action's `input` field as the last D-Bus argument
    (`reply(conversationId, text)`).
  - The notification categories in `/usr/share/lipstick/notificationcategories/` give sound, LED and a banner.
  - Upstream's NotificationService calls the creator for every inbound message that should notify, including while
    another device has already read it (DESK-255); unread count 0 closes it on Trident.
- Start at login (task 44), not yet checked on the Jolla. Threesea relies on these on 5.1+ phones; for Trident each
  is still to be seen on 5.2:
  - With `ExecDBus=` in `[X-Sailjail]`, sailjail provides the D-Bus activation of `ch.linusrg.trident`, and the app
    started that way runs in the same sandbox as from the launcher (Threesea ADR 0004).
  - With `X-Maemo-Service/Object-Path/Method` in the `.desktop`, the launcher calls the method (starting the app if
    needed) instead of running `Exec`, also when the running app has no window. **Disproven in part (alpha.15, on the
    Jolla):** it calls `show` with one `as` argument (libcontentaction's dbus.cpp always appends the URI list, empty
    for an icon tap), so a `show()` without arguments never matched and the icon started nothing, while
    `gdbus call … show` and a shell start worked. Fixed in alpha.16 with `show(as)`, confirmed on the Jolla: the icon and
    `dbus-send … show array:string:` start Trident. The activation itself (the
    service file sailjail writes, `invoker --type=silica-qt5 --id=harbour-trident`) is confirmed.
  - A systemd user unit can call `gdbus` and `dconf read` (the CLI reads `~/.config/dconf/user` without the sandbox);
    `post-user-session.target` and `lipstick.service` exist as Threesea's unit expects.
  - Reading a standalone DeviceLock secret with `PreventInteraction` while Secrets is locked after a boot answers
    `CollectionIsLockedError` or `OperationRequiresUserInteraction` (Threesea's codes for its collection), and a
    prompt taken away answers `InteractionViewUserCanceledError`.
- Drafts (task 38): Nemo.Configuration can write `/apps/harbour-trident/…` in dconf from inside the sandbox.
- Sending files (task 25): `QImageReader::setAutoTransform` rotates Jolla camera JPEGs upright; Qt on the phone
  decodes WebP (else it goes as a file); upstream's `sendMessage` runs under Node with only the bytes (no DOM).
- Groups (#51): a group's model store handed to the bridge's thread kills the worker with `DataCloneError` on the
  next change to the group (found while testing #45), and the group detail view model and
  `model.groups.getProfilePicture` don't. Not yet checked on the Jolla with the merged branch: create, rename and
  change members of a group while the app runs; a group's notification opens its chat (found by the message ID).
