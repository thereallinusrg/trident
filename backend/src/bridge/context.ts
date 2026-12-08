// SPDX-License-Identifier: AGPL-3.0-only
// The context object, store types and lookups shared by the bridge's methods, DTOs and watchers.
import * as v from '@badrap/valita';

import type {BackendController} from '~/common/dom/backend/controller';
import {ReceiverType} from '~/common/enum';
import type {Logger} from '~/common/logging';
import type {Conversation} from '~/common/model';
import type {RemoteModelStore} from '~/common/model/utils/model-store';
import type {
    DbContactReceiverLookup,
    DbConversationUid,
    DbGroupReceiverLookup,
    DbReceiverLookup,
} from '~/common/db';
import {FEATURE_MASK_FLAG, type IdentityString, type MessageId} from '~/common/network/types';
import type {GroupReceiverData} from '~/common/viewmodel/utils/receiver';

import {
    ErrorCode,
    type BridgeState,
    type Notifications,
} from '../../rpc-schema/v1';

import type {MediaCache} from './media-cache';
import type {ReceiverState} from './message-rules';
import {RpcError} from './rpc-server';
import {receiverOf, type Receiver, type TaggedLookup} from './receivers';

export type Notify = <TMethod extends keyof Notifications>(method: TMethod, params: Notifications[TMethod]) => void;
export type ConversationStore = RemoteModelStore<Conversation>;
/** A group's detail view model, the only way to a group (see `receivers.ts`). */
export interface GroupViewModel {
    readonly bundle: NonNullable<Awaited<ReturnType<BackendController['viewModel']['groupDetail']>>>;
    readonly receiver: GroupReceiverData;
}
export type ProfilePictureStore = NonNullable<Awaited<ReturnType<BackendController['model']['groups']['getProfilePicture']>>>;
export type ContactStore = NonNullable<Awaited<ReturnType<BackendController['model']['contacts']['getByUid']>>>;
/** A message model store as the endpoint delivers it to this thread. */
export type LastMessageStore = Awaited<
    ReturnType<ReturnType<ConversationStore['get']>['controller']['lastMessageStore']>
>;
export type MessageStore = NonNullable<ReturnType<LastMessageStore['get']>>;
export type ConversationBundle = NonNullable<Awaited<ReturnType<BackendController['viewModel']['conversation']>>>;
export type ConversationViewModelStore = ConversationBundle['viewModelStore'];
/** What `can` is computed from: upstream's conversation view model (Desktop's UI reads the same). */
export interface ConversationContext {
    readonly receiver: ReceiverState;
    readonly emojiReactions: boolean;
    readonly edits: boolean;
    readonly deletes: boolean;
}

export interface OpenConversation {
    count: number;
    release?: () => void;
    viewModel?: ConversationViewModelStore;
}

/**
 * What the RPC methods, DTO builders and watchers share instead of `this` (#59). BridgeSession owns the state; the
 * functions read it through here.
 */
export interface SessionContext {
    readonly log: Logger;
    readonly notify: Notify;
    readonly media: MediaCache;
    /** Upstream's profile directory (data/, temp/) and the socket. */
    readonly appPath: string;
    /** Where the app puts prepared files to send (`messages.sendFiles` deletes them). */
    readonly outbox: string;
    /**
     * Conversations opened with `conversations.open`: how often, how to stop watching their messages, and their
     * view model (kept up to date by the endpoint while held).
     */
    readonly open: Map<string, OpenConversation>;
    readonly state: () => BridgeState;
    /** The user's own ID, once the backend is ready. */
    readonly identity: () => IdentityString | undefined;
    /** The backend; WRONG_STATE unless the state is `ready`. */
    readonly backend: () => BackendController;
    /** Ends the worker on purpose (unlink), so that its exit isn't taken for a crash. */
    readonly stopWorker: () => Promise<void>;
}

export const CONVERSATION_PARAMS = v.object({conversationId: v.string()});

export function parseParams<T>(schema: v.Type<T>, params: unknown): T {
    const result = schema.try(params);
    if (!result.ok) {
        throw new RpcError(ErrorCode.INVALID_PARAMS, result.message);
    }
    return result.value;
}

export function parseId(value: string, what: string): bigint {
    if (!/^\d+$/u.test(value)) {
        throw new RpcError(ErrorCode.INVALID_PARAMS, `Invalid ${what}: ${value}`);
    }
    return BigInt(value);
}

/**
 * Properties of a remote controller are read with `await` (a GET over the endpoint); used
 * synchronously they are proxies.
 */
export async function conversationId(conversation: ConversationStore): Promise<string> {
    // eslint-disable-next-line @typescript-eslint/await-thenable
    return String(await conversation.get().controller.uid);
}

/** Calls `callback` on every change, but not with the current value on subscription. */
export function onChange<T>(
    store: {subscribe: (subscriber: (value: T) => void) => unknown},
    callback: (value: T) => void,
): unknown {
    let initial = true;
    return store.subscribe((value) => {
        if (initial) {
            initial = false;
            return;
        }
        callback(value);
    });
}

/** `can` inputs from upstream's conversation view model; `undefined` once the conversation is gone. */
export function conversationContext(
    viewModel: ReturnType<ConversationViewModelStore['get']>,
): ConversationContext | undefined {
    if (viewModel === undefined) {
        return undefined;
    }
    const {receiver} = viewModel;
    let state: ReceiverState;
    switch (receiver.type) {
        case 'contact':
            state = {type: 'contact', isDisabled: receiver.isDisabled, isBlocked: receiver.isBlocked};
            break;
        case 'group':
            state = {
                type: 'group',
                isDisabled: receiver.isDisabled,
                isLeft: receiver.isLeft,
                // isNotesGroup (`ud/app/ui/utils/receiver.ts`)
                isNotes: receiver.creator.type === 'self' && receiver.members.length === 0,
            };
            break;
        default:
            state = {type: 'distribution-list'};
            break;
    }
    return {
        receiver: state,
        emojiReactions: viewModel.supportedFeatures.get(FEATURE_MASK_FLAG.EMOJI_REACTION_SUPPORT)?.supported ?? false,
        edits: viewModel.supportedFeatures.get(FEATURE_MASK_FLAG.EDIT_MESSAGE_SUPPORT)?.supported ?? false,
        deletes: viewModel.supportedFeatures.get(FEATURE_MASK_FLAG.DELETED_MESSAGES_SUPPORT)?.supported ?? false,
    };
}

export async function getConversation(ctx: SessionContext, conversationId: string): Promise<ConversationStore> {
    const uid = parseId(conversationId, 'conversationId') as DbConversationUid;
    const conversation = await ctx.backend().model.conversations.getByUid(uid);
    if (conversation === undefined) {
        throw new RpcError(ErrorCode.NOT_FOUND, `Unknown conversation: ${conversationId}`);
    }
    return conversation;
}

export async function getMessage(conversation: ConversationStore, messageId: string): Promise<MessageStore> {
    const id = parseId(messageId, 'messageId') as MessageId;
    const store = await conversation.get().controller.getMessage(id);
    if (store === undefined) {
        throw new RpcError(ErrorCode.NOT_FOUND, `Unknown message: ${messageId}`);
    }
    return store;
}

/**
 * Never fetch a group's model store: upstream posts each new view of a store it handed out, and a group's view
 * holds contact stores, which can't be cloned (DataCloneError, the worker dies). Groups go through Desktop's group
 * view model instead, like Desktop's UI.
 */
export async function receiverLookup(conversation: ConversationStore): Promise<DbReceiverLookup> {
    // eslint-disable-next-line @typescript-eslint/await-thenable
    return await conversation.get().controller.receiverLookup;
}

/**
 * The conversation's contact or group (`receivers.ts`): a contact's model store, a group's detail view model, and
 * the profile picture as Desktop's ProfilePictureService gets it (`ud/common/dom/ui/profile-picture.ts`).
 */
export async function findReceiver(
    ctx: SessionContext,
    lookup: DbReceiverLookup,
    withPicture = false,
): Promise<Receiver<ContactStore, GroupViewModel, ProfilePictureStore>> {
    const backend = ctx.backend();
    let tagged: TaggedLookup<DbContactReceiverLookup, DbGroupReceiverLookup>;
    switch (lookup.type) {
        case ReceiverType.CONTACT:
            tagged = {kind: 'contact', lookup};
            break;
        case ReceiverType.GROUP:
            tagged = {kind: 'group', lookup};
            break;
        default:
            tagged = {kind: 'distribution-list'};
    }
    return await receiverOf(
        tagged,
        {
            contact: async (contact) => await backend.model.contacts.getByUid(contact.uid),
            // eslint-disable-next-line @typescript-eslint/await-thenable
            contactPicture: async (contact) => await contact.get().controller.profilePicture,
            groupDetail: async (group) => await groupViewModel(ctx, group),
            groupPicture: async (group) => await backend.model.groups.getProfilePicture(group.uid),
        },
        withPicture,
    );
}

export async function groupViewModel(ctx: SessionContext, lookup: DbGroupReceiverLookup): Promise<GroupViewModel | undefined> {
    const bundle = await ctx.backend().viewModel.groupDetail(lookup);
    const data = bundle?.viewModelStore.get();
    return bundle === undefined || data === undefined ? undefined : {bundle, receiver: data.receiver};
}

/** Desktop's conversation view model and its controller; the worker caches them per conversation. */
export async function conversationBundle(ctx: SessionContext, conversation: ConversationStore): Promise<ConversationBundle> {
    // eslint-disable-next-line @typescript-eslint/await-thenable
    const lookup = await conversation.get().controller.receiverLookup;
    const bundle = await ctx.backend().viewModel.conversation(lookup);
    if (bundle === undefined) {
        throw new RpcError(ErrorCode.NOT_FOUND, 'The conversation is gone');
    }
    return bundle;
}

/** Desktop's conversation view model. */
export async function conversationViewModel(ctx: SessionContext, conversation: ConversationStore): Promise<ConversationViewModelStore> {
    return (await conversationBundle(ctx, conversation)).viewModelStore;
}

export function openActionContext(ctx: SessionContext, conversationId: string): ConversationContext | undefined {
    const viewModel = ctx.open.get(conversationId)?.viewModel;
    return viewModel === undefined ? undefined : conversationContext(viewModel.get());
}

export async function actionContext(ctx: SessionContext, conversationId: string, conversation: ConversationStore): Promise<ConversationContext> {
    const context =
        openActionContext(ctx, conversationId) ??
        conversationContext((await conversationViewModel(ctx, conversation)).get());
    if (context === undefined) {
        throw new RpcError(ErrorCode.NOT_FOUND, `The conversation is gone: ${conversationId}`);
    }
    return context;
}
