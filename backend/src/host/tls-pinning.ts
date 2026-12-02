// SPDX-License-Identifier: AGPL-3.0-only
// Shim 4: TLS SPKI pinning. Upstream does this in Electron main (electron/tls-cert-verifier.ts) for all
// of the worker's traffic; Node only does CA validation. Node's global `fetch` and `WebSocket` both
// use undici's global dispatcher, so pinning there covers both.
import {createHash, X509Certificate} from 'node:crypto';
import * as tls from 'node:tls';

import {Agent, setGlobalDispatcher} from 'undici';

import {CONSOLE_LOGGER, type Logger, TagLogger} from '~/common/logging';

type Pins = NonNullable<ImportMetaEnv['TLS_CERTIFICATE_PINS']>;

/** Same matching as upstream: `exact`, or a leading `*` for one subdomain level. */
function domainRegex(pin: Pins[number]): RegExp {
    const escapedFqdn = pin.fqdn.replaceAll('.', '\\.');
    return pin.matchMode === 'exact'
        ? new RegExp(`^${escapedFqdn}$`, 'u')
        : new RegExp(`^${escapedFqdn.replace('*', '[^\\.]*')}$`, 'u');
}

/** Returns an error to reject the connection, as `tls.checkServerIdentity` does. */
export function checkPinnedServerIdentity(
    pins: Pins,
    hostname: string,
    certificate: tls.PeerCertificate,
    log: Logger,
): Error | undefined {
    const error = tls.checkServerIdentity(hostname, certificate);
    if (error !== undefined) {
        return error;
    }
    for (const pin of pins) {
        if (!domainRegex(pin).test(hostname)) {
            continue;
        }
        const spki = new X509Certificate(certificate.raw).publicKey.export({type: 'spki', format: 'der'});
        const fingerprint = createHash('sha256').update(spki).digest('base64');
        if (pin.spkis.some(({value}) => value === fingerprint)) {
            log.debug(`Successfully validated certificate pin for ${hostname}`);
            return undefined;
        }
        log.error(`TLS certificate of ${hostname} rejected: fingerprint ${fingerprint} not pinned for ${pin.fqdn}`);
        return new Error(`Certificate pin mismatch for ${hostname}`);
    }
    // Like upstream: hosts without a pin only get the regular CA validation.
    log.info(`Not verifying unpinned domain: ${hostname}`);
    return undefined;
}

function installTlsPinning(pins: Pins | undefined, log: Logger): void {
    if (pins === undefined) {
        throw new Error('No TLS certificate pins configured; this is illegal in non-OnPrem builds');
    }
    setGlobalDispatcher(
        new Agent({
            connect: {
                checkServerIdentity: (hostname, certificate) =>
                    checkPinnedServerIdentity(pins, hostname, certificate, log),
            },
        }),
    );
}

installTlsPinning(
    import.meta.env.TLS_CERTIFICATE_PINS,
    TagLogger.styled(CONSOLE_LOGGER, 'host', '').logger('tls-pinning'),
);
