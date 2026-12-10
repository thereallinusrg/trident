// SPDX-License-Identifier: AGPL-3.0-only
// Every conversation's subscriptions: `conversations.events` and the last message's `messages.events`.
import type {BackendController} from '~/common/dom/backend/controller';
import {
    ContactNotificationTriggerPolicy,
    ConversationCategory,
    MessageDirection,
    ReceiverType,
} from '~/common/enum';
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
import {mentionsIn} from '../dto/text';
import type {NotificationTarget} from '../notification-creator';
import {NotifiedMessages, notifies, type NotificationOverride} from '../reflected-notifications';
import {mentionsAsText} from '../text-html';

/** How long upstream gets to notify for a new message itself before the bridge treats it as reflected (#133). */
const REFLECTED_DELAY_MS = 2000;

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

    /** Messages upstream notified for (`notifications.events` from its creator), see `_notifyReflected`. */
    public readonly notified = new NotifiedMessages();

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
        let lastMessageId = lastMessage.get()?.get().view.id;
        this._retained.push(
            lastMessage,
            onChange(conversation, notifyConversation),
            onChange(lastMessage, (message) => {
                if (message === undefined) {
                    return;
                }
                const {ctx: direction, view} = message.get();
                if (view.id !== lastMessageId) {
                    lastMessageId = view.id;
                    if (direction === MessageDirection.INBOUND && view.readAt === undefined) {
                        const messageId = String(view.id);
                        setTimeout(
                            () =>
                                void this._notifyReflected(conversation, id, messageId).catch((error: unknown) =>
                                    this._ctx.log.error('Notification for a reflected message failed:', error),
                                ),
                            REFLECTED_DELAY_MS,
                        );
                    }
                }
                void messageDto(this._ctx, message, id, conversation).then(
                    (dto) => this._ctx.notify('messages.events', {message: dto}),
                    (error: unknown) => this._ctx.log.error('Message update failed:', error),
                );
                notifyConversation();
            }),
        );
    }

    /**
     * A new inbound message upstream didn't notify for: another device (the leader) received it and reflected it here,
     * which upstream never notifies (#133, `reflected-notifications.ts`). Notify after upstream's rules, marked
     * `reflected`; the app decides by its setting whether to show it. Read meanwhile (on the other device): nothing.
     */
    private async _notifyReflected(conversation: ConversationStore, conversationId: string, messageId: string): Promise<void> {
        if (this.notified.has(messageId)) {
            return;
        }
        const message = (await getMessage(conversation, messageId)).get();
        if (message.ctx !== MessageDirection.INBOUND || message.view.readAt !== undefined) {
            return;
        }
        const {view} = conversation.get();
        const lookup = await receiverLookup(conversation);
        // Through receivers.ts: never a group's model store (see there).
        const receiver = await findReceiver(this._ctx, lookup);
        let name: string;
        let override: NotificationOverride | undefined;
        let senderName: string | undefined;
        if (receiver.kind === 'contact') {
            const contact = receiver.contact?.get().view;
            name = contact?.displayName ?? '';
            const policy = contact?.notificationTriggerPolicyOverride;
            override =
                policy?.policy === ContactNotificationTriggerPolicy.NEVER
                    ? {policy: 'never', ...(policy.expiresAt !== undefined ? {expiresAt: policy.expiresAt} : {})}
                    : undefined;
        } else if (receiver.kind === 'group') {
            // Desktop's group detail view model: upstream's override as `notificationPolicy` (viewmodel/utils/receiver.ts).
            const group = receiver.group?.receiver;
            name = group?.name ?? '';
            const policy = group?.notificationPolicy;
            override =
                policy === undefined || policy.type === 'default'
                    ? undefined
                    : {policy: policy.type, ...(policy.expiresAt !== undefined ? {expiresAt: policy.expiresAt} : {})};
            senderName = (await messageDto(this._ctx, await getMessage(conversation, messageId), conversationId, conversation))
                .senderName;
        } else {
            return; // Distribution lists receive nothing.
        }
        const text = message.type === 'text' ? message.view.text : undefined;
        if (!notifies(override, receiver.kind === 'group', text, this._ctx.identity(), Date.now())) {
            return;
        }
        // Upstream: the text of text messages, mentions as names; none in a private chat.
        let body: string | undefined;
        if (view.category === ConversationCategory.PROTECTED) {
            body = '';
        } else if (text !== undefined) {
            body = mentionsAsText(text, await mentionsIn(this._ctx, text));
        }
        this.notified.add(messageId);
        this._ctx.notify('notifications.events', {
            kind: 'new',
            conversationId,
            messageId,
            conversationName: name,
            ...(senderName !== undefined ? {senderName} : {}),
            unreadCount: view.unreadMessageCount,
            ...(body !== undefined ? {body} : {}),
            messageType: message.type,
            silent: false,
            reflected: true,
        });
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
