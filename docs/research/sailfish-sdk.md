# Sailfish SDK images and targets for Sailfish OS 5.2 aarch64

Research for issue #6. Checked on 2026-10-24. "Confirmed" means I read it from the primary source
(file listing, repo metadata, source code) or ran it. "Inferred" means I concluded it and did not test it.

## Answer

- **Jolla has not published an official 5.2 SDK target.** The newest official targets and tooling are
  **5.1.0.11** (`aarch64`, `armv7hl`, `i486`), shipped with Sailfish SDK **3.13.5**. `Sailfish_OS-latest-*`
  points to 5.1.0.11 (same md5). *Confirmed.*
- **A community 5.2 aarch64 image exists:** `docker.io/coderus/sailfishos-platform-sdk-aarch64:5.2.0.15`
  (pushed 2026-07-25). CODeRUS builds it with `mic` straight from Jolla's public 5.2.0.15 release repos.
  It does not use an official target tarball. *Confirmed.*
- **Sailfish 5.2 ships glibc 2.41, GCC/libstdc++ 13.4.0 and Qt 5.6.3** (aarch64). There is no Qt 6 and no
  Node.js package. *Confirmed from the release repos' metadata.*
- **Rootless podman:** the coderus image does not unpack with the default 65536 subuid range. It owns
  files as UID 500000, and its build user `mersdk` is UID 100000. With
  `--storage-opt overlay.ignore_chown_errors=true --user 0`, the sb2 aarch64 target compiles and runs code.
  A cleaner setup is a subuid range of 524288 or more. *Confirmed on this laptop.* Jolla does not support
  rootless setups.
- **GitHub Actions:** everyone uses the coderus images on `ubuntu-latest` with `docker run --privileged`,
  directly or through `coderus/github-sfos-build`. Whisperfish (GitLab) builds its own images `FROM` the
  coderus ones. *Confirmed.*

## 1. Official SDK: what exists

Source: <https://releases.sailfishos.org/sdk/> (nginx file listings).

| Item | Newest version | URL |
|---|---|---|
| SDK installer | 3.13.5 (2026-07-02) | `https://releases.sailfishos.org/sdk/installers/3.13.5/SailfishSDK-3.13.5-linux64-{online,offline}.run` |
| Platform SDK chroot | 5.1.0.11 | `https://releases.sailfishos.org/sdk/installers/3.13.5/Sailfish_OS-5.1.0.11-Platform_SDK_Chroot-i486.tar.bz2` (also `installers/latest/Jolla-latest-SailfishOS_Platform_SDK_Chroot-i486.tar.bz2`) |
| Tooling | 5.1.0.11 | `https://releases.sailfishos.org/sdk/targets/Sailfish_OS-5.1.0.11-Sailfish_SDK_Tooling-i486.tar.7z` |
| Target aarch64 | 5.1.0.11 (2026-06-18, 196 MB) | `https://releases.sailfishos.org/sdk/targets/Sailfish_OS-5.1.0.11-Sailfish_SDK_Target-aarch64.tar.7z` |
| Emulator | 5.1.0.11 | `https://releases.sailfishos.org/sdk/emulators/Sailfish_OS-5.1.0.11-Sailfish_SDK_Emulator.7z` |

- `/sdk/targets/` has aarch64 targets for 4.5.0.16, 4.5.0.18, 4.6.0.11, 4.6.0.13, 5.0.0.29, 5.0.0.55,
  5.0.0.62 and 5.1.0.11. Nothing with `5.2` or later. *Confirmed.*
- The naming pattern and the `sdk-assistant create` steps are in
  <https://docs.sailfishos.org/Tools/Platform_SDK/Target_Installation/>. The page says
  `sdk-assistant update <target>` updates a target together with its tooling.
- The Sailfish SDK 3.13 release notes say the targets match 5.1.0 "Pispala" and GCC moved to 13.4.0
  (<https://forum.sailfishos.org/t/release-notes-sailfish-sdk-3-13/30094>). I read this only through a
  search summary.
- **Why there is no 5.2 target yet (inferred):** in the 2026-07-20 release notes 5.2 is "only published
  to the Jolla Phone" (<https://forum.sailfishos.org/t/release-notes-finlayson-5-2-0-15-jolla-phone-only/30793>).
  Jolla normally publishes SDK targets when a release goes out to all devices.

### The release repos are public, which is what makes 5.2 targets possible

`https://releases.jolla.com/releases/<ver>/jolla/aarch64/repodata/repomd.xml` returns 200 for 5.1.0.11,
5.2.0.15, 5.2.0.17, 5.2.0.19, 5.2.0.20 and **5.3.0.10**. The `sdk/aarch64`, `features/<ver>/customers/jolla/aarch64`
and `jolla-apps/<ver>/aarch64` repos exist for 5.2.0.15 and 5.2.0.20 as well. Directory listings are turned
off (403), but the repodata can be read. *Confirmed.*

The newest 5.2 I found is **5.2.0.20**. I probed `.20` to `.40`. A 5.3.0.10 repo already exists.

## 2. Toolchain and library versions on the device

Read from `primary.xml.gz` of `releases.jolla.com/releases/<ver>/jolla/aarch64/` (binary packages, not `src`).
*Confirmed.*

| Package | 5.1.0.11 | 5.2.0.15 | 5.2.0.20 | 5.3.0.10 (next) |
|---|---|---|---|---|
| glibc | 2.41 | 2.41 | 2.41 | 2.41 |
| gcc / libgcc / libstdc++ | 13.4.0 | 13.4.0 | 13.4.0 | 13.5.0 |
| qt5-qtcore | 5.6.3 | 5.6.3 | 5.6.3 | 5.6.3 |
| qt5-qtdeclarative | 5.6.3 | 5.6.3 | 5.6.3 | 5.6.3 |
| sailfishsilica-qt5 | 1.2.154 | 1.2.156 | 1.2.157 | 1.3.23 |
| qt6-qtbase | none | none | none | none |
| openssl-libs | 3.5.6 | 3.5.7 | 3.5.7 | 3.5.9 |
| sqlcipher | 4.5.0 | 4.5.0 | 4.5.0 | 4.18.0 |
| sqlite | 3.50.4 | 3.50.4 | 3.50.4 | 3.53.3 |
| systemd | 238 | 238 | 238 | 238 |
| python3-base | 3.11.15 | 3.11.15 | 3.11.15 | 3.11.17 |
| nodejs | none | none | none | none |

What this means for Trident:
- **Official Node 22 linux-arm64 binaries:** Node's `BUILDING.md` (v22.x) needs glibc ≥ 2.28 and kernel ≥ 4.18
  on arm64 (<https://github.com/nodejs/node/blob/v22.x/BUILDING.md>). glibc 2.41 meets this with room to
  spare. *Confirmed on paper.* libstdc++ 13 is newer than what Node's RHEL 8 build toolchain links against,
  so the binary will likely load. *Inferred.* I have not checked the Jolla Phone's kernel version.
  Test it on the device.
- 5.1 and 5.2 ship the same glibc and GCC. **An addon built in the 5.1.0.11 target will load on 5.2.** *Inferred.*
  The 5.1.0.11 target is official. That makes it a valid fallback for the native-addons job.
- The app side is Qt 5.6 + Silica. Any Qt API newer than 5.6 is not available.
- Sailfish ships sqlcipher 4.5.0. Upstream bundles its own SQLCipher fork in `better-sqlcipher`, so we build ours
  and do not link to the system one. *Inferred.*

## 3. Community images

### CODeRUS (Docker Hub). The images everyone uses.

Source: <https://github.com/CODeRUS/docker-sailfishos-platform-sdk> and the Docker Hub API.

| Image | Tags (newest first) | Platform | Size (compressed) |
|---|---|---|---|
| `coderus/sailfishos-platform-sdk` (tooling + all 3 targets) | `5.2.0.15`, `latest`, `5.1.0.11`, `5.0.0.43`, `4.6.0.13`, … | linux/amd64 only | ~5.0 GB |
| `coderus/sailfishos-platform-sdk-aarch64` | `5.2.0.15`, `latest`, `5.1.0.11`, `5.0.0.43`, … | linux/amd64 only | ~3.2 GB |
| `coderus/sailfishos-platform-sdk-armv7hl`, `-i486` | same | amd64 | |
| `coderus/sailfishos-platform-sdk-base`, `-base-tooling` | same | amd64 | ~0.68 GB |

- **How the images are built** (`build-all.sh`, `target.ks`, `.github/workflows/build.yml`): a privileged `mic create fs`
  run inside `coderus/sailfishos-baseimage`, using the kickstart repos
  `releases.jolla.com/releases/@RELEASE@/{jolla,sdk,hotfixes}/@ARCH@/`, `features/@RELEASE@/customers/jolla/@ARCH@/` and
  `jolla-apps/@RELEASE@/@ARCH@/`. Next, `docker import` of the Platform SDK rootfs, then `sdk-assistant create
  SailfishOS-$RELEASE-$ARCH` for each target. The target name inside the image is **`SailfishOS-5.2.0.15-aarch64`**.
  The user is `mersdk`. *Confirmed from the source.*
- Because the build reads from the release repos, **we can build a 5.2.0.20 image ourselves**, or one for any later release.
  Clone the repo and run the same workflow with `RELEASE=5.2.0.20`. Alternatively, run `sdk-assistant update` /
  `ssu re 5.2.0.20` inside the 5.2.0.15 image. *Inferred, not run.*
- The images are amd64 only. aarch64 code runs through scratchbox2 and the qemu inside the tooling. A native arm64
  runner gains nothing.

### Others

- **Whisperfish / sailo-rs** (GitLab): `registry.gitlab.com/whisperfish/sailo-rs/rust-<arch>-<ver>`. This is
  `FROM coderus/sailfishos-platform-sdk-$SFOS_ARCH:$SFOS_VERSION` with Rust and devel packages added. CI pins
  `SFOS_VERSION: 5.2.0.15` and builds with kaniko
  (<https://gitlab.com/whisperfish/sailo-rs/-/blob/master/.gitlab-ci.yml>, `Dockerfile.rust`). Whisperfish itself
  still builds against 5.0.0.43. Its CI comments warn that build caches must be keyed per SDK image version,
  or host binaries fail with `GLIBC_x.y not found`. *Confirmed.*
- **domo141/podman-images-sailfish-sdk**: a podman version of the SDK from 2019. The author says it "bitrotted".
  Dead.
- I found no official Jolla container image. The SDK's Docker build engine is built locally by the installer.

## 4. GitHub Actions

- **`coderus/github-sfos-build`** (<https://github.com/CODeRUS/github-sfos-build>) is a composite action:
  `docker run --rm --privileged -v $GITHUB_WORKSPACE:/workspace coderus/sailfishos-platform-sdk:$RELEASE`, then
  `mb2 -t SailfishOS-$RELEASE-$ARCH build`, and the RPMs go to `$GITHUB_WORKSPACE/RPMS`. Use the `@sfos5` ref for
  releases ≥ 5.0.0. *Confirmed.*
- **Fernschreiber** (`Wunderfitz/harbour-fernschreiber/.github/workflows/main.yml`) uses
  `coderus/github-sfos-build@master` with `release: 5.1.0.11, arch: aarch64` on `ubuntu-latest`. Storeman, Talefish,
  ttrss, filecase and tidings use the same action. *Confirmed.*
- **Pitfalls:**
  - The images are 1–5 GB on Docker Hub. Storeman's notes cover rate limits and caching, and recommend
    re-hosting the image on GHCR
    (<https://github.com/storeman-developers/harbour-storeman-installer/blob/master/cache-docker-images_github-ci.md>).
  - CODeRUS's own workflow deletes `/usr/share/dotnet` and similar directories to free runner disk space.
- **Recommendation for Trident:** build our own `docker/Dockerfile.sfos` `FROM coderus/sailfishos-platform-sdk-aarch64:5.2.0.15`,
  pinned by digest. Add `nodejs`/`python3`/`make` as needed for node-gyp inside the target. Push it to `ghcr.io/thereallinusrg/…`
  and run it with `--privileged` (Docker on `ubuntu-24.04`). Do not call the action. It copies the whole workspace and
  only runs `mb2 build`.

## 5. Rootless podman (NixOS dev laptop)

I tested on this laptop with `nix shell nixpkgs#podman nixpkgs#fuse-overlayfs`, separate `--root`/`--runroot`,
and the default `/etc/subuid` (`linusrg:100000:65536`).

1. A plain `podman pull docker.io/coderus/sailfishos-platform-sdk-aarch64:5.2.0.15` **fails**:
   `potentially insufficient UIDs or GIDs available in user namespace (requested 500000:500000 for /home/appsupport-root)`.
   The Sailfish rootfs has an `appsupport-root` user with UID 500000. *Confirmed.*
2. Two ways around it:
   - Option (a): `--storage-opt overlay.ignore_chown_errors=true`, which squashes all file owners to one UID.
   - Option (b): a subuid/subgid range ≥ 500001. Domo141 used `524288`
     (<https://forum.sailfishos.org/t/is-it-possible-to-use-the-sdk-with-podman/23321>). On NixOS this means
     `users.users.linusrg.subUidRanges`/`subGidRanges`, then `podman system migrate`.

   **Results with option (a). Confirmed:**
   - Pull OK.
   - Starting the image as its default user `mersdk` fails with `crun: setgroups: Invalid argument`. `mersdk` is
     **UID/GID 100000**, which is outside a 65536 range.
   - `--user 0 -e HOME=/home/mersdk` works. sb2 needs `HOME` set to read `~/.scratchbox2`, and `sdk-assistant`
     refuses to run as root. As root, `sb2 -t SailfishOS-5.2.0.15-aarch64` does all of the following:
     - reports `aarch64`, glibc 2.41, libstdc++ 13.4.0, Qt 5.6.3 and Silica 1.2.156.
     - `gcc` is `aarch64-meego-linux-gnu-gcc 13.4.0`. It compiles a test program to an aarch64 ELF, which then
       **runs** under qemu.
     - `sb2 -m sdk-install -R zypper in make python3-base` installs into the target. Network and repos work.

     I did not run a full `mb2 build` this way.
   - **Use option (b) on the dev laptop.** It keeps `mersdk` and avoids running the tooling as root. Option (a)
     is a workaround that needs no system change.
   - The test leaves ~10 GB of image storage. I deleted it afterwards.
3. Jolla's position: the SDK installation docs say "Using Docker in rootless mode is not supported", and podman is
   not mentioned (<https://docs.sailfishos.org/Tools/Sailfish_SDK/Installation/>). The forum thread above
   (May–June 2025) has no working podman setup of the *official installer*. The coderus images are a different
   thing: they are a plain rootfs plus sb2.
4. The Platform SDK docs require sudo and a filesystem mounted without `nosuid`
   (<https://docs.sailfishos.org/Tools/Platform_SDK/Installation/>). Every CI user runs `--privileged`.

## 6. Jolla Phone (2026)

- Announced 2025-12-05. First batch shipped July 2026. MediaTek Dimensity 7100, 8 GB LPDDR4X RAM, 256 GB UFS 2.2
  storage plus microSD (<https://en.wikipedia.org/wiki/Jolla_(smartphone)>, secondary source).
- Wikipedia says it "ships with Sailfish OS 5.2.11" (probably means 5.2.0.11). The forum names 5.2.0.11 and .13 as
  early 5.2 builds. .13 was handed out at the launch event. 5.2.0.15 came out on 2026-07-20, Jolla Phone only.
  Jolla mentioned 5.2.0.17 in late August, and the repos now go up to 5.2.0.20.
- Device facts from the 5.2.0.15 release notes thread: root filesystem 9.6 GB, `/home` 219 GB. AppSupport moved to
  Android 15.
- CPU architecture: aarch64 (the release repos have an `aarch64` tree). The Dimensity 7100 is said to have Cortex-A78/A55
  cores (ARMv8.2-A). *Inferred, not checked.* The kernel version is unknown. Check `uname -r` on the device.

## Open items

- Kernel version on the Jolla Phone (Node needs ≥ 4.18).
- Whether CODeRUS will publish a 5.2.0.20 image, or Jolla an official 5.2 target. Watch `/sdk/targets/` and the
  Docker Hub tags.
