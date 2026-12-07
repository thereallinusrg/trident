# Are unofficial clients allowed under Threema's terms of service?

Research for issue #3. Sources read on 2026-10-24. Upstream pin: threema-desktop `v2.0-beta66`
(`93a6615`). This is not legal advice.

## Verdict: go with conditions

- **Allowed now:** building Trident and using it for **testing** with your own valid, paid Threema ID.
- **Not allowed without Threema's approval:** shipping Trident for everyday ("operational") use.
  The terms say operational use needs a client that Threema has approved. Trident is not approved.
- So before a public release on OpenRepos, we need **written approval from Threema**
  (opensource@threema.ch). Without it, a public release puts users' Threema IDs at risk: Threema may
  suspend an ID "without notice" (§6.3).

## What the terms say

Source: *Terms and Conditions of Use of the Threema Server Service*, dated March 23, 2022.
EN: <https://threema.com/en/tos> (threema.ch/en/tos redirects here). DE: <https://threema.com/de/tos>.

| § | English text (verbatim) | German text (verbatim, where it differs) |
|---|---|---|
| 2.1 | "…communicate with each other using API, desktop or mobile applications provided by THREEMA or a third-party provider explicitly approved by THREEMA (each of these is hereinafter called a "THREEMA-Client")" | — |
| 4.1 | "Users may use the Service for operational or test purposes ("Permitted Use")." | — |
| 4.2 | "For "Operational Use", Users must use an approved THREEMA-Client and possess a valid Authorisation (Section 3)." | "Die Nutzung muss über einen **offiziellen** THREEMA-Client erfolgen, bezogen über einen **genehmigten Distributionskanal** (z. B. Google Play, Apple App Store, Threema Shop)…" |
| 4.3 | "For "Test Purposes", Users may use modified Clients based on THREEMA's open source, subject to having Operational Use rights and complying with license terms." | "Hier darf ein **selbst kompilierter und/oder modifizierter** THREEMA-Client verwendet werden, sofern er auf veröffentlichtem Quellcode basiert. Dies setzt operative Nutzungsberechtigung (Ziff. 4.2) und Einhaltung der Lizenzbedingungen voraus." |
| 5.5 | Prohibited: "Automated access without using official APIs"; "Circumventing or interfering with security" | "Automatisierter Zugriff (Bots, Scripts, etc.)"; "Umgehung von Sicherheitsmaßnahmen" |
| 6.3 | "THREEMA may suspend or revoke Authorisation without notice for operational, legal, or violation reasons." | — |
| 7.1 | "THREEMA holds all rights to Service-related information, content, and features ("THREEMA-Content"). Use without prior consent is prohibited." | — |
| 11.4 | Swiss law, courts of Zurich. | — |

What this means for Trident:

1. **Third-party clients are allowed, but only with approval.** §2.1 counts a client as a
   THREEMA-Client only if it comes from Threema or from "a third-party provider explicitly approved
   by THREEMA". Trident has no such approval.
2. **Everyday use needs an approved client (§4.2).** The German text is stricter: it requires an
   *official* client from an *approved distribution channel*. OpenRepos is neither. The two
   versions do not say the same thing, and the terms do not say which language prevails. Threema is
   a Swiss company and the governing law is Swiss, so plan for the stricter German reading.
3. **Testing is explicitly allowed (§4.3).** A self-compiled or modified client built from
   Threema's published source may be used for test purposes. The user must already have operational
   rights (a valid, paid ID) and must follow the license (AGPL-3.0). This covers developing Trident
   and testing it on the Jolla.
4. **§5.5 "automated access" is about bots and scripts** (the German text says so). A client that a
   person operates is not that. Our backend must still not look like a bot: no scripted
   mass-sending, and it must keep upstream's rate limiting and reconnect delays.
5. **Users carry the risk (§6.3, §9.3).** Threema can revoke an ID without notice. A user whose ID
   is revoked loses it on all their devices, including the primary phone.

## The EULA does not limit the AGPL source

The EULA (<https://threema.com/en/eula>) §4.2 forbids modifying or making derivative works of "the
Application". It covers the app binary that people buy from an app store ("licensed, not sold",
§3.5). The source code in the threema-desktop repo is under plain AGPL-3.0, and `LICENSE.txt`
adds no extra terms. AGPL §10 forbids adding further restrictions to the source license. So the
EULA does not stop us from forking the source. What limits us is the **server terms** above.

## Threema's own statements on self-compiled apps

- threema-desktop `README.md`, "License" section (same text in the threema-android and threema-ios
  READMEs): "If you have questions about the use of self-compiled apps or the license in general,
  feel free to contact us [opensource@threema.ch]. We are publishing the source code in good faith,
  with transparency being the main goal. By having users pay for the development of the app…"
  <https://github.com/threema-ch/threema-desktop/blob/main/README.md#license>
- Threema open-source page: "even though they may be compiled and modified freely, the Threema apps
  are still paid apps. An anonymous license check prevents the creation of Threema IDs on
  self-compiled apps. If you would like to use a self-compiled app, please restore the backup of an
  existing Threema ID." <https://threema.com/en/why-threema/open-source>
- Android and iOS READMEs: "Note that the ID creation endpoint is monitored for abuse."
  <https://github.com/threema-ch/threema-android>, <https://github.com/threema-ch/threema-ios>
- Desktop open-source announcement (2024-12-19) says nothing about third-party use.
  <https://threema.com/en/blog/threema-desktop-open-source>
- I found **no** public statement from Threema that approves or forbids specific third-party
  clients. Community clients exist (openMittsu, o3, Electron wrappers of Threema Web), and none of
  them says it has Threema's approval. Unofficial packages, such as the community Flatpak on
  Flathub, say they are "not verified by, affiliated with, or supported by" Threema.

So Threema's stated intent is "self-compile freely, but pay for the ID, and talk to us". A
**linked-device-only** client fits this well. Trident cannot create IDs and depends on a paid
primary app. It neither bypasses the license check nor takes revenue from Threema.

## Trademark

- The AGPL grants no trademark rights. AGPL §7(e) lets a licensor decline them. EULA §5.1 says
  "trademarks … are … the sole and exclusive property of THREEMA". ToS §7.1 covers
  "Service-related … features".
- No separate Threema trademark or brand-use policy was found on threema.com.
- This supports PLAN.md §3: use our own name, icon and app ID, and do not use the Threema name or
  logo. We may describe compatibility in plain words, e.g. "an unofficial client for Threema
  multi-device; not affiliated with Threema AG".

## ClientInfo and what upstream sends to the server

Upstream identifies itself as the official desktop app in three places:

| What | Where (upstream, v2.0-beta66) | Value |
|---|---|---|
| CSP `client-info` handshake extension | `apps/desktop/src/common/dom/utils/browser.ts` `makeCspClientInfo()` | `` `${version};Q;${locale};${browser};${browserVersion};${osName};${osArchitecture}` `` (`Q` = desktop) |
| HTTPS `user-agent` header (directory, blob, SFU, work, safe, update) | `apps/desktop/src/common/config.ts` | `` `Threema Desktop/${BUILD_VERSION} (${variant}, ${target})` `` |
| libthreema `ClientInfo` → d2d `DeviceInfo` and user agent | `packages/libthreema-wasm/libs/libthreema/lib/src/common/mod.rs`, `apps/desktop/src/common/network/protocol/task/libthreema/utils.ts` | closed enum `Android \| Ios \| Desktop \| Libthreema`; `Desktop` gives `platform = Desktop` and user agent `Threema Desktop/<v>` |

- The renderer, OS and version fields come from runtime and build values, so Trident can set them
  without patching upstream: `browser = "Trident"`, `os = "sailfish"`, our own version. Those
  values then show up in the CSP client-info string and in the d2d `platform_details` ("Trident
  x.y (sailfish)"). The primary phone shows `platform_details` in its list of linked devices.
- The platform code `Q` and the `Threema Desktop/` user agent are hard-coded in upstream. To change
  them we need a patch in `patches/`. There is no "third-party" value in the libthreema `ClientInfo`
  enum; the closest is `Libthreema` (platform `Unspecified`, code `L`).
- Changing `Q` or the user agent could change how the server treats us, for example version gating
  or feature flags. Whether to do it is a question to put to Threema, not a decision to make alone.
  The honest minimum, which needs no patch: every field we control says "Trident". Ask Threema
  whether they also want a distinct user agent or platform code.

## What Trident must do

1. **Before any public release, email opensource@threema.ch** and ask for explicit approval as a
   third-party client under ToS §2.1/§4.2. Describe Trident: linked device only, no ID creation,
   AGPL, source tarball shipped, own branding. Ask how it should identify itself (user agent and
   platform code). Keep the reply in the repo. Until approval arrives, describe releases as
   "for testing (§4.3)".
2. **No Threema name or logo** in the app name, icon, app ID or OpenRepos listing. Use a plain
   "unofficial, not affiliated with Threema AG" note.
3. **Identify as Trident** in every field we control (renderer name, OS name, version, device
   label). Decide with Threema whether to patch the `Q` code and the `Threema Desktop/` user agent.
4. **Keep the linked-device-only design.** Do not add ID creation, do not bypass the license check,
   and do not change upstream's rate limits or reconnect delays (§5.5).
5. **Comply with the AGPL**: keep copyright notices and ship the complete source, including the
   subtree. We already plan this.
6. **Warn users in the app and in the README**: Trident is unofficial, and Threema may suspend
   their ID (§6.3).
7. **Watch the terms.** Threema may change them without notice (§11.3), and the current version is
   from 2022. Re-check <https://threema.com/en/tos> and `/de/tos` before each release.
