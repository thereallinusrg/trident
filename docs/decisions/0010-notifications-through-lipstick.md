# 0010 — Notifications: upstream decides, Nemo shows, the app owns its D-Bus name

## Context

Upstream's NotificationService decides which messages notify (mute, mention-only groups, private chats without
text), but its notification creator is Electron's. Trident needs Sailfish notifications with Reply and Mark as read,
and the actions have to reach a sandboxed app (PLAN §4 task 37, #30).

## Decision

- The bridge replaces upstream's stubbed creator (`backend/src/bridge/notification-creator.ts`) and forwards
  `notifications.events`; the app shows them with Nemo.Notifications, one per chat, and closes a chat's notification
  when its unread count reaches 0 (also when another device read it, DESK-255).
- The actions call the app on its own D-Bus name `ch.linusrg.trident` (`OrganizationName.ApplicationName`), which
  sailjail lets it own, as Whisperfish does. Reply's typed text comes as the action's last argument
  (`reply(conversationId, text)`). A group's notification finds its chat by the message ID.
- Sound, LED and banner come from Trident's categories in `/usr/share/lipstick/notificationcategories/`.

## Evidence

- **Confirmed on the Jolla (2026-12-23, the user):** notifications arrive, Reply and Mark as read work, and a group's
  notification opens its chat. This settles the four notification assumptions PLAN §6 listed.

## Consequences

Notifications depend on the app running: in the background (0004) or with its window open.
