# bridge/ — app.ts replacement + JSON-RPC server

Spawns the backend worker, constructs `BackendController`, runs unlock/linking flows and exposes the
versioned JSON-RPC API defined in `../../rpc-schema/` (docs/PLAN.md §4 tasks 6–7).
