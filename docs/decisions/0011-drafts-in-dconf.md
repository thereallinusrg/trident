# 0011 — Drafts in dconf

## Context

An unsent text should survive leaving a chat and restarting the app, per chat, like Whisperfish's drafts (PLAN §4
task 38). Upstream keeps drafts in its frontend's memory only.

## Decision

The app keeps each chat's draft in dconf with Nemo.Configuration, at `/apps/harbour-trident/drafts/<conversationId>`,
saved a second after typing stops. Not while editing a message: that text isn't a draft. "Delete chat" clears it.

## Evidence

- **Confirmed on the Jolla (2026-12-23, the user):** drafts are written from inside the sandbox and come back.

## Consequences

Drafts stay on this phone and aren't synced, like Desktop's. They aren't encrypted with the key storage.
