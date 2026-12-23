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
