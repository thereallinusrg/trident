// SPDX-License-Identifier: AGPL-3.0-only
// Installs shim 4 (tls-pinning.ts) with the pins vite injects, before upstream's worker makes a connection.
import {CONSOLE_LOGGER, TagLogger} from '~/common/logging';

import {installTlsPinning} from './tls-pinning';

installTlsPinning(
    import.meta.env.TLS_CERTIFICATE_PINS,
    TagLogger.styled(CONSOLE_LOGGER, 'host', '').logger('tls-pinning'),
);
