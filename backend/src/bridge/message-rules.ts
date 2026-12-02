// SPDX-License-Identifier: AGPL-3.0-only
// Message action rules that live only in upstream's UI, copied so the bridge can enforce them and the app can show
// the right options. Each rule names its source with `mirrors`; re-check them on every upstream bump (PLAN §3).
// No runtime imports: the unit tests load this file directly (test/message-rules.test.mjs).

/** What the bridge knows about a conversation's receiver, from upstream's conversation view model. */
export type ReceiverState =
    | {readonly type: 'contact'; readonly isDisabled: boolean; readonly isBlocked: boolean}
    | {readonly type: 'group'; readonly isDisabled: boolean; readonly isLeft: boolean}
    | {readonly type: 'distribution-list'};

/**
 * `emoji`: any single emoji, and own reactions can be withdrawn. `legacy`: the receiver doesn't support emoji
 * reactions; only 👍/👎 (sent as the old agree/disagree), no withdrawing. `none`: no reactions.
 */
export type ReactMode = 'emoji' | 'legacy' | 'none';

// mirrors ud/common/utils/emoji.ts (THUMBS_UP_EMOJIS, THUMBS_DOWN_EMOJIS)
const THUMBS_UP = new Set(['👍', '👍🏻', '👍🏼', '👍🏽', '👍🏾', '👍🏿']);
const THUMBS_DOWN = new Set(['👎', '👎🏻', '👎🏼', '👎🏽', '👎🏾', '👎🏿']);

/**
 * mirrors ud/app/ui/components/partials/conversation/internal/message-list/internal/regular-message/helpers.ts
 * (shouldShowReactionButtons) and RegularMessage.svelte (`fullSupport`).
 */
export function reactMode(
    receiver: ReceiverState,
    direction: 'inbound' | 'outbound',
    emojiReactionsSupported: boolean,
    deleted: boolean,
): ReactMode {
    if (deleted) {
        return 'none';
    }
    let allowed: boolean;
    switch (receiver.type) {
        case 'contact':
            allowed =
                !receiver.isDisabled && !receiver.isBlocked && (direction === 'inbound' || emojiReactionsSupported);
            break;
        case 'group':
            allowed = !receiver.isDisabled && !receiver.isLeft;
            break;
        default:
            allowed = false;
            break;
    }
    if (!allowed) {
        return 'none';
    }
    return emojiReactionsSupported ? 'emoji' : 'legacy';
}

/** mirrors RegularMessage.svelte (`enabledOptions.quote`). */
export function canQuote(receiver: ReceiverState, deleted: boolean): boolean {
    if (deleted) {
        return false;
    }
    switch (receiver.type) {
        case 'contact':
            return !receiver.isBlocked;
        case 'group':
            return !receiver.isDisabled;
        default:
            return false;
    }
}

/** What `messages.react` does to the message's reactions. */
export type ReactionAction =
    | {readonly type: 'add' | 'withdraw'; readonly emoji: string}
    /** Legacy: withdraw the opposite thumb locally, then send this one (upstream's acknowledge/decline). */
    | {readonly type: 'legacy'; readonly emoji: '👍' | '👎'; readonly opposite: '👍' | '👎'}
    | {readonly type: 'refused'; readonly reason: string};

/** mirrors ud/app/ui/components/partials/conversation/internal/message-list/MessageList.svelte
 * (validateAndApplyLegacyOrEmojiReaction). `emoji` is already checked to be a single emoji. */
export function reactionAction(mode: ReactMode, emoji: string, withdraw: boolean): ReactionAction {
    switch (mode) {
        case 'none':
            return {type: 'refused', reason: 'Reactions are not possible on this message'};
        case 'emoji':
            return {type: withdraw ? 'withdraw' : 'add', emoji};
        case 'legacy':
            if (withdraw) {
                return {
                    type: 'refused',
                    reason: 'The recipient does not support removing reactions. You can still replace 👍 with 👎 or vice versa.',
                };
            }
            if (THUMBS_UP.has(emoji)) {
                return {type: 'legacy', emoji: '👍', opposite: '👎'};
            }
            if (THUMBS_DOWN.has(emoji)) {
                return {type: 'legacy', emoji: '👎', opposite: '👍'};
            }
            return {type: 'refused', reason: 'The recipient only supports 👍 and 👎'};
        default:
            return {type: 'refused', reason: `Unknown reaction mode: ${String(mode)}`};
    }
}
