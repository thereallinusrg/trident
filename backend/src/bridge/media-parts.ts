// SPDX-License-Identifier: AGPL-3.0-only
// Which controller call loads a file message's part for `media.fetch` (methods/media.ts).
// No runtime imports: the unit tests load this file directly (test/media-parts.test.mjs).
import type {FileBytesAndMediaType} from '~/common/utils/file';

import type {MediaPart} from '../../rpc-schema/v1';
import type {FileBasedMessage} from './dto/message';

/**
 * The bytes of `message`'s `part`, or `undefined` if it has no such part.
 *
 * Decided by the message type, never with `in` on the controller: the controller is a remote proxy from upstream's
 * endpoint (`~/common/utils/endpoint.ts`, `_createProxy`), which has no `has` trap, so `'thumbnailBlob' in
 * controller` is always false. That check made every thumbnail fail from alpha.10 on.
 */
export async function loadMediaPart(
    message: FileBasedMessage,
    part: MediaPart,
): Promise<FileBytesAndMediaType | undefined> {
    if (part === 'file') {
        return await message.controller.blob();
    }
    // Audio messages have no thumbnail (upstream's audio controller omits thumbnailBlob).
    if (message.type === 'audio') {
        return undefined;
    }
    return await message.controller.thumbnailBlob();
}
