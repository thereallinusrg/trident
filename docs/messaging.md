# Messaging beyond text: media, reactions, app options

Detail for PLAN §4 tasks 13–34. Based on upstream `v2.0-beta66`; `ud/` = `upstream/threema-desktop/apps/desktop/src/`.
Whisperfish (`github.com/whisperfish/whisperfish`, `main`) is the reference for Silica chat UI.

## Decisions (2026-12-02)

| Question | Decision |
|---|---|
| RPC versioning | Bump to **v1** once (task 13). After that only additive changes within v1, listed in a changelog in `v1.md`. A rename or removed field means v2. |
| Media at rest | Decrypted thumbnails and media may sit in `~/.cache/ch.linusrg/trident/` (mode 0600) while the app runs; purged on backend start and app exit, LRU-capped. |
| Sending locations | Skipped for now (#36). Received locations are shown. |
| Voice messages | Recording skipped for now (#37). Received ones play. |
| Videos that can't be repackaged | Sent as files for now (#38). |
| Auto-download | Upstream's default: on, up to the size limit. |
| Reaction quick row | 👍 and 👎; everything else under "More…". |
| Whisperfish QML | May be copied and adapted (AGPL-3.0-or-later files). Keep their `SPDX-FileCopyrightText` lines, mark the file `AGPL-3.0-or-later` and modified, credit them in About. |
| Relink keeping messages | Not now. "Remove this device" (unlink) is enough. |
| Add contact by QR | Later (#39). |
| Message actions (2026-12-02) | First priority: React, Quote, Copy; then Forward (moved up from "Later"), Edit/Delete, Details. |

## Findings that shape the work

1. **Media files are encrypted on disk** (`ud/common/node/file-storage/system-file-storage.ts`, AES-256-GCM, 1 MiB
   chunks). Bytes only come out through `controller.blob()` / `controller.thumbnailBlob()`
   (`ud/common/model/types/message/common.ts`), which also start a download if the file isn't local yet.
2. **The backend already downloads**: the thumbnail on receipt, and the full file when the `autoDownload` media
   setting allows (`ud/common/network/protocol/task/common/conversation-message.ts:81-110`).
3. **Sending goes through `ConversationViewModelController.sendMessage({type:'files'|'poll'|'text'})`**
   (`ud/common/viewmodel/conversation/main/controller/index.ts`). It builds fragments, IDs and keys and runs
   transcoding. Reach it with `backend.viewModel.conversation(receiverLookup).viewModelController`. Image scaling and
   thumbnails are done by upstream's UI (`ud/app/ui/modal/media-message/index.ts:103-200`): images ≤2000 px at
   quality 0.85, GIF/WebP untouched; thumbnails ≤512 px at 0.8 JPEG (PNG stays PNG); limit 100 MiB. Trident redoes
   this in Qt (`docs/decisions/0007`).
4. **Video/audio transcoding uses mediabunny** (`ud/common/utils/video.ts`). Plain Node has no WebCodecs; H.264/AAC MP4
   may repackage, everything else falls back to "file" (task 26 spike, #38).
5. **Locations arrive as text**: `📍 _Location:_ <label>\nhttps://www.openstreetmap.org/?mlat=…&mlon=…`
   (`ud/common/network/protocol/task/common/location.ts:76`). No outgoing type (#36).
6. **Reactions**: views carry `reactions: {reaction, senderIdentity, reactionAt}[]`; controllers have
   `addReaction.fromLocal` / `withdrawReaction.fromLocal`. The backend maps 👍/👎 to legacy ack/dec for contacts
   without emoji-reaction support; the UI-only rule is "withdraw the opposite thumb first".
7. **Edits/deletes**: `editMessage.fromLocal` (outbound only); delete for everyone =
   `markMessageAsDeleted.fromLocal`, for me = `removeMessage.direct`. The 6-hour limit lives only in upstream's UI
   (`ud/common/network/protocol/constants.ts:54-55`, `RegularMessage.svelte:230-242`), so the bridge copies it.
8. **Quotes**: `quotedMessageId` on text messages, resolved with `conversation.controller.getMessage(id)`.
9. **Polls**: `ud/common/model/types/message/poll.ts`; vote `pollVote.fromLocal`; close `sendPollCloseMessage`.
10. **Contacts/groups**: `backend.viewModel.receiverList().viewModelController` has `lookupContact`, `createContact`,
    `createGroup`, `forwardMessage`. Group detail: `edit`, `removeMember`, `leave`, `disband`, `delete`.
11. **Remove this device**: upstream calls `backend.connectionManager.selfKickFromMediator()`, then deletes the
    profile (`DeleteProfileModal.svelte`).
12. **Paging**: `ConversationController.getMessagesWithSurroundingMessages` and `lastModificationStore`
    (`ud/common/model/types/conversation.ts`) replace v0's "load all, then slice".

## Message types

| Type | Bytes to the app | Display (Whisperfish pattern) | Sending |
|---|---|---|---|
| Image | `media.fetch` → decrypted file in the cache | thumbnail with placeholder from `dimensions`, download state (`qml/components/attachment/AttachmentThumbnail.qml`); viewer `qml/pages/ViewImagePage.qml` + `qml/components/PinchZoomImage.qml`; stickers without bubble | Qt: `QImageReader` auto-orientation, ≤2000 px at 0.85, thumbnail ≤512 px; `messages.sendFiles` |
| GIF | full file needed | static thumbnail, then `AnimatedImage` on the file (no image provider support) | original bytes; first-frame thumbnail |
| Video | thumbnail, file on tap | play icon + duration; `qml/pages/ViewVideoPage.qml` | picker; thumbnail frame (task 24 spike); upstream path, file fallback (#38) |
| Audio / voice | file | inline player (`qml/components/attachment/AttachmentItemAudio.qml`) | audio files via picker only (#37) |
| File | file | icon, name, size, state (`AttachmentItemFile.qml`); save to Downloads / open | any file, `sendAsFile: true` |
| Location | none (text) | bridge parses into `{lat, lon, label}`; card opens `geo:` or the OSM link; no map tiles | not now (#36) |
| Poll | inline | choices, counts (per `displayMode`), own choices, closed state; reference `ud/app/ui/components/partials/poll/` | create page, vote, close |
| Deleted | none | "Message deleted" | none |

Sailjail permissions to add (check names in `/etc/sailjail/permissions/` on the Jolla first): `Videos`, `Music`,
`MediaIndexing` (gallery pickers), `Audio`. Not now: `Microphone` (#37), `Location` (#36).

## Reactions, quotes, edits, deletes

| Feature | Show | Act | Rule copied from upstream's UI |
|---|---|---|---|
| Reactions | grouped row under the bubble, own highlighted (Whisperfish `qml/delegates/MessageDelegate.qml`, `src/model/grouped_reactions.rs`) | ContextMenu with 👍 👎 and "More…" (any single emoji) (`qml/components/message/ReactionButton.qml`) | single emoji only; without emoji support only 👍/👎, withdraw the opposite thumb first |
| Quote / reply | preview above the text, tap jumps (`QuotedMessagePreview.qml`) | "Reply" or swipe; `messages.sendText {quotedMessageId}` | resolve into `{id, senderIdentity, type, text}` or `'not-found'` |
| Edit | "edited", history in details | "Edit" fills the compose field | outbound, sent, not audio/poll, not in a left group, < 6 h (unlimited in notes) |
| Delete | placeholder | dialog "for me" / "for everyone" with remorse timer | for everyone: outbound, sent, supported, < 6 h |
| Details | page with timestamps, edit history, reactions with names (`qml/pages/MessageInfoPage.qml`) | — | — |

## App options

Upstream options not listed are **not applicable** on Sailfish: calls, themes, language, enter-to-send, spellcheck,
screenshot protection, app lock (our unlock covers it), Work/OnPrem, distribution lists, debug panel, updater, copy
image, text selection.

| Where | Next (tasks 29–34) | Later |
|---|---|---|
| Chat list pull-down | New chat (contact picker), New contact by ID, New group, Contacts, Settings | Search, archived chats |
| Chat list item ContextMenu | Pin/unpin, empty chat, delete chat, delete left group | Archive |
| Conversation | details as attached page, attach buttons, create poll, empty chat, pin | — |
| Message ContextMenu | React, Quote, Copy text, Forward, Edit, Delete, Details, Save | copy link |
| Contact details | ID, name, verification (read-only) | edit names, per-contact receipts/typing, block, notifications |
| Group details | members, rename, edit members, remove member, leave, dissolve, delete | group picture |
| Settings | Profile (ID), Media (auto-download), Security (change password + Secrets copy, forget saved password), Devices (**Remove this device**), About (version, licenses, source link, credits) | nickname, profile picture, privacy settings, device name, logs |

## RPC v1

`RpcClient` refuses any other version (`app/src/rpcclient.cpp`), so the new message shape is one bump.

```
Message = {
  id, conversationId, direction, type: 'text'|'file'|'image'|'video'|'audio'|'poll'|'deleted',
  text?, senderIdentity?, senderName?, createdAt, status?,
  editedAt?, deletedAt?, history?: [{editedAt, text}],
  quote?: {id, senderIdentity?, type, text?} | 'not-found',
  reactions: [{emoji, senderIdentity, at}],
  file?: {mediaType, name?, size, width?, height?, duration?, animated?, sticker?, hasThumbnail,
          state: 'unsynced'|'syncing'|'synced'|'failed', transfer?: 'upload'|'download', failureReason?},
  location?: {lat, lon, label?},
  poll?: {pollId, creatorIdentity, description, state: 'open'|'closed', multiple, announce, showResults,
          choices: [{id, description, total?, votes: [{identity, selected}]}]},
  can: {edit, deleteForEveryone, react: 'emoji'|'legacy'|'none'},
}
Conversation += {pinned, archived, features: {emojiReactions, edits, deletes, polls}, group?: {isLeft, isCreator}}
Contact = {identity, name, firstName?, lastName?, nickname?, verification, acquaintance, blocked}
```

| Area | Methods |
|---|---|
| Conversations | `conversations.open/close {id}` (subscribe to the paged window), `markRead`, `update {pinned?, archived?}`, `clear`, `delete`, `forContact {identity}` |
| Messages | `messages.page`, `get`, `sendText {quotedMessageId?}`, `sendFiles {files: [{path, mediaType, fileName, caption?, sendAsFile?, thumbnailPath?, width?, height?, duration?}]}`, `sendPoll`, `react {emoji, withdraw?}`, `edit`, `delete {forEveryone}`, `vote`, `closePoll` |
| Media | `media.fetch {conversationId, messageId, part: 'thumbnail'\|'file'}` → `{path, mediaType}` (error −32004 "media unavailable"). Saving to Downloads is done by the app (`MediaFetcher::save` copies the cached file), no RPC |
| Contacts / groups | `contacts.list`, `lookup`, `add`; `groups.get`, `create`, `rename`, `setMembers`, `leave`, `disband`, `delete` |
| Profile / settings / device | `profile.get`, `settings.get/update` (whitelisted fields), `keyStorage.changePassword`, `device.unlink` |
| Notifications | `messages.events` (last message of any conversation, plus any message in an open one), `messages.removed`, `conversations.events`, `conversations.removed`, `contacts.events`, `contacts.removed` |

Cache: the app passes `~/.cache/ch.linusrg/trident/` as a third backend argument; `media/` for fetched files,
`outbox/` for files to send (deleted after sending). `sendFiles` accepts only paths below `$HOME` and checks the
100 MiB and caption limits.

Keeping the bridge thin: split `session.ts` into `bridge/dto/*` (mapping) and `bridge/methods/*` (one upstream call
each); map from model views, not the Svelte-shaped viewmodel stores; mark every rule copied from upstream's UI with
`// mirrors ud/app/ui/…`, unit-test it and add it to the upstream-bump checklist. **Zero upstream patches.**

## App side

- **`MessageModel`** (C++ `QAbstractListModel`, one per open conversation) with `QVariantMap` roles for `file`,
  `reactions`, `quote`, `poll`; replaces the QML `ListModel` (Whisperfish: `src/model/messages.rs`).
- **One `MessageDelegate.qml`** with Loaders for quote, body by type, reactions (Whisperfish
  `qml/delegates/MessageDelegate.qml`, `qml/components/message/AttachmentsLoader.qml`).
- **`MediaTools`** (C++, `QtConcurrent`): `prepareImage`, `probeVideo`.
- **Pickers**: `Sailfish.Pickers` `MultiContentPickerDialog` (Whisperfish `qml/components/ChatTextInput.qml`).

### D-Bus interface (notification actions, #66)

The app owns `ch.linusrg.trident` on the session bus (Sailjail allows `<OrganizationName>.<ApplicationName>`) and
exports `/ch/linusrg/trident`, interface `ch.linusrg.trident`, for the actions lipstick runs from our notifications
(`app/src/notificationactions.cpp`):

| Method | Does |
|---|---|
| `openConversation(s conversationId)` | brings the app up with that chat open |
| `markRead(s conversationId)` | `conversations.markRead` (no longer used by the notifications, see below) |
| `reply(s conversationId, s text)` | `messages.sendText`, then `conversations.markRead` |

Any unsandboxed process on the session bus can call these (as with Whisperfish). So `markRead` and `reply` act only
on a conversation whose notification the app currently shows, once per notification; `reply` ignores empty text and
text over 6000 bytes; anything else is logged and dropped. Accepting calls only from lipstick's bus name doesn't work:
on the Jolla each action came from a new, short-lived bus name (`:1.190`, `:1.191`, 2026-12-10).

An action whose D-Bus service is the app's own makes lipstick show the app as launching: a tile in the switcher that
waits ~15 s for a window (lipstick matches the service to the `.desktop`'s app, `LauncherModel::itemForService`). Open
brings up the window, so it doesn't matter there. Mark as read has no D-Bus target: lipstick only emits
`ActionInvoked`, which the notification receives (`Notification.actionInvoked`), so no tile and no D-Bus call. Reply
needs D-Bus: without a target lipstick drops the typed text (`inputActionInvoked` never came), so it still shows the
tile. Sailjail lets the app own only `ch.linusrg.trident` and Silica's `org.sailfishos.coveraction.*`.

## Risks

1. Memory/CPU: up to 100 MiB through the worker endpoint, encrypted, maybe transcoded in Node. Measure in tasks 25–26;
   consider a lower limit.
2. Mediabunny without WebCodecs: videos may all go out as files (#38).
3. Decrypted media in the cache weakens encryption at rest (accepted; purge + 0600).
4. Rules copied from upstream's UI drift; re-check `mirrors` markers on every upstream bump.
5. Qt 5.6: no image provider for `AnimatedImage`; WebP/AVIF need `qt5-qtimageformats`; video frames depend on the
   hardware decoder.
6. Emoji rendering in Sailfish 5.2's font; otherwise bundle Twemoji (CC-BY-4.0).
7. Long conversations: subscribe only to the paged window, unsubscribe on `close`, drop `_retained` references.
