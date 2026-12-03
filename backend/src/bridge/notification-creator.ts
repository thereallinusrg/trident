// SPDX-License-Identifier: AGPL-3.0-only
// The app side of upstream's notifications. Upstream's NotificationService (`~/common/notification`) decides whether
// a message notifies (mute settings, mention-only groups, private chats hide the text) and calls this creator, which
// Desktop implements with web notifications (`~/common/dom/ui/notification.ts`). Here every call becomes an RPC
// `notifications.events`; the app shows Sailfish notifications.
import type {
    CustomNotification,
    DeletedMessageNotification,
    GroupCallStartNotification,
    NotificationCreator,
    NotificationHandle,
} from '~/common/notification';

import type {Notifications} from '../../rpc-schema/v1';

export type NotificationEvent = Notifications['notifications.events'];

/** What the bridge resolves for an upstream notification. */
export interface NotificationTarget {
    readonly conversationId: string;
    /** The message's type, if it is still on this device. */
    readonly messageType?: string;
}

/**
 * `resolve` maps upstream's notification tag (`contact-<identity>`, `group-<creator>-<id>`) and message ID to a
 * conversation, or `undefined` if unknown. Handles aren't returned: the app owns its notifications, and Desktop's
 * handles only let upstream close them, which it never does for messages.
 */
export function createNotificationCreator(
    resolve: (tag: string, messageId: string) => Promise<NotificationTarget | undefined>,
    emit: (event: NotificationEvent) => void,
    log: {warn: (...args: unknown[]) => void; error: (...args: unknown[]) => void},
): NotificationCreator {
    const forward = (
        notification: CustomNotification,
        kind: NotificationEvent['kind'],
    ): NotificationHandle | undefined => {
        if (notification.type !== 'new-message' && notification.type !== 'deleted-message') {
            // Generic and group call notifications: nothing on Trident raises them yet.
            log.warn(`Notification of type ${notification.type} not shown`);
            return undefined;
        }
        const {options, identifier} = notification;
        resolve(options.tag, identifier).then(
            (target) => {
                if (target === undefined) {
                    log.warn('Notification for an unknown conversation:', options.tag);
                    return;
                }
                emit({
                    kind: notification.type === 'deleted-message' ? 'delete' : kind,
                    conversationId: target.conversationId,
                    messageId: identifier,
                    conversationName: notification.receiverConversation,
                    ...(notification.senderName !== undefined ? {senderName: notification.senderName} : {}),
                    unreadCount: notification.unreadCount,
                    // `''`: a private chat (upstream hides the text); absent: not a text message.
                    ...(options.body !== undefined ? {body: options.body} : {}),
                    ...(target.messageType !== undefined ? {messageType: target.messageType} : {}),
                    silent: options.silent === true,
                });
            },
            (error: unknown) => log.error('Notification failed:', error),
        );
        return undefined;
    };
    return {
        create: (notification: Exclude<CustomNotification, DeletedMessageNotification>) =>
            forward(notification, 'new'),
        update: (notification: Exclude<CustomNotification, GroupCallStartNotification>) =>
            forward(notification, 'update'),
    } as NotificationCreator;
}
