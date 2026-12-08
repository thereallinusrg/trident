# bridge/ — app.ts replacement + JSON-RPC server

Spawns the backend worker, constructs upstream's `BackendController`, runs the unlock and linking flows and
serves the versioned JSON-RPC API defined in `../../rpc-schema/` (docs/PLAN.md §4 tasks 6–7).

- `session.ts`: worker + `BackendController` lifecycle, state machine, linking and unlock; assembles the handlers.
- `context.ts`: `SessionContext`, what the modules below get instead of the session (backend, notify, media cache,
  log, open conversations), plus the store types and lookups they share.
- `methods/`: one file per RPC namespace (`conversations`, `messages`, `contacts`, `groups`, `device`, `settings`,
  `media`; forwarding in `forward.ts`), each with its valita schemas and a `…Handlers(ctx)` for `session.ts`.
  `RpcHandlers` stays the one registry, so a method missing anywhere fails the typecheck.
- `dto/`: upstream's models as RPC v1 objects: conversation (and avatar), message (and quote), contact, text display.
- `watch/`: subscriptions. `conversations.ts` follows every conversation and its last message (and holds the remote
  stores, see the comment there); `open-conversations.ts` follows the messages in Desktop's message window of the open ones (`message-window.ts`, #57).
- `media-cache.ts`: decrypted media for `media.fetch`, emptied on start and exit, LRU-capped.
- `rpc-server.ts`: JSON-RPC 2.0 over a Unix socket, one JSON object per line.
- `stub-services.ts`: logged no-op app-side services (see `../host/README.md`, shim 5).

Run it, and talk to it with the test client (in `build/apps/trident-backend/`, after the build):

```sh
node dist/index.cjs <profile-dir> [socket-path]          # socket default: <profile-dir>/trident.sock
node tools/rpc-client.mjs <socket> --watch               # notifications; renders the linking QR code
node tools/rpc-client.mjs <socket> linking.start
node tools/rpc-client.mjs <socket> unlock '{"password":"…"}'
node tools/rpc-client.mjs <socket> conversations.list
node tools/rpc-client.mjs <socket> messages.sendText '{"conversationId":"1","text":"Hi"}'
node tools/rpc-client.mjs <socket> messages.react '{"conversationId":"1","messageId":"…","emoji":"👍"}'
```

Two things to know about upstream's endpoint layer:

- Properties of a remote controller must be read with `await` (`await controller.uid`). Used synchronously
  they are proxies, and a failed lookup throws inside a `MessagePort` listener, which ends the process.
- Remote stores are released (and their subscriptions end) when this thread garbage-collects them. Keep
  every store you subscribe to referenced (`BridgeSession._retained`).
