// SPDX-License-Identifier: AGPL-3.0-only
// Conversations and avatars as RPC v1 DTOs.
import {createHash} from 'node:crypto';

import {getGroupReceiverDataMemberCount} from '~/app/ui/components/partials/group-detail/internal/group-content/helpers';
import {ConversationCategory, ConversationVisibility, ReceiverType} from '~/common/enum';

import type {Avatar, Conversation as ConversationDto} from '../../../rpc-schema/v1';
import {
    type ConversationStore,
    conversationId,
    findReceiver,
    type ProfilePictureStore,
    receiverLookup,
    type SessionContext,
} from '../context';
import {messageDto} from './message';

const RECEIVER_TYPE_NAMES = {
    [ReceiverType.CONTACT]: 'contact',
    [ReceiverType.DISTRIBUTION_LIST]: 'distribution-list',
    [ReceiverType.GROUP]: 'group',
} as const;

const VISIBILITY_NAMES: Record<ConversationVisibility, ConversationDto['visibility']> = {
    [ConversationVisibility.SHOW]: 'show',
    [ConversationVisibility.PINNED]: 'pinned',
    [ConversationVisibility.ARCHIVED]: 'archived',
};

export async function conversationDto(ctx: SessionContext, conversation: ConversationStore): Promise<ConversationDto> {
    const {view, controller} = conversation.get();
    const id = await conversationId(conversation);
    const lookup = await receiverLookup(conversation);
    const found = await findReceiver(ctx, lookup, true);
    let receiver: Pick<ConversationDto, 'name' | 'identity' | 'memberCount'>;
    let initials = '';
    if (found.kind === 'contact') {
        const contact = found.contact?.get().view;
        receiver = {name: contact?.displayName ?? '', ...(contact !== undefined ? {identity: contact.identity} : {})};
        initials = contact?.initials ?? '';
    } else if (found.kind === 'group') {
        const group = found.group?.receiver;
        receiver = {
            name: group?.name ?? '',
            ...(group !== undefined ? {memberCount: getGroupReceiverDataMemberCount(group)} : {}),
        };
        initials = group?.initials ?? '';
    } else {
        // Distribution lists are a stub upstream (DESK-236) and have no name yet.
        receiver = {name: ''};
    }
    const lastMessage = (await controller.lastMessageStore()).get();
    return {
        id,
        type: RECEIVER_TYPE_NAMES[lookup.type],
        ...receiver,
        avatar: await avatar(ctx, found.kind !== 'distribution-list' ? found.picture : undefined, initials),
        visibility: VISIBILITY_NAMES[view.visibility],
        // Desktop: a private chat's preview reads "Private" (conversation-preview-list/helpers.ts).
        private: view.category === ConversationCategory.PROTECTED,
        unreadCount: view.unreadMessageCount,
        ...(view.lastUpdate !== undefined ? {lastUpdate: view.lastUpdate.toISOString()} : {}),
        ...(lastMessage !== undefined ? {lastMessage: await messageDto(ctx, lastMessage, id, conversation)} : {}),
    };
}

/**
 * Desktop's profile picture: the picture, else initials on the receiver's color. The picture goes to the media
 * cache under its hash, so a new picture gets a new path.
 */
export async function avatar(ctx: SessionContext, pictureStore: ProfilePictureStore | undefined, initials: string): Promise<Avatar> {
    const {color, picture} = pictureStore?.get().view ?? {color: 'grey' as const, picture: undefined};
    let picturePath: string | undefined;
    if (picture !== undefined && picture.byteLength > 0) {
        const bytes = picture as Uint8Array;
        const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 32);
        // Threema sends JPEG; PNG is recognised by its signature.
        const mediaType = bytes[0] === 0x89 && bytes[1] === 0x50 ? 'image/png' : 'image/jpeg';
        picturePath = (await ctx.media.get(`avatar-${hash}`, async () => await Promise.resolve({bytes, mediaType})))
            .path;
    }
    return {color, initials, ...(picturePath !== undefined ? {path: picturePath} : {})};
}
