// SPDX-License-Identifier: AGPL-3.0-only
// Worker thread entry: install the shims, then run upstream's Electron worker entry unchanged.
import './worker-scope';
import '~/worker/backend/electron/backend-worker';
