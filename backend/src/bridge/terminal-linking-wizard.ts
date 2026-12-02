// SPDX-License-Identifier: AGPL-3.0-only
// Spike stand-in for upstream's LinkingWizard.svelte: drives the linking state machine from the terminal.
import * as path from 'node:path';

import type {ResolvablePromise} from '@threema/ts-utils/promise/resolvable-promise';
import * as qrcode from 'qrcode';

import {EMOJI_LIST} from '~/app/ui/linking/emoji-list';
import type {LinkingState} from '~/common/dom/backend';
import type {Logger} from '~/common/logging';
import type {ReusablePromise} from '~/common/utils/promise';
import type {ReadableStore} from '~/common/utils/store';

/** The three emojis the primary device shows to confirm the rendezvous path (ConfirmEmoji.svelte). */
function rphEmojis(rph: Iterable<number>): string {
    return [...rph]
        .slice(0, 3)
        .map((byte) => (EMOJI_LIST[byte % EMOJI_LIST.length] ?? []).map((cp) => String.fromCodePoint(parseInt(cp, 16))).join(''))
        .join('  ');
}

export function createTerminalLinkingWizard(profileDir: string, password: string, log: Logger) {
    return async (
        linkingState: ReadableStore<LinkingState>,
        userPassword: ResolvablePromise<string>,
        shouldStorePassword: ResolvablePromise<boolean>,
        _oldProfilePassword: ReusablePromise<string | undefined>,
        continueWithoutRestoring: ResolvablePromise<void>,
    ): Promise<void> => {
        linkingState.subscribe((state) => {
            log.info(`Linking state: ${state.state}`);
            switch (state.state) {
                case 'waiting-for-handshake': {
                    const qrPath = path.join(profileDir, 'linking-qr.png');
                    void qrcode.toFile(qrPath, state.joinUri);
                    void qrcode.toString(state.joinUri, {type: 'terminal', small: true}).then((qr) => {
                        console.log(`\n${qr}`);
                        log.info(`Scan with the primary device (also saved as ${qrPath})`);
                    });
                    break;
                }
                case 'nominated':
                    log.info(`Check that the primary device shows: ${rphEmojis(state.rph)}`);
                    break;
                case 'syncing':
                    log.info(`Syncing phase: ${state.phase}`);
                    break;
                case 'waiting-for-password':
                    shouldStorePassword.resolve(false);
                    userPassword.resolve(password);
                    break;
                case 'waiting-for-old-profile-password':
                case 'restoration-identity-mismatch':
                    continueWithoutRestoring.resolve();
                    break;
                case 'error':
                    log.error(`Linking failed (${state.type}): ${state.message}`);
                    break;
                default:
                    break;
            }
        });
        await Promise.resolve();
    };
}
