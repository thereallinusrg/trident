// SPDX-License-Identifier: AGPL-3.0-only
// Unit tests for src/bridge/location.ts (#36). Needs no build.
import {test} from 'node:test';
import * as assert from 'node:assert/strict';

import {locationText, parseLocation} from '../src/bridge/location.ts';

test('locationText: upstream text format, coordinates to 6 decimals, read back without a label', () => {
    const text = locationText(47.4991234567, 8.72411);
    assert.equal(text, '📍 _Location:_ 47.499123,8.72411\nhttps://www.openstreetmap.org/?mlat=47.499123&mlon=8.72411&zoom=15');
    assert.deepEqual(parseLocation(text), {lat: 47.499123, lon: 8.72411});
    assert.deepEqual(parseLocation(locationText(-33.8, -151.2)), {lat: -33.8, lon: -151.2});
});

test('parseLocation: a named place keeps its label; other text is no location', () => {
    assert.deepEqual(
        parseLocation('📍 _Location:_ Bahnhof Winterthur\nhttps://www.openstreetmap.org/?mlat=47.5&mlon=8.72&zoom=15'),
        {lat: 47.5, lon: 8.72, label: 'Bahnhof Winterthur'},
    );
    assert.equal(parseLocation('Hello'), undefined);
});
