# rpc-schema/ — versioned JSON-RPC API

Source of truth for the API between `trident-backend` and the Silica app. Bump the version on any
breaking change and update `backend/` and `app/` in the same commit (docs/PLAN.md §4 task 7).

- `v1.md`: the protocol for people and for the Qt client.
- `v1.ts`: the same types for the TypeScript bridge. Keep both in sync.

## Additive or breaking

Additive, no version bump (add a line to the changelog at the end of `v1.md`):

- a new method or notification
- a new optional param
- a new field in a result or notification, or a new value of a string field that the app already treats as unknown

Breaking, bump `RPC_VERSION` in `v1.ts` and `RpcVersion` in `app/src/rpcclient.h`:

- a renamed or removed method, notification, param or field
- a param that becomes required, or a changed type or meaning
- a different error code for the same case

CI (`scripts/check-qml-rpc-fields.py`) fails when QML reads a field that `v1.ts` doesn't declare, or when the two
version numbers differ. It checks names only, not which type a field belongs to.

The bridge tests check every result and notification they see against `v1.ts` (`backend/test/schema.mjs`): unknown,
missing or mistyped fields fail the test.
