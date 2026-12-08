// SPDX-License-Identifier: AGPL-3.0-only
// `media.fetch`: a file message's file or thumbnail, through the media cache.
import * as v from '@badrap/valita';

import type {FileBytesAndMediaType} from '~/common/utils/file';

import {ErrorCode, type MediaPart} from '../../../rpc-schema/v1';
import {
    getConversation,
    getMessage,
    parseParams,
    type SessionContext,
} from '../context';
import {isFileBased} from '../dto/message';
import type {CachedMedia} from '../media-cache';
import {RpcError, type RpcHandlers} from '../rpc-server';

const MEDIA_PARAMS = v.object({
    conversationId: v.string(),
    messageId: v.string(),
    part: v.union(v.literal('thumbnail'), v.literal('file')),
});

async function fetchMedia(ctx: SessionContext, params: {
    conversationId: string;
    messageId: string;
    part: MediaPart;
}): Promise<CachedMedia> {
    const conversation = await getConversation(ctx, params.conversationId);
    const message = (await getMessage(conversation, params.messageId)).get();
    if (!isFileBased(message)) {
        throw new RpcError(ErrorCode.MEDIA_UNAVAILABLE, `Not a file message: ${params.messageId}`);
    }
    // Audio messages have no thumbnail (upstream's audio controller omits thumbnailBlob).
    if (params.part === 'thumbnail' && message.type === 'audio') {
        throw new RpcError(ErrorCode.MEDIA_UNAVAILABLE, `No thumbnail: ${params.messageId}`);
    }
    const controller = message.controller;
    return await ctx.media.get(`${params.conversationId}-${params.messageId}-${params.part}`, async () => {
        let result: FileBytesAndMediaType | undefined;
        try {
            if (params.part === 'file') {
                result = await controller.blob();
            } else if ('thumbnailBlob' in controller) {
                result = await controller.thumbnailBlob();
            }
        } catch (error) {
            throw new RpcError(ErrorCode.MEDIA_UNAVAILABLE, `Download failed: ${String(error)}`);
        }
        if (result === undefined) {
            throw new RpcError(ErrorCode.MEDIA_UNAVAILABLE, 'The message has no thumbnail');
        }
        return {bytes: result.bytes as Uint8Array, mediaType: result.mediaType};
    });
}
export function mediaHandlers(ctx: SessionContext): Pick<RpcHandlers, 'media.fetch'> {
    return {
        'media.fetch': async (params) => await fetchMedia(ctx, parseParams(MEDIA_PARAMS, params)),
    };
}
