# Trident — Project Plan

Trident is a native Sailfish OS (Silica/QML) frontend for **Threema multi-device**. It runs as a
**linked secondary device only**. The primary device is always a separate Android or iOS phone
running Threema. Trident is never a standalone Threema client and never creates identities.

Distribution target: **own CI on GitHub → GitHub Releases in the public repo.** Threema AG approved an
unadvertised test build that is shown to them first (#4). No OpenRepos upload until Threema has reviewed it.
Harbour and Chum are ruled out (`docs/decisions/0013-no-harbour.md`, `docs/decisions/0014-no-chum.md`).

Device target: **Jolla Phone (2026), Sailfish OS 5.2.x, aarch64**. Qt is 5.6 on Sailfish.

Lifespan: once libthreema supports multi-device, Trident is obsolete, and the maintainer believes
[Threesea](https://github.com/penttimus/harbour-threesea) (standalone, also AGPL-3.0) should then be the only Sailfish
OS client. Until then the two stay separate apps on purpose: they try different ideas, in the UI and elsewhere, and
borrow from each other (section H of §4 came from comparing them).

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

- Node `24.22.1` since v2.0-beta68 (`upstream/.nvmrc`; read it, don't trust this line), pnpm via corepack,
  `engineStrict: true`.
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
  - No unit runs the backend: the app starts it (`docs/decisions/0003`).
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
11. **Packaging + release.yml.** spec file, `.desktop`, icons, `release.yml`. (The systemd user unit was dropped; `docs/decisions/0003`.)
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
26. **Send video and audio**: does mediabunny repackage Jolla MP4/m4a? Record it (`docs/decisions/0007`); files are the accepted fallback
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
    Done: pin and archive (task 40); empty and delete (#141): `conversations.empty`/`delete`, Desktop's, this device
    only, in the chat list's context menu and the contact page's pull-down (groups: empty only).
33. **Settings and profile** (auto-download; change password incl. the Secrets copy, forget saved password; About
    with licenses, source link and Whisperfish credits). *Accept:* ⏸ password change works; auto-download off stops
    full downloads. The own ID and the device name moved to the **Linked account** page (34).
    Done: change password (#141): `password.change`, Settings → Security; a saved copy in Secrets is replaced.
34. **Linked account page** (pulled forward, 2026-12-02): own ID, rename this device (`device.rename`), **Remove ID and
    data** (`device.unlink`: self-kick, stop worker, delete the profile, back to `unlinked`; the app forgets the
    saved password). No Relink: Desktop's keeps a backup and restores it after linking again, which the bridge
    doesn't do; Remove already ends at the linking screen. *Accept:* ⏸ the phone shows the new device name; after
    Remove the phone no longer lists Trident and linking from scratch works.
    Done: `AccountPage.qml` (Settings pull-down), `device.rename`/`device.unlink` (`backend/src/bridge/methods/device.ts`).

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
    and "Private" instead of a private chat's message (Desktop's preview rules), also on the cover. Empty and delete:
    task 32.
41. **Image gallery**: swipe between a chat's images, pinch zoom. Done: SlideshowView over the loaded image messages,
    PinchZoomImage per slide (no swiping while zoomed), "n / m"; only the slides next to the current one fetch.
42. **Settings and About** (task 33), then `qsTrId` for translations.
    Done: Settings page (Desktop's auto-download: never / below 10 MB / always via `settings.get`/`update`; the saved
    password; Linked account and About in its pull-down), About page (version from the RPM, AGPL text and source link,
    Whisperfish credits; no messenger name). Change password: task 33. Translations: `qsTr` already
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
    Done (#121): `backend/test/fake-backend.mjs`, `scripts/test-pages.sh`, run by `ci-app.yml`; every file in
    `qml/pages` must be listed in `app/tests/pages/Pages.js`.

**I. After the device tests** (2026-12-23)

46. **Camera** in the attach menu (mic, location, camera, paperclip), like Whisperfish's camera button: take a photo or
    record a video and send it without the file picker (#141). `CameraPage`: QtMultimedia's camera, photo/video switch,
    front/back; the file goes to the outbox and through SendFilesDialog; video as H.264/AAC in MP4 at 720p from the
    camera's own encoders; EXIF orientation from QtSensors' orientation sensor. Whisperfish's takes photos only.
    *Accept:* ⏸ photos arrive upright in portrait and landscape, front and back; a camera video arrives as a video
    message with sound and thumbnail.
    Done (#141).

Also from the comparison, as issues (not ordered; each says what to measure or check first):

- Node made cheaper rather than replaced: cache compiled JavaScript (#122); cap V8's memory after measuring it (#123);
  encode voice messages with the phone's `droidaenc` if the Jolla has it (#124); one V8 instance instead of two, only
  if memory needs it (#125).
- Ask Threema whether Trident may send its own client name, as Threesea does (#126, follows #4).
- Release file names Harpoon recognises (#127); restart a running Trident after a package update (#128;
  in alpha.16's test a hidden alpha.15 process outlived the update and answered the launcher's call).
- Decision records instead of PLAN §5 and §6 (#129): done, `docs/decisions/`.

---

## 5. Known risks / blockers (ordered by expected pain)

Settled risks became decision records (`docs/decisions/`, #129): the backend under Node (0001), toolchain and native
addons (0002), the sandbox and process model (0003, 0004), unlock (0005), media in Qt (0007), voice messages (0008),
calls out of scope (0009), notifications (0010), drafts (0011), groups (0012).

1. **App↔backend boundary is internal, not an API.** Modified Comlink with custom transfer handlers;
   viewmodels shaped for Svelte. ~1,100 files changed between beta61 and beta66. Mitigation: tiny,
   versioned RPC surface; typecheck bridge on every upstream bump.
2. **Electron worker emulation.** Upstream has a TODO (DESK-79) to disable `nodeIntegrationInWorker`.
   If they do, Node-side code likely moves behind IPC and the host shim must follow.
3. **Battery/background:** a persistent Node + mediator connection (0004). Measure idle drain
   (`scripts/measure-battery.sh`, #132); consider a periodic-connect mode. Check how long the mediator keeps messages
   for an offline linked device. Measured 2026-12-11/12 (#132, screen off, 3760 mAh): background mode costs about
   0.6 %/h (~22 mA, ~14 % a day; B 0.84 %/h, Trident quit 0.21 %/h), messages add nothing measurable. The cost is the
   backend awake: ~240 s CPU per hour, 50 % more suspend/wake cycles; accepted (2026-12-23), no periodic-connect
   mode for now. Memory (#123, closed): with the heap cap, a
   smaller young generation and two malloc arenas the backend holds ~0.5 GB after 5 h (was 1.07 GB).
4. **Upstream cadence & Threema's stance:** betas every few weeks; server may eventually reject old
   clients. Threema approved an unadvertised test build (#4); show it to them before any public release.

## 6. Unverified assumptions (verify, don't trust)

Findings come from the wayfinder map (GitHub issue #2); the findings files are in `docs/research/`. Once one is
confirmed or disproven, it moves into a decision record (`docs/decisions/`).

- A real Jolla camera video repackaged by mediabunny, and the video thumbnail (0007, #131); now also the camera page's
  own recordings (task 46).
