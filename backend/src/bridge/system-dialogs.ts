// SPDX-License-Identifier: AGPL-3.0-only
// The app side of upstream's system dialogs (#53). Desktop shows them as modal cards (`~/common/dom/ui/system-dialog.ts`,
// `app/ui/components/partials/system-dialog/`). Here the ones that matter on Trident become `dialogs.events`, the app
// shows a page and answers with `dialogs.respond`; the rest are dismissed at once. Open dialogs are kept until
// answered, so an app that connects later gets them with `dialogs.list`.
// No runtime imports: the unit tests load this file directly (test/system-dialogs.test.mjs).
import type {SystemDialog, SystemDialogAction, SystemDialogHandle, SystemDialogService} from '~/common/system-dialog';
import type {ProxyMarked} from '~/common/utils/endpoint';

import type {Dialog} from '../../rpc-schema/v1';

/** Raised in `layer-4-codec.ts`, `connection.ts`: things the user must see or act on. */
const SHOWN = new Set<SystemDialog['type']>([
    'connection-error',
    'device-cookie-mismatch',
    'device-protocols-incompatible',
    'server-alert',
    'unrecoverable-state',
]);

interface OpenDialog {
    readonly dialog: Dialog;
    readonly handle: SystemDialogHandle;
    readonly closed: (action: SystemDialogAction) => void;
}

export interface SystemDialogs {
    readonly service: SystemDialogService;
    /** Open dialogs, oldest first. */
    readonly list: () => Dialog[];
    /** Settles the dialog's `closed`. False if there is no such dialog (any more). */
    readonly respond: (id: string, action: 'confirmed' | 'dismissed') => boolean;
}

/** Only the context fields the app shows: some contexts hold functions and can't go over JSON. */
function toDialog(id: string, dialog: SystemDialog): Dialog {
    switch (dialog.type) {
        case 'connection-error':
            return {id, type: dialog.type, error: dialog.context.error};
        case 'server-alert':
            return {id, type: dialog.type, text: dialog.context.text};
        case 'device-cookie-mismatch':
        case 'device-protocols-incompatible':
        case 'unrecoverable-state':
            return {id, type: dialog.type};
        default:
            throw new Error(`Not a shown dialog: ${dialog.type}`);
    }
}

/**
 * `mark` makes an object travel as a proxy over upstream's endpoints (`[TRANSFER_HANDLER]: PROXY_HANDLER`), as
 * Desktop's FrontendSystemDialogService and its handles do. `emit` sends RPC notifications.
 */
export function createSystemDialogs(
    emit: (method: 'dialogs.events' | 'dialogs.closed', params: Dialog | {readonly id: string}) => void,
    log: {info: (...args: unknown[]) => void; warn: (...args: unknown[]) => void},
    mark: <T extends object>(object: T) => T & ProxyMarked,
): SystemDialogs {
    const open = new Map<string, OpenDialog>();
    const ignored = new Set<string>();
    let nextId = 1;

    const handle = (closed: Promise<SystemDialogAction>): SystemDialogHandle =>
        mark({closed, setProgress: () => {}});

    const show = (dialog: SystemDialog, once: boolean): SystemDialogHandle => {
        if (!SHOWN.has(dialog.type)) {
            if (!ignored.has(dialog.type)) {
                ignored.add(dialog.type);
                log.info(`System dialog ${dialog.type} has no use on Trident, dismissed`);
            }
            return handle(Promise.resolve({type: 'dismissed'}));
        }
        if (once) {
            for (const existing of open.values()) {
                if (existing.dialog.type === dialog.type) {
                    return existing.handle;
                }
            }
        }
        const id = String(nextId++);
        let closed!: (action: SystemDialogAction) => void;
        const promise = new Promise<SystemDialogAction>((resolve) => (closed = resolve));
        const entry = {dialog: toDialog(id, dialog), handle: handle(promise), closed};
        open.set(id, entry);
        log.warn(`System dialog ${dialog.type}`, entry.dialog);
        emit('dialogs.events', entry.dialog);
        return entry.handle;
    };

    const service: SystemDialogService = mark({
        open: (dialog: SystemDialog) => show(dialog, false),
        openOnce: (dialog: SystemDialog) => show(dialog, true),
        // Like Desktop: the dialogs go, their `closed` stays pending.
        closeAll: () => {
            for (const id of [...open.keys()]) {
                open.delete(id);
                emit('dialogs.closed', {id});
            }
        },
    });

    return {
        service,
        list: () => [...open.values()].map((entry) => entry.dialog),
        respond: (id, action) => {
            const entry = open.get(id);
            if (entry === undefined) {
                return false;
            }
            open.delete(id);
            entry.closed({type: action});
            emit('dialogs.closed', {id});
            return true;
        },
    };
}
