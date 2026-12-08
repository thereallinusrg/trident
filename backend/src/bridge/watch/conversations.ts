// SPDX-License-Identifier: AGPL-3.0-only
// Every conversation's subscriptions: `conversations.events` and the last message's `messages.events`.
import type {BackendController} from '~/common/dom/backend/controller';
import {ReceiverType} from '~/common/enum';
import type {MessageId} from '~/common/network/types';

import {
    conversationId,
    type ConversationStore,
    findReceiver,
    getMessage,
    type MessageStore,
    onChange,
    parseId,
    receiverLookup,
    type SessionContext,
} from '../context';
import {conversationDto} from '../dto/conversation';
import {messageDto} from '../dto/message';
import type {NotificationTarget} from '../notification-creator';

export class ConversationWatcher {
    /** Conversations with subscriptions. */
    private readonly _watched = new Set<ConversationStore>();
    /**
     * Remote stores and their unsubscribers. The endpoint releases a remote store (and its
     * subscriptions) once this thread garbage-collects it, so the bridge must hold on to them.
     */
    private readonly _retained: unknown[] = [];

    /**
     * Upstream's notification tag → conversation. `_watchConversation` fills it for contacts. A group's tag holds its
     * creator and group ID, which only the group's model store knows (see `_receiverLookup`), so a group's
     * conversation is found by the message on its first notification.
     */
    private readonly _notificationTags = new Map<string, ConversationStore>();

    public constructor(private readonly _ctx: SessionContext) {}

    public async watchConversations(backend: BackendController): Promise<void> {
        const conversations = await backend.model.conversations.getAll();
        this._retained.push(
            conversations,
            conversations.subscribe((set) => {
                for (const conversation of set) {
                    if (!this._watched.has(conversation)) {
                        this._watched.add(conversation);
                        void this._watchConversation(conversation);
                    }
                }
            }),
        );
    }

    private async _watchConversation(conversation: ConversationStore): Promise<void> {
        const notifyConversation = (): void =>
            void conversationDto(this._ctx, conversation).then(
                (dto) => this._ctx.notify('conversations.events', {conversation: dto}),
                (error: unknown) => this._ctx.log.error('Conversation update failed:', error),
            );
        const lastMessage = await conversation.get().controller.lastMessageStore();
        const id = await conversationId(conversation);
        const lookup = await receiverLookup(conversation);
        // A new name, members or picture change the conversation's DTO too.
        const receiver = await findReceiver(this._ctx, lookup, true);
        if (receiver.kind === 'contact' && receiver.contact !== undefined) {
            // eslint-disable-next-line @typescript-eslint/await-thenable
            this._notificationTags.set(await receiver.contact.get().controller.notificationTag, conversation);
            this._retained.push(receiver.contact, onChange(receiver.contact, notifyConversation));
        } else if (receiver.kind === 'group' && receiver.group !== undefined) {
            const store = receiver.group.bundle.viewModelStore;
            this._retained.push(store, onChange(store, notifyConversation));
        }
        if (receiver.kind !== 'distribution-list' && receiver.picture !== undefined) {
            this._retained.push(receiver.picture, onChange(receiver.picture, notifyConversation));
        }
        this._retained.push(
            lastMessage,
            onChange(conversation, notifyConversation),
            onChange(lastMessage, (message) => {
                if (message === undefined) {
                    return;
                }
                void messageDto(this._ctx, message, id, conversation).then(
                    (dto) => this._ctx.notify('messages.events', {message: dto}),
                    (error: unknown) => this._ctx.log.error('Message update failed:', error),
                );
                notifyConversation();
            }),
        );
    }

    public async notificationTarget(tag: string, messageId: string): Promise<NotificationTarget | undefined> {
        let conversation = this._notificationTags.get(tag);
        let message: MessageStore | undefined;
        if (conversation === undefined) {
            ({conversation, message} = (await this._findGroupMessage(messageId)) ?? {});
            if (conversation === undefined) {
                return undefined;
            }
            this._notificationTags.set(tag, conversation);
        }
        let messageType: string | undefined;
        try {
            messageType = (message ?? (await getMessage(conversation, messageId))).get().type;
        } catch {
            // Gone already: the app shows the notification without the type.
        }
        return {
            conversationId: await conversationId(conversation),
            ...(messageType !== undefined ? {messageType} : {}),
        };
    }

    /** The group conversation holding a message, among the watched ones. */
    private async _findGroupMessage(
        messageId: string,
    ): Promise<{conversation: ConversationStore; message: MessageStore} | undefined> {
        const id = parseId(messageId, 'messageId') as MessageId;
        for (const conversation of this._watched) {
            if ((await receiverLookup(conversation)).type !== ReceiverType.GROUP) {
                continue;
            }
            const message = await conversation.get().controller.getMessage(id);
            if (message !== undefined) {
                return {conversation, message};
            }
        }
        return undefined;
    }
}
