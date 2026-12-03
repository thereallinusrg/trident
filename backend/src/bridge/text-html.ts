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
 */
export function desktopHtmlToStyledText(html: string): string {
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
