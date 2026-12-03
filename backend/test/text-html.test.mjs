// SPDX-License-Identifier: AGPL-3.0-only
// Unit tests for src/bridge/text-html.ts. Needs no build.
import {test} from 'node:test';
import * as assert from 'node:assert/strict';

import {desktopHtmlToStyledText, hasFormatting} from '../src/bridge/text-html.ts';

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

test('hasFormatting', () => {
    assert.equal(hasFormatting('plain text'), false);
    assert.equal(hasFormatting('a &amp; b'), false);
    assert.equal(hasFormatting('<b>x</b>'), true);
});
