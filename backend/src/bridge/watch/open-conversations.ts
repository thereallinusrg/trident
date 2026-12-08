// SPDX-License-Identifier: AGPL-3.0-only
// `conversations.open`/`close`: watch every message of the open conversations, and hold their view model.
import {
    conversationViewModel,
    getConversation,
    type MessageStore,
    onChange,
    type OpenConversation,
    type SessionContext,
} from '../context';
import {messageDto} from '../dto/message';

/** Push `messages.events` for every message of the conversation, not just its last one. */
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
        // Held while open, so `can` follows changes (e.g. a contact gets blocked).
        entry.viewModel = await conversationViewModel(ctx, conversation);
        const unsubscribeViewModel = entry.viewModel.subscribe(() => undefined) as () => void;
        const messages = await conversation.get().controller.getAllMessages();
        const watched = new Map<MessageStore, () => void>();
        const notifyMessage = (store: MessageStore): void =>
            void messageDto(ctx, store, conversationId, conversation).then(
                (dto) => ctx.notify('messages.events', {message: dto}),
                (error: unknown) => ctx.log.error('Message update failed:', error),
            );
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
        entry.release = () => {
            unsubscribeViewModel();
            unsubscribeSet();
            for (const unsubscribe of watched.values()) {
                unsubscribe();
            }
            // Keep `messages` reachable until here: the endpoint drops a remote store once it's collected.
            void messages;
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
