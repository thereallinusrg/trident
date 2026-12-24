<img src="app/icons/harbour-trident.svg" alt="" width="96" align="right">

# Trident

Trident is a native Sailfish OS app for the Threema multi-device protocol. It runs **only as a linked
secondary device**. You need a primary phone with Threema for Android or iOS, which you use to link
Trident by scanning a QR code. Trident cannot create identities and does not work on its own.

Trident is an independent project. It is not affiliated with or endorsed by Threema GmbH.

> **Status:** early development. There are no releases yet.

## Trident and Threesea

[Threesea](https://github.com/penttimus/harbour-threesea) is another unofficial Threema client for Sailfish OS, a
standalone one. Trident exists because it can be a linked device today, by reusing threema-desktop's backend. Once
libthreema supports multi-device, Trident will be obsolete, and I believe Threesea should then be the only Threema
client for Sailfish OS. Until then two separate apps make sense: they can try different ideas, in the UI and
elsewhere, and learn from each other.

## Install

Releases will be published on GitHub Releases and OpenRepos as an aarch64 RPM for Sailfish OS 5.2.x.

### Why not Jolla's Harbour store?

Trident runs in Sailfish's Sailjail sandbox, but Harbour's package rules rule it out:

- **Node.js (the main blocker).** Trident reuses threema-desktop's backend, which is written in TypeScript, by running
  it under a Node.js runtime that ships inside the package. The app starts Node as a separate program, along with
  Node's native add-ons for the encrypted database and key storage. Harbour allows exactly one program per app, the
  app's own binary, so a bundled Node can't pass. Avoiding it would mean rewriting the backend, and that backend is the
  reason Trident can be a linked device today.
- **Background service.** "Start when the phone starts" needs a systemd user service and package install scripts.
  Harbour allows neither.

Details and the full validator output are in
[`docs/decisions/0013-no-harbour.md`](docs/decisions/0013-no-harbour.md).

## How it works

Trident runs the backend from the open-source
[threema-desktop](https://github.com/threema-ch/threema-desktop) client unmodified under Node.js.
A Silica/QML user interface talks to it over a local JSON-RPC socket. See [`docs/PLAN.md`](docs/PLAN.md)
for the architecture.

## License

Trident is licensed under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0).
It includes code from threema-desktop, which is also AGPL-3.0. Every release comes with a full source
tarball that includes the vendored upstream code.

`app/qml/components/PinchZoomImage.qml` comes from [Whisperfish](https://github.com/whisperfish/whisperfish)
(AGPL-3.0-or-later; © Sander van Grieken, Mirian Margiani, Ruben De Smet), with small changes.
