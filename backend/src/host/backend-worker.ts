// SPDX-License-Identifier: AGPL-3.0-only
// Worker thread entry: install the shims, then run upstream's Electron worker entry unchanged.
// Side-effect imports run in this order.
import './log-level';
import './worker-scope';
import './tls-pinning-setup';
import './aac-encoder';
import '~/worker/backend/electron/backend-worker';
