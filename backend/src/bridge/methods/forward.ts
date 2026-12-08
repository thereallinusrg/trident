// SPDX-License-Identifier: AGPL-3.0-only
// Forwarding: `conversations.forwardTargets` and `messages.forward`.
import * as v from '@badrap/valita';

import {AcquaintanceLevel, ActivityState} from '~/common/enum';

import {ErrorCode, type ForwardTarget} from '../../../rpc-schema/v1';
import {
    conversationId,
    type ConversationStore,
    findReceiver,
    getConversation,
    getMessage,
    receiverLookup,
    type SessionContext,
} from '../context';
import {isFileBased} from '../dto/message';
import {canForward, type ForwardReceiver, isForwardTarget} from '../message-rules';
import {RpcError} from '../rpc-server';

export const FORWARD_PARAMS = v.object({
    conversationId: v.string(),
    messageId: v.string(),
    toConversationIds: v.array(v.string()),
});

/** A conversation's receiver for `isForwardTarget`, with what the picker shows. */
async function forwardReceiver(
    ctx: SessionContext,
    conversation: ConversationStore,
    blocked: ReadonlySet<string>,
): Promise<{receiver: ForwardReceiver; target?: Omit<ForwardTarget, 'conversationId'>}> {
    const found = await findReceiver(ctx, await receiverLookup(conversation));
    switch (found.kind) {
        case 'contact': {
            const view = found.contact?.get().view;
            if (view === undefined) {
                return {receiver: {type: 'contact', direct: false, blocked: false, invalid: true}};
            }
            return {
                receiver: {
                    type: 'contact',
                    direct: view.acquaintanceLevel === AcquaintanceLevel.DIRECT,
                    blocked: blocked.has(view.identity),
                    invalid: view.activityState === ActivityState.INVALID,
                },
                target: {type: 'contact', name: view.displayName, identity: view.identity},
            };
        }
        case 'group': {
            const group = found.group?.receiver;
            if (group === undefined) {
                // Gone: not a target, like a group the user left.
                return {receiver: {type: 'group', left: true}};
            }
            return {
                // isGroupReceiverLeft (`ud/common/viewmodel/utils/receiver.ts`), via the view model.
                receiver: {type: 'group', left: group.isLeft},
                target: {type: 'group', name: group.name},
            };
        }
        default:
            return {receiver: {type: 'distribution-list'}};
    }
}

/** Explicitly blocked IDs (isContactReceiverBlocked, `ud/common/viewmodel/utils/receiver.ts`). */
async function blockedIdentities(ctx: SessionContext): Promise<ReadonlySet<string>> {
    // eslint-disable-next-line @typescript-eslint/await-thenable
    const privacy = await ctx.backend().model.user.privacySettings;
    return new Set(privacy.get().view.blockedIdentities?.identities ?? []);
}

/** Desktop's forward dialog list (MessageForwardModal.svelte): own contacts and groups, by name. */
export async function forwardTargets(ctx: SessionContext): Promise<ForwardTarget[]> {
    const backend = ctx.backend();
    const blocked = await blockedIdentities(ctx);
    const conversations = [...(await backend.model.conversations.getAll()).get()];
    const targets = await Promise.all(
        conversations.map(async (conversation) => {
            const {receiver, target} = await forwardReceiver(ctx, conversation, blocked);
            return target !== undefined && isForwardTarget(receiver)
                ? {conversationId: await conversationId(conversation), ...target}
                : undefined;
        }),
    );
    return targets
        .filter((target): target is ForwardTarget => target !== undefined)
        .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Desktop's "Forward" (ReceiverListViewModelController.forwardMessage): a new outbound copy in each conversation.
 * Files are sent from this device's copy, with a new key.
 */
export async function forward(ctx: SessionContext, params: {
    conversationId: string;
    messageId: string;
    toConversationIds: string[];
}): Promise<object> {
    const backend = ctx.backend();
    const toIds = [...new Set(params.toConversationIds)];
    if (toIds.length === 0) {
        throw new RpcError(ErrorCode.INVALID_PARAMS, 'No conversation to forward to');
    }
    const conversation = await getConversation(ctx, params.conversationId);
    const message = (await getMessage(conversation, params.messageId)).get();
    const fileState = isFileBased(message) ? message.view.state : undefined;
    if (!canForward(message.type, fileState)) {
        const notDownloaded = fileState !== undefined && fileState !== 'synced';
        throw new RpcError(
            ErrorCode.NOT_ALLOWED,
            notDownloaded ? 'The file is not downloaded yet' : 'This message can not be forwarded',
            notDownloaded ? 'not-downloaded' : undefined,
        );
    }
    const blocked = await blockedIdentities(ctx);
    const lookups = await Promise.all(
        toIds.map(async (id) => {
            const target = await getConversation(ctx, id);
            if (!isForwardTarget((await forwardReceiver(ctx, target, blocked)).receiver)) {
                throw new RpcError(ErrorCode.NOT_ALLOWED, `Can not forward to conversation ${id}`);
            }
            // eslint-disable-next-line @typescript-eslint/await-thenable
            return await target.get().controller.receiverLookup;
        }),
    );
    // eslint-disable-next-line @typescript-eslint/await-thenable
    const lookup = await conversation.get().controller.receiverLookup;
    const {viewModelController} = await backend.viewModel.receiverList();
    try {
        await viewModelController.forwardMessage({messageId: message.view.id, lookup}, lookups);
    } catch (error) {
        throw new RpcError(ErrorCode.BACKEND_ERROR, `Forwarding failed: ${String(error)}`);
    }
    return {};
}
