<img src="app/icons/harbour-trident.svg" alt="Trident's icon" width="96">

# Trident

**An unofficial Threema client for Sailfish OS, as a linked device.** Threema Desktop's own backend, unmodified,
under a native Silica UI.

> [!IMPORTANT]
> For now Trident introduces itself to Threema's servers as Threema Desktop, as the unchanged backend does.
> I am in contact with Threema atm to find out how Trident should introduce itself to the Threema servers and if Threema approves of the project in general.
> The repository is only public, so Threema AG can review Trident, I discourage installing Trident in it's current state. (Hence Alpha and pre-release builds only)
> I will make a release (beta) build, as soon as I have received an official "go" from Threema AG.

[![Release](https://img.shields.io/github/v/release/thereallinusrg/trident?include_prereleases&label=release)](https://github.com/thereallinusrg/trident/releases)
[![Sailfish OS 5.2](https://img.shields.io/badge/Sailfish%20OS-5.2-1b9ac2)](#install)
[![Linked device only](https://img.shields.io/badge/Threema-linked%20device%20only-555555)](#link-it-to-your-phone)
[![Get it with Harpoon](https://img.shields.io/badge/get%20it%20with-Harpoon-2e7d32)](#with-harpoon-recommended)
[![Made with AI](https://img.shields.io/badge/made%20with-AI-orange)](#disclaimer)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)

- 💬 **Threema on your Sailfish phone**, linked to your Threema for Android or iOS: chats, groups, media, voice
  messages
- 🧩 **Threema's own code, unmodified**: Threema Desktop's backend runs as it is, with zero patches, and follows
  each upstream release
- 🐟 **Feels like a Sailfish app**: Silica UI, cover, notifications with reply, runs in the background
- 📱 **Needs Threema on your phone**: Trident links to it the way Threema Desktop does, with no license key and no
  new ID

> [!WARNING]
> Trident is **beta grade**, **made with AI**, **comes with no warranty** and is **not affiliated with Threema**.
> Please read the [disclaimer](#disclaimer) before you use it.

## How it works

Trident doesn't reimplement Threema's protocol. It runs the backend of
[Threema Desktop](https://github.com/threema-ch/threema-desktop) (AGPL-3.0) on the phone, as it is, under Node.js,
and puts a native Sailfish UI in front of it.

```mermaid
flowchart LR
    subgraph jolla["Your Sailfish phone"]
        subgraph jail["Sailjail sandbox"]
            ui["Trident app<br/>Silica UI (QML, C++)"]
            subgraph node["Node.js, started by the app"]
                bridge["Bridge and host<br/>Trident's code"]
                backend["Threema Desktop's backend<br/>unmodified"]
            end
        end
    end
    subgraph net["Internet"]
        servers["Threema's servers<br/>mediator, rendezvous,<br/>directory, blobs"]
    end
    subgraph primary["Your Android or iOS phone"]
        threema["Threema<br/>primary device"]
    end
    ui <-- "JSON-RPC over<br/>a local socket" --> bridge
    bridge <--> backend
    backend <-- "TLS, messages<br/>end-to-end encrypted" --> servers
    threema <--> servers
```

- **Zero patches.** Threema Desktop's code is vendored in [`upstream/`](upstream/threema-desktop) at a pinned
  release (see [`UPSTREAM`](UPSTREAM)) and never edited: its git tree is identical to Threema's tag. Check it
  yourself:

  ```sh
  git fetch --depth 1 https://github.com/threema-ch/threema-desktop.git tag "$(sed -n 's/^tag=//p' UPSTREAM)"
  git rev-parse 'FETCH_HEAD^{tree}' HEAD:upstream/threema-desktop   # prints the same hash twice
  ```
- **Trident's own code is small.** The Silica UI in [`app/`](app), and in [`backend/`](backend) a host that gives
  the backend the environment it expects from Electron, and a bridge that serves a small, versioned
  [JSON-RPC API](backend/rpc-schema/v1.md) to the UI.
- **Follows upstream.** A workflow opens a pull request for each new Threema Desktop release.
- **Why this matters:** the protocol code, the encryption, the database and the linking are Threema's own, with
  Threema's fixes and reviews, not a second implementation that can drift from the original.

Both parts run in Sailfish's Sailjail sandbox: the app starts the backend as its child process. The reasons for each
choice are in [`docs/decisions/`](docs/decisions), the plan in [`docs/PLAN.md`](docs/PLAN.md).

## Screenshots

<table>
<tr>
<td><img src="docs/screenshots/01-chats.png" width="160" alt="Chat list with its pulley menu"></td>
<td><img src="docs/screenshots/02-chat.png" width="160" alt="A chat with a voice message, a file, a video and the attach menu"></td>
<td><img src="docs/screenshots/03-contact.png" width="160" alt="A contact's page with its pulley menu"></td>
<td><img src="docs/screenshots/04-settings.png" width="160" alt="Settings"></td>
<td><img src="docs/screenshots/05-cover.png" width="160" alt="The cover on the home screen"></td>
</tr>
</table>

<sub>On a Jolla Phone, shown in Swiss German, one of Trident's three languages (others are English and German atm).</sub>

## Install

You need a Sailfish OS 5.2 phone (aarch64) for Trident and Threema on an Android or iOS phone (the Threema primary device).
You might be able, by taking a screenshot of the pairing QR code and displaying it somewhere else, to use the official Threema App in Android App Support (AAS) as main app and link it to Trident. 

### With Harpoon (recommended)

[Harpoon](https://github.com/JuhaniLehtimaeki/Harpoon) installs apps straight from their GitHub releases and keeps
them up to date.

<img src="docs/assets/harpoon-qr.svg" width="160" align="right" alt="QR code: github.com/thereallinusrg/trident">

1. Install Harpoon from its [latest release](https://github.com/JuhaniLehtimaeki/Harpoon/releases/latest) (allow
   untrusted software in Settings).
2. In Harpoon, add an app: **scan the QR code**, or paste `https://github.com/thereallinusrg/trident`.
3. Turn on **prereleases** for Trident: every release is still an alpha, and Harpoon offers those only to people
   who opt in.

New versions then come to you through Harpoon.

### By hand

Download the RPM from the [releases](https://github.com/thereallinusrg/trident/releases) and open it on the phone.
Every release is built by GitHub Actions from the tagged source, with checksums, build attestations and a source
tarball.

### Link it to your phone

1. Open Trident. It shows a QR code.
2. On your primary device, open Threema, add a linked device "Threema 2.0 for Desktop (Beta)" and scan the code.
3. Check that both phones show the same three emojis, and confirm on your primary device.
4. Choose a password for Trident's data on the Sailfish phone. Trident can keep it in Sailfish's secret storage,
   so after a restart you only enter the phone's lock code.
5. Your primary device sends your contacts, groups and chats to Trident. That's it.

## Features

- **Chats**: 1:1 and groups, quotes, reactions, edit, delete, forward, polls, Threema text formatting, links,
  mentions, message details with edit history, drafts
- **Media**: photos, GIFs, stickers, videos, files, voice messages, locations; send from the file picker or the
  camera; image gallery with zoom
- **Contacts and groups**: add a contact by ID or QR code, new groups, members, rename, leave, dissolve
- **Organise**: pinned and archived chats, search, empty or delete a chat
- **Sailfish**: notifications with reply and mark as read, cover with unread chats, background mode, start when
  the phone starts
- **Your device**: rename it, change its password, remove it and its data
- **Languages**: English, German, Swiss German

### What Trident can't do

- **Work without your phone.** It's a linked device only: it can't create a Threema ID, and it needs Threema for
  Android or iOS to link.
- **Calls**: they need WebRTC, which neither Node.js nor Qt on Sailfish has ([0009](docs/decisions/0009-out-of-scope.md)).
- **Threema Work**: Trident uses the consumer build of Threema Desktop's backend.
- **ID backups and Threema Safe**: your phone keeps those.

<details>
<summary><b>What Trident connects to</b></summary>

Only Threema's servers, the same ones Threema Desktop uses: the rendezvous server for linking, the mediator for
all messages, the directory to look up contacts, and the blob servers for media. Trident doesn't run Threema
Desktop's update check. A location you send is a text with an OpenStreetMap link; Trident opens it only when you
tap it.

</details>

<details>
<summary><b>Forgot Trident's password?</b></summary>

It can't be reset. This deletes Trident's chats and data on the Sailfish phone; your main phone keeps everything.

1. Close Trident. If background mode is on, restart the phone.
2. Delete `~/.local/share/ch.linusrg/trident`.
3. On your main phone, remove the old Trident from the linked devices.
4. Open Trident and link it again.

</details>

### Why not Jolla's Harbour store or Chum?

Trident runs in Sailjail, but neither store can take it:

- **Node.js (the main blocker).** Trident runs Threema Desktop's backend, written in TypeScript, under a Node.js
  runtime inside the package, as a separate program next to the app, with Node's native add-ons for the encrypted
  database and key storage. Harbour allows exactly one program per app, the app's own binary
  ([0013](docs/decisions/0013-no-harbour.md)). Avoiding Node would mean rewriting the backend, which is the reason
  Trident can be a linked device today.
- **Background service.** "Start when the phone starts" needs a systemd user service and package install scripts.
  Harbour allows neither.
- **Chum: a huge vendored source package.** Chum builds every package from source on OBS (Open Build Service) and
  allows no prebuilt binaries. Trident would have to bring Node.js, a current Rust with WebAssembly support for
  libthreema, and every npm and cargo dependency of the backend as one vendored source package, far too big, and
  rebuilt by hand at every upstream release. Chum has no Node.js for Sailfish OS 5.2, and Sailfish's Rust is too
  old ([0014](docs/decisions/0014-no-chum.md)).

## Disclaimer

- **Made with AI.** Developed with [Claude Code](https://claude.com/claude-code) (Opus 5.5). The UI and bridge code is reviewed by a human (me). The app is tested
  on a Jolla Phone 2026 by me too.
- **No warranty.** AI makes mistakes, also in security-relevant code. You use Trident at your own risk (sections 15
  and 16 of the [license](LICENSE)). Threema's own code is unchanged, but the bridge between it and the UI is ours.
- **Unofficial.** Not affiliated with, endorsed or supported by Threema AG: please ask for help here, not there.
- **Beta grade.** Expect bugs. Your phone stays the primary device and keeps all your data.

## Trident and Threesea

[Threesea](https://github.com/penttimus/harbour-threesea) is another unofficial Threema client for Sailfish OS. The
two take different paths:

|  | **Trident** | **Threesea** |
|---|---|---|
| Runs as | a linked device | a standalone client |
| Threema's code | Threema Desktop's backend, unmodified | libthreema plus its own Rust core |
| License | none, your phone's account | a Threema Libre license |
| Calls | — | ✅ |

Trident exists because it can be used as a linked device today, by reusing Threema Desktop's backend. Once libthreema
supports multi-device, Trident will be obsolete, and I believe Threesea (because of it using libthreema directly) should then be the only Threema client for
Sailfish OS. Until then two apps make sense, two different architectures, both try different ideas, in the UI and elsewhere, and might learn from each
other.

## Contributing

Bug reports and pull requests are welcome in the [issues](https://github.com/thereallinusrg/trident/issues).

Everything the AI was told and learned is in the repository: [CLAUDE.md](CLAUDE.md) is the standing brief,
[docs/PLAN.md](docs/PLAN.md) the architecture and task list, [docs/decisions/](docs/decisions) the decisions with
their evidence, and [docs/dev-setup.md](docs/dev-setup.md) how to build.

```sh
scripts/assemble.sh                     # build/ from upstream + backend/
(cd build && pnpm install --frozen-lockfile)
scripts/build-backend.sh                # the backend bundle
scripts/build-addons.sh && scripts/build-rpm.sh   # the aarch64 RPM, in the Sailfish SDK container
```

## Credits

Trident stands on the work of others. Thank you!

- **[Threema AG](https://threema.ch)**: [Threema Desktop](https://github.com/threema-ch/threema-desktop) and
  libthreema (AGPL-3.0, vendored unmodified), the Threema protocols, and the Swiss German texts from
  [Threema for Android](https://github.com/threema-ch/threema-android)
- **[Node.js](https://nodejs.org/)**: the runtime the backend runs on, bundled as the official build
- **[Whisperfish](https://gitlab.com/whisperfish/whisperfish)**: the model for a messenger UI on Sailfish OS, and
  `PinchZoomImage.qml` (AGPL-3.0-or-later; © Sander van Grieken, Mirian Margiani, Ruben De Smet)
- **[Threesea](https://github.com/penttimus/harbour-threesea)**: the decision record format, start at login, and
  many ideas
- **[@mediabunny/aac-encoder](https://github.com/Vanilagy/mediabunny)** (MPL-2.0), with a WebAssembly build of
  [FFmpeg](https://ffmpeg.org/)'s AAC encoder (LGPL-2.1-or-later): voice messages
- **[SQLCipher](https://www.zetetic.net/sqlcipher/)**, **[Argon2](https://github.com/P-H-C/phc-winner-argon2)**,
  **[Qt](https://www.qt.io/)** and the npm packages in [pnpm-lock.yaml](pnpm-lock.yaml)
- **[Jolla](https://jolla.com) and Sailfish OS**: Silica and Jolla's apps as the model for the UI
- **[Harpoon](https://github.com/JuhaniLehtimaeki/Harpoon)** by Juhani Lehtimäki: installing and updating from
  GitHub

## License

[AGPL-3.0](LICENSE), like Threema Desktop. Every release comes with a full source tarball that includes the
vendored upstream code. The bundled packages' licenses are installed with the app; its About page says where.
