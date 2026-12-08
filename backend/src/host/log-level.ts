// SPDX-License-Identifier: AGPL-3.0-only
// The backend's output goes to the app's, and from there to the journal. Upstream logs identities, message IDs and
// protocol details at debug and trace level (#68), so those are dropped unless TRIDENT_DEBUG=1. Imported first by
// both entries (index.ts, backend-worker.ts); worker threads see the same environment.
if (process.env.TRIDENT_DEBUG !== '1') {
    console.debug = () => {};
    console.trace = () => {};
}
