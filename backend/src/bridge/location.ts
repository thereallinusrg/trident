// SPDX-License-Identifier: AGPL-3.0-only
// Locations as text, the way Desktop sends and shows them until upstream has location messages (DESK-248): upstream's
// getTextForLocation (`ud/common/network/protocol/task/common/location.ts`).
import type {Location} from '../../rpc-schema/v1';

export const LOCATION_TEXT =
    /^📍 _Location:_ (.*)\nhttps:\/\/www\.openstreetmap\.org\/\?mlat=(-?[\d.]+)&mlon=(-?[\d.]+)&zoom=\d+$/u;

/** Upstream's getTextForLocation for a position without name or address; `parseLocation` reads it back. */
export function locationText(lat: number, lon: number): string {
    const coordinate = (value: number): string => String(Number(value.toFixed(6)));
    const [latText, lonText] = [coordinate(lat), coordinate(lon)];
    return `📍 _Location:_ ${latText},${lonText}\nhttps://www.openstreetmap.org/?mlat=${latText}&mlon=${lonText}&zoom=15`;
}

export function parseLocation(text: string): Location | undefined {
    const match = LOCATION_TEXT.exec(text);
    if (match === null) {
        return undefined;
    }
    const [, label = '', lat = '', lon = ''] = match;
    // Without a name or address, upstream puts the coordinates in the label.
    return {lat: Number(lat), lon: Number(lon), ...(label !== `${lat},${lon}` ? {label} : {})};
}
