// SPDX-License-Identifier: AGPL-3.0-only
// Shim 4: TLS SPKI pinning. Upstream does this in Electron main (electron/tls-cert-verifier.ts) for all
// of the worker's traffic; Node only does CA validation. Node's global `fetch` and `WebSocket` both
// use undici's global dispatcher, so pinning there covers both. tls-pinning-setup.ts installs it in the worker.
// No runtime imports but Node's and undici: test/tls-pinning.test.mjs loads this file directly (#54).
import {createHash, X509Certificate} from 'node:crypto';
import * as tls from 'node:tls';

import {Agent, setGlobalDispatcher} from 'undici';

import type {Logger} from '~/common/logging';

export interface Pin {
    readonly fqdn: string;
    readonly matchMode: 'exact' | 'include-subdomains';
    readonly spkis: readonly {readonly algorithm: string; readonly value: string}[];
}
type Pins = readonly Pin[];

/** Where Node's built-in undici (fetch, WebSocket) looks up the global dispatcher; the npm undici sets it. */
const GLOBAL_DISPATCHER = Symbol.for('undici.globalDispatcher.1');

/** Same matching as upstream: `exact`, or a leading `*` for one subdomain level. */
export function domainRegex(pin: Pin): RegExp {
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

export function installTlsPinning(pins: Pins | undefined, log: Logger): void {
    if (pins === undefined) {
        throw new Error('No TLS certificate pins configured; this is illegal in non-OnPrem builds');
    }
    const agent = new Agent({
        connect: {
            checkServerIdentity: (hostname, certificate) => checkPinnedServerIdentity(pins, hostname, certificate, log),
        },
    });
    setGlobalDispatcher(agent);
    // If a Node or undici update moved the global dispatcher, pinning would be off without a sound. Refuse to run.
    if ((globalThis as Record<symbol, unknown>)[GLOBAL_DISPATCHER] !== agent) {
        throw new Error("TLS pinning is not active: Node's fetch would not use the pinning dispatcher");
    }
}
