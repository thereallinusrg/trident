// SPDX-License-Identifier: AGPL-3.0-only
// Desktop formats message text with sanitizeAndParseTextToHtml (`ud/app/ui/utils/text.ts`): escaping, markup
// (*bold*, _italic_, ~strike~), mentions and links, as HTML with CSS classes. Qt's StyledText knows no classes, so
// this turns Desktop's spans into the tags it does know. No runtime imports: the unit tests load this file directly.

// mirrors ud/app/ui/utils/text.ts (parseMarkup, getMentionHtml)
const SPAN_TAGS: Readonly<Record<string, string | undefined>> = {
    'md-bold': 'b',
    'md-italic': 'i',
    'md-strike': 's',
    mention: 'b',
    'mention me': 'b',
    'mention all': 'b',
};

/**
 * Desktop's HTML → Qt StyledText: known spans become `<b>`, `<i>`, `<s>`; other spans are dropped (their text stays);
 * links keep only `href`; line breaks become `<br>`. The input is already escaped by upstream.
 *
 * Upstream escapes `'` as `&#039;`, but Qt 5.6's StyledText knows only `&lt; &gt; &amp; &quot; &nbsp;` and would show
 * the entity (#62). In text it becomes `'` again; inside a tag (an `href`) it becomes `%27`, which keeps the URL the
 * same and the attribute's quotes intact.
 */
export function desktopHtmlToStyledText(html: string): string {
    return convertTags(html).replace(/<[^>]*>|&#0*39;/gu, (match) =>
        match.startsWith('<') ? match.replace(/&#0*39;/gu, '%27') : "'",
    );
}

function convertTags(html: string): string {
    const closing: string[] = [];
    return html
        .replace(/<span(?:\s+class="([^"]*)")?[^>]*>|<\/span>|<a\s[^>]*?href="([^"]*)"[^>]*>|\n/gu, (match, cls, href) => {
            if (match === '\n') {
                return '<br>';
            }
            if (match === '</span>') {
                const tag = closing.pop();
                return tag !== undefined && tag !== '' ? `</${tag}>` : '';
            }
            if (typeof href === 'string') {
                return `<a href="${href}">`;
            }
            const tag = SPAN_TAGS[typeof cls === 'string' ? cls.trim() : ''] ?? '';
            closing.push(tag);
            return tag !== '' ? `<${tag}>` : '';
        });
}

/** Whether the result has tags; if not, the plain text shows the same (entities are only escaping). */
export function hasFormatting(styled: string): boolean {
    return styled.includes('<');
}

/** Upstream's AnyMention (`~/common/viewmodel/utils/mentions`), as far as names go. */
export type MentionName =
    | {readonly type: 'contact'; readonly identity: string; readonly name: string}
    | {readonly type: 'self'; readonly identity: string; readonly nickname?: string}
    | {readonly type: 'everyone' | 'removed-contact'; readonly identity: string};

/**
 * `@[ID]` → `@Name`, as Desktop shows mentions as raw text (parseMentions without markup, getMentionHtml): the
 * contact's name, the user's nickname or "Me", "All", else the ID.
 */
export function mentionsAsText(text: string, mentions: readonly MentionName[]): string {
    let result = text;
    for (const mention of mentions) {
        const name =
            mention.type === 'contact'
                ? mention.name
                : mention.type === 'self'
                  ? (mention.nickname ?? 'Me')
                  : mention.type === 'everyone'
                    ? 'All'
                    : mention.identity;
        result = result.split(`@[${mention.identity}]`).join(`@${name}`);
    }
    return result;
}
