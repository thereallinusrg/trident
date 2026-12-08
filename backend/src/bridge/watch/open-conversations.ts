// SPDX-License-Identifier: AGPL-3.0-only
// `conversations.open`/`close`: watch the messages of the open conversations, and hold their view model.
import type {MessageId} from '~/common/network/types';

import {
    type ConversationBundle,
    conversationBundle,
    type ConversationStore,
    getConversation,
    type MessageStore,
    onChange,
    type OpenConversation,
    type SessionContext,
} from '../context';
import {messageDto} from '../dto/message';

/**
 * Push `messages.events` for the messages of the conversation, not just its last one: new messages, and changes of the
 * messages in Desktop's message window (#57; the newest ones, and those around the oldest page the app loaded).
 */
export async function openConversation(ctx: SessionContext, conversationId: string): Promise<object> {
    const open = ctx.open.get(conversationId);
    if (open !== undefined) {
        open.count++;
        return {};
    }
    const entry: OpenConversation = {count: 1};
    ctx.open.set(conversationId, entry);
    try {
        const conversation = await getConversation(ctx, conversationId);
        const bundle = await conversationBundle(ctx, conversation);
        // Held while open, so `can` follows changes (e.g. a contact gets blocked).
        entry.viewModel = bundle.viewModelStore;
        const unsubscribeViewModel = entry.viewModel.subscribe(() => undefined) as () => void;
        let stop: () => void;
        try {
            stop = watchWindow(ctx, conversationId, conversation, bundle);
        } catch (error) {
            ctx.log.warn('conversations.open: the message window failed, watching every message:', error);
            stop = await watchAllMessages(ctx, conversationId, conversation);
        }
        entry.release = () => {
            unsubscribeViewModel();
            stop();
        };
    } catch (error) {
        ctx.open.delete(conversationId);
        throw error;
    }
    if (entry.count === 0) {
        release(ctx, conversationId, entry);
    }
    return {};
}

function notifier(ctx: SessionContext, conversationId: string, conversation: ConversationStore): (store: MessageStore) => void {
    return (store) =>
        void messageDto(ctx, store, conversationId, conversation).then(
            (dto) => ctx.notify('messages.events', {message: dto}),
            (error: unknown) => ctx.log.error('Message update failed:', error),
        );
}

/**
 * Watch the messages in Desktop's window. A message entering it is announced only if it is newer than every message
 * seen so far (older ones enter because the app paged there, and it has them); one leaving it is announced as
 * removed only if it is gone from the conversation.
 */
function watchWindow(
    ctx: SessionContext,
    conversationId: string,
    conversation: ConversationStore,
    bundle: ConversationBundle,
): () => void {
    const viewModel = bundle.viewModelStore.get();
    if (viewModel === undefined) {
        throw new Error('The conversation is gone');
    }
    const controller = conversation.get().controller;
    const notifyMessage = notifier(ctx, conversationId, conversation);
    const notifyId = (id: string): void =>
        void controller.getMessage(BigInt(id) as MessageId).then(
            (store) => {
                if (store !== undefined) {
                    notifyMessage(store as MessageStore);
                }
            },
            (error: unknown) => ctx.log.error('Message update failed:', error),
        );
    // By message ID: a message deleted for everyone comes back with the same ID as a new view model.
    const watched = new Map<string, {bundle: unknown; unsubscribe: () => void}>();
    let newest = -Infinity;
    let initial = true;
    const unsubscribeSet = viewModel.messageSetStore.subscribe((set) => {
        // The value isn't used; the union of store types defeats inference.
        type AnyStore = {subscribe: (subscriber: (value: unknown) => void) => unknown};
        const current = new Map<string, {bundle: unknown; ordinal: number; store: AnyStore}>();
        for (const message of set) {
            if (message.type === 'status-message') {
                continue;
            }
            const view = message.viewModelStore.get();
            current.set(String(view.id), {bundle: message, ordinal: view.ordinal, store: message.viewModelStore as AnyStore});
        }
        for (const [id, {bundle: message, ordinal, store}] of current) {
            const known = watched.get(id);
            if (known?.bundle === message) {
                continue;
            }
            known?.unsubscribe();
            watched.set(id, {bundle: message, unsubscribe: onChange(store, () => notifyId(id)) as () => void});
            if (!initial && (known !== undefined || ordinal > newest)) {
                notifyId(id);
            }
            newest = Math.max(newest, ordinal);
        }
        for (const [id, {unsubscribe}] of watched) {
            if (current.has(id)) {
                continue;
            }
            unsubscribe();
            watched.delete(id);
            void controller.hasMessage(BigInt(id) as MessageId).then(
                (present) => {
                    if (!present) {
                        ctx.notify('messages.removed', {conversationId, messageId: id});
                    }
                },
                (error: unknown) => ctx.log.error('Message check failed:', error),
            );
        }
        initial = false;
    }) as () => void;
    return () => {
        unsubscribeSet();
        for (const {unsubscribe} of watched.values()) {
            unsubscribe();
        }
    };
}

/** Watch every message of the conversation: what the bridge did before #57, kept as the fallback. */
async function watchAllMessages(
    ctx: SessionContext,
    conversationId: string,
    conversation: ConversationStore,
): Promise<() => void> {
    const messages = await conversation.get().controller.getAllMessages();
    const watched = new Map<MessageStore, () => void>();
    const notifyMessage = notifier(ctx, conversationId, conversation);
    // By message ID, not store: a message deleted for everyone may come back as a new store.
    let ids = new Set<string>();
    let initial = true;
    const unsubscribeSet = messages.subscribe((set) => {
        const current = new Set<string>();
        for (const store of set) {
            current.add(String(store.get().view.id));
            if (!watched.has(store)) {
                watched.set(
                    store,
                    // The value isn't used; the union of store types defeats inference.
                    onChange(store as {subscribe: (subscriber: (value: unknown) => void) => unknown}, () =>
                        notifyMessage(store),
                    ) as () => void,
                );
                if (!initial) {
                    notifyMessage(store);
                }
            }
        }
        for (const id of ids) {
            if (!current.has(id)) {
                ctx.notify('messages.removed', {conversationId, messageId: id});
            }
        }
        for (const [store, unsubscribe] of watched) {
            if (!set.has(store)) {
                unsubscribe();
                watched.delete(store);
            }
        }
        ids = current;
        initial = false;
    }) as () => void;
    return () => {
        unsubscribeSet();
        for (const unsubscribe of watched.values()) {
            unsubscribe();
        }
        // Keep `messages` reachable until here: the endpoint drops a remote store once it's collected.
        void messages;
    };
}

export function closeConversation(ctx: SessionContext, conversationId: string): object {
    const entry = ctx.open.get(conversationId);
    if (entry !== undefined && --entry.count === 0 && entry.release !== undefined) {
        release(ctx, conversationId, entry);
    }
    return {};
}

export function release(ctx: SessionContext, conversationId: string, entry: OpenConversation): void {
    ctx.open.delete(conversationId);
    entry.release?.();
}
