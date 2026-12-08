// SPDX-License-Identifier: AGPL-3.0-only
// Messages of a conversation without loading all of them (#57), through Desktop's conversation view model: the worker
// keeps a window of about 35 older and 35 newer messages around the "viewport" (the messages on screen in Desktop),
// plus the same around the newest message. The bridge moves the viewport to the oldest message the app has, so a page
// is read from that window instead of from every message of the chat.
import type {MessageId} from '~/common/network/types';

import type {ConversationBundle, ConversationStore, MessageStore, SessionContext} from './context';

type MessageSetStore = NonNullable<ReturnType<ConversationBundle['viewModelStore']['get']>>['messageSetStore'];
type MessageBundle = ReturnType<MessageSetStore['get']> extends ReadonlySet<infer T> ? T : never;

/** `messages.page` with a `before` the conversation doesn't have. */
export class UnknownMessageError extends Error {
    public readonly messageId: string;

    public constructor(messageId: string) {
        super(`Unknown message: ${messageId}`);
        this.messageId = messageId;
    }
}

export interface WindowEntry {
    readonly id: string;
    readonly ordinal: number;
}

/** How long the window may stay unchanged before it counts as derived. */
const SETTLE_MS = 100;
/** How long to wait for the window at most. */
const TIMEOUT_MS = 5000;

export interface WindowOptions {
    /** For tests. */
    readonly timeoutMs?: number;
}

/** The (non-status) messages of a window, oldest first. */
export function windowEntries(set: ReadonlySet<MessageBundle>): WindowEntry[] {
    const entries: WindowEntry[] = [];
    for (const bundle of set) {
        if (bundle.type === 'status-message') {
            continue;
        }
        const view = bundle.viewModelStore.get();
        entries.push({id: String(view.id), ordinal: view.ordinal});
    }
    return entries.sort((a, b) => a.ordinal - b.ordinal);
}

/**
 * The page before `anchor` from the windows: up to `limit` entries older than it, the newest of them. Moves the
 * viewport to the oldest entry found until there are enough or none older is left. `anchor` undefined: the newest
 * messages, including the newest one.
 */
export async function pageEntries(
    bundle: ConversationBundle,
    anchor: string | undefined,
    limit: number,
    options: WindowOptions = {},
): Promise<WindowEntry[]> {
    const found = new Map<string, WindowEntry>();
    let viewport = anchor;
    if (viewport === undefined) {
        // Not an empty viewport: that would add the window around the first unread message, which may be far older.
        const last = bundle.viewModelStore.get()?.lastMessage;
        if (last === undefined) {
            return [];
        }
        if (last.direction === 'none') {
            throw new Error('The newest message is a status message');
        }
        viewport = String(last.id);
    }
    let inclusive = anchor === undefined;
    for (;;) {
        const entries = await windowAround(bundle, viewport, options.timeoutMs ?? TIMEOUT_MS);
        const at = entries.find(({id}) => id === viewport);
        if (at === undefined) {
            throw new UnknownMessageError(viewport);
        }
        if (inclusive) {
            found.set(at.id, at);
            inclusive = false;
        }
        // The window is contiguous around the viewport, so its entries older than it are the next ones.
        const older = entries.filter((entry) => entry.ordinal < at.ordinal && !found.has(entry.id));
        for (const entry of older) {
            found.set(entry.id, entry);
        }
        const all = [...found.values()].sort((a, b) => a.ordinal - b.ordinal);
        if (older.length === 0 || all.length >= limit) {
            return all.slice(Math.max(0, all.length - limit));
        }
        viewport = all[0]!.id;
    }
}

/**
 * Point the viewport at `id` and return the window once the worker derived it: the window must hold `id`, and stay
 * unchanged for SETTLE_MS.
 */
async function windowAround(bundle: ConversationBundle, id: string, timeoutMs: number): Promise<WindowEntry[]> {
    const viewModel = bundle.viewModelStore.get();
    if (viewModel === undefined) {
        throw new Error('The conversation is gone');
    }
    const store = viewModel.messageSetStore;
    return await new Promise<WindowEntry[]>((resolve, reject) => {
        let settle: ReturnType<typeof setTimeout> | undefined;
        let latest: WindowEntry[] = [];
        let unsubscribe: (() => void) | undefined;
        const done = (result: () => void): void => {
            clearTimeout(settle);
            clearTimeout(timeout);
            unsubscribe?.();
            result();
        };
        const timeout = setTimeout(
            () => done(() => reject(new Error(`The message window around ${id} did not load`))),
            timeoutMs,
        );
        const update = (set: ReadonlySet<MessageBundle>): void => {
            latest = windowEntries(set);
            clearTimeout(settle);
            if (latest.some((entry) => entry.id === id)) {
                settle = setTimeout(() => done(() => resolve(latest)), SETTLE_MS);
            }
        };
        unsubscribe = store.subscribe(update) as () => void;
        bundle.viewModelController
            .setCurrentViewportMessages(new Set<MessageId>([BigInt(id) as MessageId])).catch((error: unknown) => {
            done(() => reject(error instanceof Error ? error : new Error(String(error))));
        });
    });
}

/** Model stores for the entries, oldest first; messages deleted meanwhile are left out. */
export async function storesOf(conversation: ConversationStore, entries: readonly WindowEntry[]): Promise<MessageStore[]> {
    const controller = conversation.get().controller;
    const stores = await Promise.all(entries.map(async ({id}) => await controller.getMessage(BigInt(id) as MessageId)));
    return stores.filter((store): store is NonNullable<typeof store> => store !== undefined) as MessageStore[];
}

/** One viewport per conversation: pages of the same conversation must not move it at the same time. */
const queues = new WeakMap<SessionContext, Map<string, Promise<unknown>>>();

export async function serialized<T>(ctx: SessionContext, conversationId: string, run: () => Promise<T>): Promise<T> {
    let map = queues.get(ctx);
    if (map === undefined) {
        map = new Map();
        queues.set(ctx, map);
    }
    const previous = map.get(conversationId) ?? Promise.resolve();
    const next = previous.then(run, run);
    const tail = next.catch(() => undefined);
    map.set(conversationId, tail);
    void tail.then(() => {
        if (map.get(conversationId) === tail) {
            map.delete(conversationId);
        }
    });
    return await next;
}
