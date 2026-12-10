# 0006 — No C++ or RPC callback into a page that may be gone

## Context

Found with the unlock flow (#13) on the Jolla: in Qt 5.6, a C++ or RPC callback into a page that was destroyed
meanwhile can quit the app.

## Decision

Callbacks never go into pages. Flows that outlive a page live in the window (the unlock flow), and the C++ models
(`MessageModel`, `RpcListModel`, `MediaFetcher`) make the calls themselves and report back by signals: a native,
guarded callback finds no page to call into when the page is gone.

## Consequences

QML pages call model methods and react to signals or properties; they don't pass JavaScript callbacks to RPC calls
that may answer after the page closed.
