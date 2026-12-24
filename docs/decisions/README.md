# Decision records

One file per settled decision: why it was needed (context), what was decided, and what follows from it, with the
evidence (issue numbers, what was checked on which device). After Threesea's `docs/decisions/` (#129).

`docs/PLAN.md` keeps the task list, the open risks (§5) and the assumptions not yet verified (§6). When one of those
is confirmed or disproven, write or update a record here and remove it from PLAN. Don't reopen a decision without a
written reason in its record.

| # | Decision |
|---|---|
| [0001](0001-upstream-backend-under-node.md) | Upstream's TypeScript backend, unmodified, under plain Node; only the UI is new |
| [0002](0002-sailfish-sdk-and-node-runtime.md) | Community SDK target, bundled official Node, native addons built in the target |
| [0003](0003-backend-as-app-child.md) | The app starts the backend as its child, inside the app's sandbox |
| [0004](0004-background-mode-and-start-at-login.md) | Background mode and start at login, sandboxed, by D-Bus activation |
| [0005](0005-password-in-sailfish-secrets.md) | The key storage password in Sailfish Secrets, behind the device lock |
| [0006](0006-qt56-callbacks-into-pages.md) | No C++ or RPC callback into a page that may be gone |
| [0007](0007-media-preparation-in-qt.md) | Media preparation in Qt, in the app |
| [0008](0008-voice-messages.md) | Voice messages: WAV in the app, AAC in the backend's WebAssembly encoder |
| [0009](0009-out-of-scope.md) | Out of scope: calls |
| [0010](0010-notifications-through-lipstick.md) | Notifications: upstream decides, Nemo shows, the app owns its D-Bus name |
| [0011](0011-drafts-in-dconf.md) | Drafts in dconf |
| [0012](0012-groups-through-view-models.md) | Groups through Desktop's view models, never their model stores |
| [0013](0013-no-harbour.md) | Not in Jolla's Harbour store: the bundled Node runtime and the background service |
| [0014](0014-no-chum.md) | Not in SailfishOS:Chum: Node, Rust and the backend built from source would make too big a vendored package |
