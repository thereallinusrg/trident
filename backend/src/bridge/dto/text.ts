// SPDX-License-Identifier: AGPL-3.0-only
// Message text as Desktop shows it: markup, mentions, links, big emoji.
import type {I18nType} from '~/app/ui/i18n-types';
import {sanitizeAndParseTextToHtml} from '~/app/ui/utils/text';
import {ReceiverType} from '~/common/enum';
import {isSingleUnicodeEmoji} from '~/common/utils/emoji';
import {EVERYONE_IDENTITY_STRING, getMentionedIdentities} from '~/common/utils/mentions';
import type {AnyMention} from '~/common/viewmodel/utils/mentions';

import type {SessionContext} from '../context';
import {desktopHtmlToStyledText, hasFormatting, mentionsAsText} from '../text-html';

/** 1 to 3 emoji and nothing else (Whisperfish shows these large; Desktop doesn't). */
export function isBigEmoji(text: string): boolean {
    const clusters = Array.from(new Intl.Segmenter(undefined, {granularity: 'grapheme'}).segment(text.trim()), (s) =>
        s.segment,
    ).filter((cluster) => cluster.trim() !== '');
    return clusters.length >= 1 && clusters.length <= 3 && clusters.every((cluster) => isSingleUnicodeEmoji(cluster));
}

// Desktop's labels for mentions of everyone and of the user without a nickname (`messaging.label--mention-*`).
// cast: upstream's `t` is generic over every translation key and its parameters; the bridge only ever uses the
// fallback text, which a plain function can't express in that type.
export const translate = ((_key: string, fallback: string) => fallback) as unknown as I18nType['t'];

/**
 * The text as Desktop shows it (sanitizeAndParseTextToHtml with markup, mentions and links), in Qt's StyledText;
 * only if it has formatting. Mentions get the contact's name, like Desktop's getMentions.
 */
export async function textDisplay(ctx: SessionContext, text: string): Promise<{html?: string; plainText?: string; bigEmoji?: true}> {
    if (isBigEmoji(text)) {
        return {bigEmoji: true};
    }
    const mentions = await mentionsIn(ctx, text);
    const html = desktopHtmlToStyledText(
        sanitizeAndParseTextToHtml(text, translate, {
            mentions,
            shouldLinkMentions: false,
            shouldParseMarkup: true,
            shouldParseLinks: true,
        }),
    );
    const plainText = mentionsAsText(text, mentions);
    return {
        ...(hasFormatting(html) ? {html} : {}),
        ...(plainText !== text ? {plainText} : {}),
    };
}

/** Like Desktop's getMentions: who `@[ID]` in `text` is. */
export async function mentionsIn(ctx: SessionContext, text: string): Promise<AnyMention[]> {
    const mentions: AnyMention[] = [];
    for (const identity of getMentionedIdentities(text)) {
        if (identity === EVERYONE_IDENTITY_STRING) {
            mentions.push({type: 'everyone', identity: EVERYONE_IDENTITY_STRING});
        } else if (identity === ctx.identity()) {
            mentions.push({type: 'self', identity});
        } else {
            const contact = await ctx.backend().model.contacts.getByIdentity(identity);
            mentions.push(
                contact !== undefined
                    ? {
                          type: 'contact',
                          identity,
                          name: contact.get().view.displayName,
                          lookup: {type: ReceiverType.CONTACT, uid: contact.ctx},
                      }
                    : {type: 'removed-contact', identity},
            );
        }
    }
    return mentions;
}
