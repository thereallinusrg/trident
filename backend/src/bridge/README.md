# bridge/ — app.ts replacement + JSON-RPC server

Spawns the backend worker, constructs upstream's `BackendController`, runs the unlock and linking flows and
serves the versioned JSON-RPC API defined in `../../rpc-schema/` (docs/PLAN.md §4 tasks 6–7).

- `session.ts`: worker + `BackendController` lifecycle, state machine and the RPC v1 methods.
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
