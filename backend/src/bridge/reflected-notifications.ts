// SPDX-License-Identifier: AGPL-3.0-only
// Notifications for messages another device received (#133). Upstream notifies only in `addMessage.fromRemote`
// (`~/common/model/conversation.ts`), i.e. when this device is the leader and takes the message from the server. A
// message the leader (usually the phone) reflects comes in through `addMessage.fromSync`
// (`task/d2d/reflected-conversation-message.ts`) and never notifies: Desktop expects the phone next to it to do that.
// On a phone that is the wrong default, so the bridge notifies for those itself, after upstream's rules (mute,
// mention-only groups, private chats), and marks them `reflected`; the app's setting decides whether they show.
// No runtime imports: the unit tests load this file directly (test/reflected-notifications.test.mjs).

/** Upstream's identity string for an @-mention of everyone (`EVERYONE_IDENTITY_STRING`). */
const EVERYONE = '@@@@@@@@';

/** A conversation's notification override, with upstream's enums already mapped. */
export interface NotificationOverride {
    /** Contact: `NEVER`. Group: `NEVER`, or `MENTIONED` without a mention of the user. */
    readonly policy: 'never' | 'mentioned';
    readonly expiresAt?: Date;
}

/**
 * Whether a message notifies, as upstream's `parseContactNotificationSettings` and `parseGroupNotificationSettings`
 * (`~/common/notification.ts`) decide: no override notifies; an override that expired notifies; a group set to
 * "mentioned" notifies when the text mentions the user or everyone.
 */
export function notifies(
    override: NotificationOverride | undefined,
    isGroup: boolean,
    text: string | undefined,
    identity: string | undefined,
    now: number,
): boolean {
    if (override === undefined) {
        return true;
    }
    if (override.expiresAt !== undefined && override.expiresAt.getTime() < now) {
        return true;
    }
    if (isGroup && override.policy === 'mentioned' && text !== undefined) {
        return text.includes(`@[${EVERYONE}]`) || (identity !== undefined && text.includes(`@[${identity}]`));
    }
    return false;
}

/**
 * Which messages upstream already notified for, so the bridge doesn't notify twice. Upstream notifies a moment after
 * the message is added (its creator resolves the conversation first), so the bridge waits `delayMs` before deciding.
 */
export class NotifiedMessages {
    private readonly _ids = new Set<string>();
    private readonly _order: string[] = [];
    private readonly _limit: number;

    public constructor(limit = 500) {
        this._limit = limit;
    }

    public add(messageId: string): void {
        if (this._ids.has(messageId)) {
            return;
        }
        this._ids.add(messageId);
        this._order.push(messageId);
        if (this._order.length > this._limit) {
            this._ids.delete(this._order.shift()!);
        }
    }

    public has(messageId: string): boolean {
        return this._ids.has(messageId);
    }
}
