# rpc-schema/ — versioned JSON-RPC API

Source of truth for the API between `trident-backend` and the Silica app. Bump the version on any
breaking change and update `backend/` and `app/` in the same commit (docs/PLAN.md §4 task 7).

- `v1.md`: the protocol for people and for the Qt client.
- `v1.ts`: the same types for the TypeScript bridge. Keep both in sync.
