# 0009 — Out of scope: calls

## Context

Threema has 1:1 and group calls. Upstream's group calls go through a `webRtcEndpoint` to its Chromium frontend; the
worker itself calls no WebRTC (#8).

## Decision

1:1 and group calls are out of scope: they need Chromium's WebRTC, which neither Node nor Qt 5.6 on Sailfish has.

## Consequences

Nothing places or answers calls. (Voice messages were listed here at first; they work, 0008.)
