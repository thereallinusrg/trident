// SPDX-License-Identifier: AGPL-3.0-only
// Unit tests for src/bridge/text-html.ts. Needs no build.
import {test} from 'node:test';
import * as assert from 'node:assert/strict';

import {desktopHtmlToStyledText, hasFormatting, mentionsAsText} from '../src/bridge/text-html.ts';

test('markup spans become Qt tags, nested too', () => {
    assert.equal(desktopHtmlToStyledText('<span class="md-bold">a</span>'), '<b>a</b>');
    assert.equal(
        desktopHtmlToStyledText('<span class="md-bold">a <span class="md-italic">b</span></span> ~'),
        '<b>a <i>b</i></b> ~',
    );
    assert.equal(desktopHtmlToStyledText('<span class="md-strike">x</span>'), '<s>x</s>');
});

test('mentions are bold, unknown spans dropped', () => {
    assert.equal(desktopHtmlToStyledText('<span class="mention me">@Me</span>'), '<b>@Me</b>');
    assert.equal(desktopHtmlToStyledText('<span class="emoji">😀</span>!'), '😀!');
});

test('links keep only href; newlines become <br>', () => {
    assert.equal(
        desktopHtmlToStyledText('see <a href="https://threema.ch" class="x" target="_blank" rel="noopener">threema.ch</a>\nok'),
        'see <a href="https://threema.ch">threema.ch</a><br>ok',
    );
});

test("apostrophes show as ' in StyledText; inside a link they stay a valid URL (#62)", () => {
    assert.equal(
        desktopHtmlToStyledText('don&#039;t <span class="md-bold">do</span> that'),
        "don't <b>do</b> that",
    );
    assert.equal(
        desktopHtmlToStyledText('<a href="https://example.org/it&#039;s" target="_blank">it&#039;s</a>'),
        '<a href="https://example.org/it%27s">it\'s</a>',
    );
    assert.equal(desktopHtmlToStyledText('a &amp; b &lt;img&gt; &#039;'), "a &amp; b &lt;img&gt; '");
});

test('hasFormatting', () => {
    assert.equal(hasFormatting('plain text'), false);
    assert.equal(hasFormatting('a &amp; b'), false);
    assert.equal(hasFormatting('<b>x</b>'), true);
});

test('mentionsAsText', () => {
    const mentions = [
        {type: 'contact', identity: 'ECHOECHO', name: 'Echo'},
        {type: 'self', identity: 'MEMEMEME'},
        {type: 'everyone', identity: '@@@@@@@@'},
        {type: 'removed-contact', identity: 'GONEGONE'},
    ];
    assert.equal(
        mentionsAsText('@[ECHOECHO] @[MEMEMEME] @[@@@@@@@@] @[GONEGONE] @[ECHOECHO]', mentions),
        '@Echo @Me @All @GONEGONE @Echo',
    );
    assert.equal(mentionsAsText('hi', mentions), 'hi');
});
