# 0012 — Groups through Desktop's view models, never their model stores

## Context

Found while testing #45: a group's model store handed to the bridge's thread kills the worker with `DataCloneError`
on the next change to the group (#51).

## Decision

The bridge never fetches a group's model store (`backend/src/bridge/receivers.ts`). Groups go through Desktop's group
detail view model, and their pictures through `model.groups.getProfilePicture`, which clone without error.

## Evidence

- **#45 / #51:** the crash came with the model store; the merged branch uses the view model only.
- **Confirmed on the Jolla (2026-12-23, the user):** creating, renaming and changing the members of a group while the
  app runs work, and a group's notification opens its chat.

## Consequences

A group's notification tag holds what only the model store knows, so the watcher finds a group's chat by the message
on its first notification (`watch/conversations.ts`).
