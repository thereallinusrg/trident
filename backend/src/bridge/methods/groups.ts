// SPDX-License-Identifier: AGPL-3.0-only
// The `groups.*` methods, through Desktop's group view models.
import * as v from '@badrap/valita';

import type {BackendController} from '~/common/dom/backend/controller';
import type {DbContactUid, DbGroupReceiverLookup} from '~/common/db';
import {ReceiverType} from '~/common/enum';
import {isIdentityString, type IdentityString} from '~/common/network/types';
import type {GroupReceiverData} from '~/common/viewmodel/utils/receiver';

import {type Contact as ContactDto, ErrorCode, type Group as GroupDto} from '../../../rpc-schema/v1';
import {
    CONVERSATION_PARAMS,
    conversationId,
    getConversation,
    groupViewModel,
    parseParams,
    receiverLookup,
    type SessionContext,
} from '../context';
import {contactDto} from '../dto/contact';
import {RpcError, type RpcHandlers} from '../rpc-server';
import {boundedName} from './contacts';

const CREATE_GROUP_PARAMS = v.object({name: boundedName, members: v.array(v.string())});
const RENAME_GROUP_PARAMS = v.object({conversationId: v.string(), name: boundedName});
const GROUP_MEMBERS_PARAMS = v.object({conversationId: v.string(), members: v.array(v.string())});
const LEAVE_GROUP_PARAMS = v.object({conversationId: v.string(), delete: v.boolean().optional()});

/** The contacts' uids; group members must be contacts (Desktop picks them from the contact list). */
async function contactUids(ctx: SessionContext, identities: readonly string[]): Promise<Set<DbContactUid>> {
    const backend = ctx.backend();
    const uids = new Set<DbContactUid>();
    for (const identity of identities) {
        const contact = isIdentityString(identity) ? await backend.model.contacts.getByIdentity(identity) : undefined;
        if (contact === undefined) {
            throw new RpcError(ErrorCode.NOT_FOUND, `Unknown contact: ${identity}`);
        }
        uids.add(contact.get().ctx);
    }
    return uids;
}

/** The group of a conversation and its detail view model, which Desktop's group pages use. */
async function groupDetail(ctx: SessionContext, conversationId: string): Promise<{
    lookup: DbGroupReceiverLookup;
    bundle: NonNullable<Awaited<ReturnType<BackendController['viewModel']['groupDetail']>>>;
    receiver: GroupReceiverData;
}> {
    const lookup = await receiverLookup(await getConversation(ctx, conversationId));
    if (lookup.type !== ReceiverType.GROUP) {
        throw new RpcError(ErrorCode.INVALID_PARAMS, `Not a group: ${conversationId}`);
    }
    const detail = await groupViewModel(ctx, lookup);
    if (detail === undefined) {
        throw new RpcError(ErrorCode.NOT_FOUND, `Unknown group: ${conversationId}`);
    }
    return {lookup, ...detail};
}

/** Mirrors upstream's checks (`ud/common/model/group.ts`): only the creator edits or disbands, others leave. */
function requireGroupRole(receiver: GroupReceiverData, role: 'creator' | 'member' | 'left'): void {
    const isCreator = receiver.creator.type === 'self';
    const allowed =
        role === 'left' ? receiver.isLeft : !receiver.isLeft && isCreator === (role === 'creator');
    if (!allowed) {
        throw new RpcError(
            ErrorCode.WRONG_STATE,
            role === 'left'
                ? 'Leave or disband the group first'
                : role === 'creator'
                  ? 'Only the creator of an active group can do this'
                  : 'Only members of an active group can leave it',
        );
    }
}

async function getGroup(ctx: SessionContext, conversationId: string): Promise<GroupDto> {
    const backend = ctx.backend();
    const {receiver} = await groupDetail(ctx, conversationId);
    const memberDto = async (identity: IdentityString): Promise<ContactDto | undefined> => {
        const contact = await backend.model.contacts.getByIdentity(identity);
        return contact === undefined ? undefined : await contactDto(contact);
    };
    const creator = receiver.creator.type === 'self' ? undefined : await memberDto(receiver.creator.identity);
    const members = await Promise.all(
        receiver.members.flatMap((member) => (member.type === 'contact' ? [memberDto(member.identity)] : [])),
    );
    return {
        conversationId,
        name: receiver.name,
        ...(creator !== undefined ? {creator} : {}),
        members: members.filter((member) => member !== undefined).sort((a, b) => a.name.localeCompare(b.name)),
        isLeft: receiver.isLeft,
    };
}

/** Desktop's GroupAddForm.svelte without a picture. */
async function createGroup(ctx: SessionContext, params: {name: string; members: string[]}): Promise<{conversationId: string}> {
    const backend = ctx.backend();
    const members = await contactUids(ctx, params.members);
    const {viewModelController} = await backend.viewModel.receiverList();
    const uid = await viewModelController.createGroup({name: params.name.trim()}, members, undefined);
    const conversation =
        uid === undefined
            ? undefined
            : await backend.model.conversations.getForReceiver({type: ReceiverType.GROUP, uid});
    if (conversation === undefined) {
        throw new RpcError(ErrorCode.BACKEND_ERROR, 'Creating the group failed');
    }
    return {conversationId: await conversationId(conversation)};
}

async function renameGroup(ctx: SessionContext, params: {conversationId: string; name: string}): Promise<object> {
    const {bundle, receiver} = await groupDetail(ctx, params.conversationId);
    requireGroupRole(receiver, 'creator');
    if (!(await bundle.viewModelController.edit({type: 'group', name: params.name.trim()}))) {
        throw new RpcError(ErrorCode.BACKEND_ERROR, 'Renaming the group failed');
    }
    return {};
}

/** Desktop's EditGroupMembersModal.svelte: the new set of members, without the creator. */
async function setGroupMembers(ctx: SessionContext, params: {conversationId: string; members: string[]}): Promise<object> {
    const {lookup, receiver} = await groupDetail(ctx, params.conversationId);
    requireGroupRole(receiver, 'creator');
    const members = await contactUids(ctx, params.members);
    const edit = await ctx.backend().viewModel.groupEdit(lookup);
    if (edit === undefined || !(await edit.viewModelController.setMembers(members))) {
        throw new RpcError(ErrorCode.BACKEND_ERROR, 'Changing the members failed');
    }
    return {};
}

async function leaveGroup(ctx: SessionContext, params: {conversationId: string; delete?: boolean}): Promise<object> {
    const {bundle, receiver} = await groupDetail(ctx, params.conversationId);
    requireGroupRole(receiver, 'member');
    if (!(await bundle.viewModelController.leave(params.delete === true ? 'leave-and-delete' : 'leave'))) {
        throw new RpcError(ErrorCode.BACKEND_ERROR, 'Leaving the group failed');
    }
    return {};
}

async function disbandGroup(ctx: SessionContext, params: {conversationId: string; delete?: boolean}): Promise<object> {
    const {bundle, receiver} = await groupDetail(ctx, params.conversationId);
    requireGroupRole(receiver, 'creator');
    if (!(await bundle.viewModelController.disband(params.delete === true ? 'disband-and-delete' : 'disband'))) {
        throw new RpcError(ErrorCode.BACKEND_ERROR, 'Disbanding the group failed');
    }
    return {};
}

async function deleteGroup(ctx: SessionContext, conversationId: string): Promise<object> {
    const {bundle, receiver} = await groupDetail(ctx, conversationId);
    requireGroupRole(receiver, 'left');
    if (!(await bundle.viewModelController.delete())) {
        throw new RpcError(ErrorCode.BACKEND_ERROR, 'Deleting the group failed');
    }
    return {};
}
export function groupHandlers(ctx: SessionContext): Pick<RpcHandlers, 'groups.get' | 'groups.create' | 'groups.rename' | 'groups.setMembers' | 'groups.leave' | 'groups.disband' | 'groups.delete'> {
    return {
        'groups.get': async (params) => await getGroup(ctx, parseParams(CONVERSATION_PARAMS, params).conversationId),
        'groups.create': async (params) => await createGroup(ctx, parseParams(CREATE_GROUP_PARAMS, params)),
        'groups.rename': async (params) => await renameGroup(ctx, parseParams(RENAME_GROUP_PARAMS, params)),
        'groups.setMembers': async (params) => await setGroupMembers(ctx, parseParams(GROUP_MEMBERS_PARAMS, params)),
        'groups.leave': async (params) => await leaveGroup(ctx, parseParams(LEAVE_GROUP_PARAMS, params)),
        'groups.disband': async (params) => await disbandGroup(ctx, parseParams(LEAVE_GROUP_PARAMS, params)),
        'groups.delete': async (params) => await deleteGroup(ctx, parseParams(CONVERSATION_PARAMS, params).conversationId),
    };
}
