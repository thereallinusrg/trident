// SPDX-License-Identifier: AGPL-3.0-only
// Owns the backend worker and upstream's BackendController, and maps them to RPC v1 (rpc-schema/v1.md).
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {Worker as NodeWorker} from 'node:worker_threads';

import * as v from '@badrap/valita';
import {create as createQrCode} from 'qrcode/lib/core/qrcode';
import {ResettableDelayed} from '@threema/ts-utils/delayed/resettable-delayed';
import {ResolvablePromise} from '@threema/ts-utils/promise/resolvable-promise';

import {EMOJI_LIST} from '~/app/ui/linking/emoji-list';
import type {ServicesForBackendController} from '~/common/backend';
import type {
    BackendCreator,
    CertificatePinRecoveryHandle,
    LinkingState,
    LoadingState,
} from '~/common/dom/backend';
import {BackendController} from '~/common/dom/backend/controller';
import {createEndpointService, ensureEndpoint} from '~/common/dom/utils/endpoint';
import type {SystemInfo} from '~/common/electron-ipc';
import {
    AcquaintanceLevel,
    ActivityState,
    ConnectionState,
    ImageRenderingType,
    MessageDirection,
    ReceiverType,
    VerificationLevel,
} from '~/common/enum';
import type {Logger, LoggerFactory} from '~/common/logging';
import type {Conversation} from '~/common/model';
import type {RemoteModelStore} from '~/common/model/utils/model-store';
import type {DbContactUid, DbConversationUid, DbGroupReceiverLookup, DbReceiverLookup} from '~/common/db';
import {isDeviceName, isIdentityString, type IdentityString, type MessageId} from '~/common/network/types';
import {randomMessageId} from '~/common/network/protocol/utils';
import type {RemoteProxy} from '~/common/utils/endpoint';
import type {FileBytesAndMediaType} from '~/common/utils/file';
import type {ReadableStore} from '~/common/utils/store';
import {WritableStore} from '~/common/utils/store';
import type {GroupReceiverData} from '~/common/viewmodel/utils/receiver';

import {
    ErrorCode,
    RPC_VERSION,
    type AddContactResult,
    type BridgeState,
    type ConnectionStateName,
    type Contact as ContactDto,
    type Conversation as ConversationDto,
    type FileInfo,
    type Group as GroupDto,
    type LinkingEvent,
    type Location,
    type MediaPart,
    type Message as MessageDto,
    type Notifications,
    type Profile,
    type Qr,
    type State,
} from '../../rpc-schema/v1';
import {WorkerEndpoint} from '../host/worker-endpoint';

import type {CachedMedia, MediaCache} from './media-cache';
import {RpcError, type RpcHandlers} from './rpc-server';
import {createStubServices} from './stub-services';

type Notify = <TMethod extends keyof Notifications>(method: TMethod, params: Notifications[TMethod]) => void;
type ConversationStore = RemoteModelStore<Conversation>;
type ContactStore = NonNullable<Awaited<ReturnType<BackendController['model']['contacts']['getByUid']>>>;
/** A message model store as the endpoint delivers it to this thread. */
type LastMessageStore = Awaited<
    ReturnType<ReturnType<ConversationStore['get']>['controller']['lastMessageStore']>
>;
type MessageStore = NonNullable<ReturnType<LastMessageStore['get']>>;

const CONNECTION_STATE_NAMES: Record<ConnectionState, ConnectionStateName> = {
    [ConnectionState.CONNECTING]: 'connecting',
    [ConnectionState.HANDSHAKE]: 'handshake',
    [ConnectionState.PARTIALLY_CONNECTED]: 'partially-connected',
    [ConnectionState.CONNECTED]: 'connected',
    [ConnectionState.DISCONNECTED]: 'disconnected',
};

const RECEIVER_TYPE_NAMES = {
    [ReceiverType.CONTACT]: 'contact',
    [ReceiverType.DISTRIBUTION_LIST]: 'distribution-list',
    [ReceiverType.GROUP]: 'group',
} as const;

const VERIFICATION_NAMES: Record<VerificationLevel, ContactDto['verification']> = {
    [VerificationLevel.UNVERIFIED]: 'unverified',
    [VerificationLevel.SERVER_VERIFIED]: 'server-verified',
    [VerificationLevel.FULLY_VERIFIED]: 'fully-verified',
};

const ACTIVITY_NAMES: Record<ActivityState, ContactDto['activity']> = {
    [ActivityState.ACTIVE]: 'active',
    [ActivityState.INACTIVE]: 'inactive',
    [ActivityState.INVALID]: 'invalid',
};

const UNLOCK_PARAMS = v.object({password: v.string()});
const PAGE_PARAMS = v.object({
    conversationId: v.string(),
    before: v.string().optional(),
    limit: v.number().optional(),
});
// Desktop's MAX_CONTACT_NAME_BYTES and MAX_GROUP_NAME_BYTES (`ud/app/ui/utils/constants.ts`).
const MAX_NAME_BYTES = 256;
const boundedName = v.string().assert((name) => Buffer.byteLength(name) <= MAX_NAME_BYTES, 'name too long');
const contactName = boundedName.optional();
const ADD_CONTACT_PARAMS = v.object({identity: v.string(), firstName: contactName, lastName: contactName});
const CREATE_GROUP_PARAMS = v.object({name: boundedName, members: v.array(v.string())});
const RENAME_GROUP_PARAMS = v.object({conversationId: v.string(), name: boundedName});
const GROUP_MEMBERS_PARAMS = v.object({conversationId: v.string(), members: v.array(v.string())});
const LEAVE_GROUP_PARAMS = v.object({conversationId: v.string(), delete: v.boolean().optional()});
const RENAME_DEVICE_PARAMS = v.object({name: v.string()});
const SEND_TEXT_PARAMS = v.object({conversationId: v.string(), text: v.string()});
const CONVERSATION_PARAMS = v.object({conversationId: v.string()});
const SEND_FILES_PARAMS = v.object({
    conversationId: v.string(),
    files: v.array(
        v.object({
            path: v.string(),
            mediaType: v.string(),
            fileName: v.string(),
            caption: v.string().optional(),
            sendAsFile: v.boolean().optional(),
            thumbnailPath: v.string().optional(),
            thumbnailMediaType: v.string().optional(),
            width: v.number().optional(),
            height: v.number().optional(),
        }),
    ),
});
type SendFile = v.Infer<typeof SEND_FILES_PARAMS>['files'][number];
const MEDIA_PARAMS = v.object({
    conversationId: v.string(),
    messageId: v.string(),
    part: v.union(v.literal('thumbnail'), v.literal('file')),
});

const FILE_MESSAGE_TYPES: ReadonlySet<string> = new Set(['file', 'image', 'video', 'audio']);

/** The parts of a file message's view and controller the bridge uses (`type` does not narrow remote stores). */
interface FileMessageView {
    readonly fileName?: string;
    readonly fileSize: number;
    readonly mediaType: string;
    readonly thumbnailMediaType?: string;
    readonly thumbnailBlobId?: unknown;
    readonly thumbnailFileData?: unknown;
    readonly state: FileInfo['state'];
    readonly dimensions?: {readonly width: number; readonly height: number};
    readonly animated?: boolean;
    readonly renderingType?: ImageRenderingType;
    readonly duration?: number;
}
interface FileMessageController {
    readonly blob: () => Promise<FileBytesAndMediaType>;
    readonly thumbnailBlob: () => Promise<FileBytesAndMediaType | undefined>;
}

function fileInfo(view: FileMessageView): FileInfo {
    return {
        mediaType: view.mediaType,
        ...(view.fileName !== undefined ? {name: view.fileName} : {}),
        size: view.fileSize,
        ...(view.dimensions !== undefined ? {width: view.dimensions.width, height: view.dimensions.height} : {}),
        ...(view.animated !== undefined ? {animated: view.animated} : {}),
        ...(view.renderingType !== undefined ? {sticker: view.renderingType === ImageRenderingType.STICKER} : {}),
        ...(view.duration !== undefined ? {duration: view.duration} : {}),
        hasThumbnail: view.thumbnailBlobId !== undefined || view.thumbnailFileData !== undefined,
        state: view.state,
    };
}

// Upstream's getTextForLocation (`ud/common/network/protocol/task/common/location.ts`), until DESK-248.
const LOCATION_TEXT =
    /^📍 _Location:_ (.*)\nhttps:\/\/www\.openstreetmap\.org\/\?mlat=(-?[\d.]+)&mlon=(-?[\d.]+)&zoom=\d+$/u;

function parseLocation(text: string): Location | undefined {
    const match = LOCATION_TEXT.exec(text);
    if (match === null) {
        return undefined;
    }
    const [, label = '', lat = '', lon = ''] = match;
    // Without a name or address, upstream puts the coordinates in the label.
    return {lat: Number(lat), lon: Number(lon), ...(label !== `${lat},${lon}` ? {label} : {})};
}

function parseParams<T>(schema: v.Type<T>, params: unknown): T {
    const result = schema.try(params);
    if (!result.ok) {
        throw new RpcError(ErrorCode.INVALID_PARAMS, result.message);
    }
    return result.value;
}

function parseId(value: string, what: string): bigint {
    if (!/^\d+$/u.test(value)) {
        throw new RpcError(ErrorCode.INVALID_PARAMS, `Invalid ${what}: ${value}`);
    }
    return BigInt(value);
}

/** The three emojis the primary device shows to confirm the rendezvous path (LinkingEmojiLoader.svelte). */
function rphEmojis(rph: Iterable<number>): string[] {
    return [...rph]
        .slice(0, 3)
        .map((byte) =>
            (EMOJI_LIST[byte % EMOJI_LIST.length] ?? [])
                .map((codepoint) => String.fromCodePoint(parseInt(codepoint, 16)))
                .join(''),
        );
}

/** `text` as QR modules for the app to draw (Qt 5.6 has no QR library). */
function qrModules(text: string): Qr {
    const {modules} = createQrCode(text, {errorCorrectionLevel: 'L'});
    return {size: modules.size, modules: Array.from(modules.data, (dark) => (dark ? '1' : '0')).join('')};
}

/**
 * Properties of a remote controller are read with `await` (a GET over the endpoint); used
 * synchronously they are proxies.
 */
async function conversationId(conversation: ConversationStore): Promise<string> {
    // eslint-disable-next-line @typescript-eslint/await-thenable
    return String(await conversation.get().controller.uid);
}

/** Calls `callback` on every change, but not with the current value on subscription. */
function onChange<T>(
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

export class BridgeSession {
    private _state: BridgeState = 'locked';
    private _identity: string | undefined;
    private _connection: ConnectionStateName | undefined;
    private _error: string | undefined;
    private _creator: RemoteProxy<BackendCreator> | undefined;
    private _backend: BackendController | undefined;
    /** Set while upstream waits for the key storage password (state `locked`). */
    private _passwordPrompt: ResolvablePromise<string> | undefined;
    /** A password from an `unlock` that came before upstream asked (e.g. the app's saved password at start). */
    private _earlyPassword: string | undefined;
    /** Settles the pending `unlock` call: on ready, or with a wrong-password error. */
    private _unlockResult: ResolvablePromise<void, RpcError> | undefined;
    /** Set while the linking flow waits for the new password. */
    private _linkingPassword: ResolvablePromise<string> | undefined;
    /** Conversations with subscriptions. */
    private readonly _watched = new Set<ConversationStore>();
    /**
     * Remote stores and their unsubscribers. The endpoint releases a remote store (and its
     * subscriptions) once this thread garbage-collects it, so the bridge must hold on to them.
     */
    private readonly _retained: unknown[] = [];
    /** Conversations opened with `conversations.open`: how often, and how to stop watching their messages. */
    private readonly _open = new Map<string, {count: number; release?: () => void}>();

    public constructor(
        private readonly _appPath: string,
        private readonly _media: MediaCache,
        /** Where the app puts prepared files to send; `messages.sendFiles` deletes them afterwards. */
        private readonly _outbox: string,
        private readonly _logging: LoggerFactory,
        private readonly _notify: Notify,
    ) {}

    private get _log(): Logger {
        return this._logging.logger('session');
    }

    public get handlers(): RpcHandlers {
        return {
            getState: () => this._getState(),
            'linking.start': () => this._startLinking(),
            unlock: async (params) => await this._unlock(parseParams(UNLOCK_PARAMS, params).password),
            'conversations.list': async () => await this._listConversations(),
            'conversations.open': async (params) =>
                await this._openConversation(parseParams(CONVERSATION_PARAMS, params).conversationId),
            'conversations.close': (params) =>
                this._closeConversation(parseParams(CONVERSATION_PARAMS, params).conversationId),
            'conversations.markRead': async (params) =>
                await this._markRead(parseParams(CONVERSATION_PARAMS, params).conversationId),
            'contacts.list': async () => await this._listContacts(),
            'contacts.add': async (params) => await this._addContact(parseParams(ADD_CONTACT_PARAMS, params)),
            'groups.get': async (params) =>
                await this._getGroup(parseParams(CONVERSATION_PARAMS, params).conversationId),
            'groups.create': async (params) => await this._createGroup(parseParams(CREATE_GROUP_PARAMS, params)),
            'groups.rename': async (params) => await this._renameGroup(parseParams(RENAME_GROUP_PARAMS, params)),
            'groups.setMembers': async (params) =>
                await this._setGroupMembers(parseParams(GROUP_MEMBERS_PARAMS, params)),
            'groups.leave': async (params) => await this._leaveGroup(parseParams(LEAVE_GROUP_PARAMS, params)),
            'groups.disband': async (params) => await this._disbandGroup(parseParams(LEAVE_GROUP_PARAMS, params)),
            'groups.delete': async (params) =>
                await this._deleteGroup(parseParams(CONVERSATION_PARAMS, params).conversationId),
            'profile.get': async () => await this._getProfile(),
            'device.rename': async (params) => await this._renameDevice(parseParams(RENAME_DEVICE_PARAMS, params).name),
            'device.unlink': async () => await this._unlink(),
            'messages.page': async (params) => await this._pageMessages(parseParams(PAGE_PARAMS, params)),
            'messages.sendText': async (params) =>
                await this._sendText(parseParams(SEND_TEXT_PARAMS, params)),
            'messages.sendFiles': async (params) => await this._sendFiles(parseParams(SEND_FILES_PARAMS, params)),
            'media.fetch': async (params) => await this._fetchMedia(parseParams(MEDIA_PARAMS, params)),
        };
    }

    /** Start the worker. Afterwards the state is `unlinked` or `locked`. */
    public async start(): Promise<void> {
        const worker = new NodeWorker(path.join(__dirname, 'backend-worker.cjs'), {name: 'Backend Worker'});
        worker.on('error', (error) => {
            this._log.error('Unhandled exception in worker:', error);
            this._setState('error', `Backend worker crashed: ${error.message}`);
        });
        this._worker = worker;
        const workerEndpoint = new WorkerEndpoint(worker);

        // Same handshake as app.ts: send the app path, wait for the worker's ready message.
        await new Promise<void>((resolve) => {
            workerEndpoint.addEventListener('message', () => resolve(), {once: true});
            workerEndpoint.postMessage({appPath: this._appPath, oldProfilePath: undefined});
        });

        const endpoint = createEndpointService({logging: this._logging});
        this._creator = endpoint.wrap<BackendCreator>(
            ensureEndpoint(workerEndpoint as never),
            this._logging.logger('com.backend-creator'),
        ) as unknown as RemoteProxy<BackendCreator>;

        if (await this._creator.hasIdentity()) {
            this._setState('locked');
            void this._createBackend(endpoint);
        } else {
            this._setState('unlinked');
            this._endpoint = endpoint;
        }
    }

    private _endpoint: ReturnType<typeof createEndpointService> | undefined;
    private _worker: NodeWorker | undefined;

    private _getState(): State {
        return {
            rpcVersion: RPC_VERSION,
            state: this._state,
            ...(this._identity !== undefined ? {identity: this._identity} : {}),
            ...(this._connection !== undefined ? {connection: this._connection} : {}),
            ...(this._error !== undefined ? {error: this._error} : {}),
        };
    }

    private _setState(state: BridgeState, error?: string): void {
        this._state = state;
        this._error = error;
        this._notify('state.events', this._getState());
    }

    private _requireState(...states: BridgeState[]): void {
        if (!states.includes(this._state)) {
            throw new RpcError(ErrorCode.WRONG_STATE, `Not allowed in state '${this._state}'`);
        }
    }

    private _startLinking(): object {
        this._requireState('unlinked');
        this._setState('linking');
        void this._createBackend(this._endpoint!);
        return {};
    }

    private async _unlock(password: string): Promise<object> {
        if (this._state === 'linking') {
            if (this._linkingPassword === undefined) {
                throw new RpcError(ErrorCode.WRONG_STATE, 'The linking flow is not waiting for a password');
            }
            this._linkingPassword.resolve(password);
            this._linkingPassword = undefined;
            return {};
        }
        this._requireState('locked');
        this._unlockResult = new ResolvablePromise<void, RpcError>({uncaught: 'default'});
        const result = this._unlockResult;
        if (this._passwordPrompt === undefined) {
            this._earlyPassword = password;
        } else {
            this._passwordPrompt.resolve(password);
            this._passwordPrompt = undefined;
        }
        this._setState('unlocking');
        await result;
        return {};
    }

    /** Upstream calls this for the key storage password, again with the last attempt if it was wrong. */
    private async _requestPassword(previouslyAttemptedPassword?: string): Promise<string> {
        const early = this._earlyPassword;
        this._earlyPassword = undefined;
        if (early !== undefined && previouslyAttemptedPassword === undefined) {
            return early;
        }
        this._passwordPrompt = new ResolvablePromise<string>({uncaught: 'default'});
        const prompt = this._passwordPrompt;
        if (previouslyAttemptedPassword !== undefined) {
            this._unlockResult?.reject(new RpcError(ErrorCode.WRONG_PASSWORD, 'Wrong password'));
            this._setState('locked', 'Wrong password');
        }
        return await prompt;
    }

    private _showLinkingWizard(
        linkingState: ReadableStore<LinkingState>,
        userPassword: ResolvablePromise<string>,
        shouldStorePassword: ResolvablePromise<boolean>,
        continueWithoutRestoring: ResolvablePromise<void>,
    ): void {
        linkingState.subscribe((state) => {
            this._log.info(`Linking state: ${state.state}`);
            let event: LinkingEvent | undefined;
            switch (state.state) {
                case 'waiting-for-handshake':
                    event = {state: state.state, joinUri: state.joinUri, qr: qrModules(state.joinUri)};
                    break;
                case 'nominated':
                    event = {state: state.state, emojis: rphEmojis(state.rph)};
                    break;
                case 'syncing':
                    event = {state: state.state, phase: state.phase};
                    break;
                case 'waiting-for-password':
                    shouldStorePassword.resolve(false);
                    this._linkingPassword = userPassword;
                    event = {state: state.state};
                    break;
                case 'waiting-for-old-profile-password':
                case 'restoration-identity-mismatch':
                    // No old profiles on Sailfish: never restore.
                    continueWithoutRestoring.resolve();
                    break;
                case 'registered':
                    event = {state: state.state};
                    break;
                case 'error':
                    event = {state: state.state, type: String(state.type), message: state.message};
                    this._setState('error', `Linking failed: ${state.message}`);
                    break;
                default:
                    break;
            }
            if (event !== undefined) {
                this._notify('linking.events', event);
            }
        });
    }

    private async _createBackend(endpoint: ReturnType<typeof createEndpointService>): Promise<void> {
        const systemInfo: SystemInfo = {
            os: 'linux',
            arch: process.arch,
            locale: 'en',
            isSafeStorageAvailable: false,
        };
        const services: ServicesForBackendController = {
            ...createStubServices(this._logging.logger('stub')),
            endpoint,
            logging: this._logging,
            systemInfo,
        };
        const loadingStateStore = new WritableStore<LoadingState>({state: 'pending'});
        try {
            const [backend] = await BackendController.create(
                undefined,
                services,
                this._creator!,
                loadingStateStore,
                undefined,
                undefined,
                new ResettableDelayed<RemoteProxy<CertificatePinRecoveryHandle>>('CertificatePinRecoveryHandle'),
                new WritableStore<boolean>(false),
                async (linkingState, userPassword, shouldStorePassword, _old, continueWithoutRestoring) => {
                    this._showLinkingWizard(linkingState, userPassword, shouldStorePassword, continueWithoutRestoring);
                    await Promise.resolve();
                },
                async (_shouldStorePassword, previouslyAttemptedPassword) =>
                    await this._requestPassword(previouslyAttemptedPassword),
                async () => await Promise.resolve(false),
                async () => await Promise.reject(new Error('Work credentials are not supported')),
                async () => await Promise.reject(new Error('OnPrem is not supported')),
                async () => await Promise.reject(new Error('Key storage migration failed')),
                async () => await Promise.resolve(false),
            );
            await this._onBackendReady(backend);
        } catch (error) {
            this._log.error('Backend creation failed:', error);
            this._unlockResult?.reject(new RpcError(ErrorCode.BACKEND_ERROR, String(error)));
            this._setState('error', `Backend creation failed: ${String(error)}`);
        }
    }

    private async _onBackendReady(backend: BackendController): Promise<void> {
        this._backend = backend;
        this._identity = backend.user.identity;
        backend.connectionState.subscribe((state) => {
            this._connection = CONNECTION_STATE_NAMES[state];
            if (this._state === 'ready') {
                this._notify('state.events', this._getState());
            }
        });
        await this._watchConversations(backend);
        this._setState('ready');
        this._unlockResult?.resolve();
    }

    private async _watchConversations(backend: BackendController): Promise<void> {
        const conversations = await backend.model.conversations.getAll();
        this._retained.push(
            conversations,
            conversations.subscribe((set) => {
                for (const conversation of set) {
                    if (!this._watched.has(conversation)) {
                        this._watched.add(conversation);
                        void this._watchConversation(conversation);
                    }
                }
            }),
        );
    }

    private async _watchConversation(conversation: ConversationStore): Promise<void> {
        const notifyConversation = (): void =>
            void this._conversationDto(conversation).then(
                (dto) => this._notify('conversations.events', {conversation: dto}),
                (error: unknown) => this._log.error('Conversation update failed:', error),
            );
        const lastMessage = await conversation.get().controller.lastMessageStore();
        const receiver = await this._receiverStore(conversation);
        const id = await conversationId(conversation);
        this._retained.push(
            lastMessage,
            receiver,
            onChange(conversation, notifyConversation),
            // Names (a renamed contact or group) and group membership.
            ...(receiver !== undefined ? [onChange(receiver, notifyConversation)] : []),
            onChange(lastMessage, (message) => {
                if (message === undefined) {
                    return;
                }
                void this._messageDto(message, id).then(
                    (dto) => this._notify('messages.events', {message: dto}),
                    (error: unknown) => this._log.error('Message update failed:', error),
                );
                notifyConversation();
            }),
        );
    }

    private _readyBackend(): BackendController {
        this._requireState('ready');
        return this._backend!;
    }

    private async _getConversation(conversationId: string): Promise<ConversationStore> {
        const uid = parseId(conversationId, 'conversationId') as DbConversationUid;
        const conversation = await this._readyBackend().model.conversations.getByUid(uid);
        if (conversation === undefined) {
            throw new RpcError(ErrorCode.NOT_FOUND, `Unknown conversation: ${conversationId}`);
        }
        return conversation;
    }

    /**
     * Never fetch a group's model store: upstream posts each new view of a store it handed out, and a group's view
     * holds contact stores, which can't be cloned (DataCloneError, the worker dies). Groups go through Desktop's group
     * view model instead, like Desktop's UI.
     */
    private async _receiverLookup(conversation: ConversationStore): Promise<DbReceiverLookup> {
        // eslint-disable-next-line @typescript-eslint/await-thenable
        return await conversation.get().controller.receiverLookup;
    }

    /** A store that changes with the conversation's contact or group (names, members), if any. */
    private async _receiverStore(
        conversation: ConversationStore,
    ): Promise<{subscribe: (subscriber: (value: unknown) => void) => unknown} | undefined> {
        const lookup = await this._receiverLookup(conversation);
        switch (lookup.type) {
            case ReceiverType.CONTACT:
                return await conversation.get().controller.receiver();
            case ReceiverType.GROUP:
                return (await this._readyBackend().viewModel.groupDetail(lookup))?.viewModelStore;
            default:
                return undefined;
        }
    }

    private async _conversationDto(conversation: ConversationStore): Promise<ConversationDto> {
        const {view, controller} = conversation.get();
        const id = await conversationId(conversation);
        const lookup = await this._receiverLookup(conversation);
        let receiver: Pick<ConversationDto, 'name' | 'identity'>;
        if (lookup.type === ReceiverType.CONTACT) {
            const contact = (await controller.receiver()).get().view as {displayName: string; identity: string};
            receiver = {name: contact.displayName, identity: contact.identity};
        } else if (lookup.type === ReceiverType.GROUP) {
            receiver = {name: (await this._groupViewModel(lookup))?.receiver.name ?? ''};
        } else {
            // Distribution lists are a stub upstream (DESK-236) and have no name yet.
            receiver = {name: ''};
        }
        const lastMessage = (await controller.lastMessageStore()).get();
        return {
            id,
            type: RECEIVER_TYPE_NAMES[lookup.type],
            ...receiver,
            unreadCount: view.unreadMessageCount,
            ...(view.lastUpdate !== undefined ? {lastUpdate: view.lastUpdate.toISOString()} : {}),
            ...(lastMessage !== undefined ? {lastMessage: await this._messageDto(lastMessage, id)} : {}),
        };
    }

    private async _messageDto(store: MessageStore, conversationId: string): Promise<MessageDto> {
        const message = store.get();
        const {view} = message;
        const text = 'text' in view ? view.text : 'caption' in view ? view.caption : undefined;
        const location = message.type === 'text' && text !== undefined ? parseLocation(text) : undefined;
        let directional: Partial<MessageDto>;
        if (message.ctx === MessageDirection.INBOUND) {
            // Only inbound controllers have `sender()`; `ctx` does not narrow the remote controller type.
            const controller = message.controller as unknown as {
                sender: () => Promise<{get: () => {view: {identity: string; displayName: string}}}>;
            };
            const sender = (await controller.sender()).get();
            directional = {
                direction: 'inbound',
                senderIdentity: sender.view.identity,
                senderName: sender.view.displayName,
            };
        } else {
            const status =
                view.readAt !== undefined
                    ? 'read'
                    : 'deliveredAt' in view && view.deliveredAt !== undefined
                      ? 'delivered'
                      : 'sentAt' in view && view.sentAt !== undefined
                        ? 'sent'
                        : 'pending';
            directional = {direction: 'outbound', status};
        }
        return {
            id: String(view.id),
            conversationId,
            type: message.type,
            ...(text !== undefined ? {text} : {}),
            createdAt: view.createdAt.toISOString(),
            ...directional,
            ...(FILE_MESSAGE_TYPES.has(message.type) ? {file: fileInfo(view as unknown as FileMessageView)} : {}),
            ...(location !== undefined ? {location} : {}),
        } as MessageDto;
    }

    private async _listConversations(): Promise<ConversationDto[]> {
        const conversations = [...(await this._readyBackend().model.conversations.getAll()).get()];
        const dtos = await Promise.all(conversations.map(async (conversation) => await this._conversationDto(conversation)));
        return dtos.sort((a, b) => (b.lastUpdate ?? '').localeCompare(a.lastUpdate ?? ''));
    }

    /** The contacts Desktop's contact list shows (`receiver-nav/helpers.ts`): added by the user, by name. */
    private async _listContacts(): Promise<ContactDto[]> {
        const contacts = [...(await this._readyBackend().model.contacts.getAll()).get()].filter(
            (contact) => contact.get().view.acquaintanceLevel === AcquaintanceLevel.DIRECT,
        );
        const dtos = await Promise.all(contacts.map(async (contact) => await this._contactDto(contact)));
        return dtos.sort((a, b) => a.name.localeCompare(b.name));
    }

    private async _contactDto(contact: ContactStore): Promise<ContactDto> {
        const {view, controller} = contact.get();
        return {
            identity: view.identity,
            name: view.displayName,
            ...(view.nickname !== undefined ? {nickname: view.nickname} : {}),
            verification: VERIFICATION_NAMES[view.verificationLevel],
            activity: ACTIVITY_NAMES[view.activityState],
            conversationId: await conversationId(await controller.conversation()),
        };
    }

    /** Desktop's ContactAddForm.svelte in one call: look the ID up, then add it or upgrade a group-only contact. */
    private async _addContact(params: {
        identity: string;
        firstName?: string;
        lastName?: string;
    }): Promise<AddContactResult> {
        const backend = this._readyBackend();
        const identity = params.identity.trim().toUpperCase();
        if (!isIdentityString(identity)) {
            throw new RpcError(ErrorCode.INVALID_PARAMS, `Invalid ID: ${params.identity}`);
        }
        const names = {firstName: params.firstName ?? '', lastName: params.lastName ?? ''};
        const {viewModelController} = await backend.viewModel.receiverList();
        // Throws when the directory can't be reached.
        const [lookup] = await viewModelController.lookupContact(new Set([identity]));
        switch (lookup?.type) {
            case 'me':
            case 'invalid':
                return {status: lookup.type === 'me' ? 'own-id' : 'invalid'};
            case 'exists-in-group':
                await viewModelController.updateAcquaintanceLevelAndName(lookup.uid, names);
                break;
            case 'new':
                // 'race': another device added it meanwhile; it exists now either way.
                await viewModelController.createContact({...lookup.contactInit, ...names});
                break;
            default:
                break;
        }
        const contact = await backend.model.contacts.getByIdentity(identity);
        if (contact === undefined) {
            throw new RpcError(ErrorCode.BACKEND_ERROR, `Contact not found after adding: ${identity}`);
        }
        return {status: lookup?.type === 'exists-direct' ? 'already-added' : 'added', contact: await this._contactDto(contact)};
    }

    /** The contacts' uids; group members must be contacts (Desktop picks them from the contact list). */
    private async _contactUids(identities: readonly string[]): Promise<Set<DbContactUid>> {
        const backend = this._readyBackend();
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
    private async _groupDetail(conversationId: string): Promise<{
        lookup: DbGroupReceiverLookup;
        bundle: NonNullable<Awaited<ReturnType<BackendController['viewModel']['groupDetail']>>>;
        receiver: GroupReceiverData;
    }> {
        const lookup = await this._receiverLookup(await this._getConversation(conversationId));
        if (lookup.type !== ReceiverType.GROUP) {
            throw new RpcError(ErrorCode.INVALID_PARAMS, `Not a group: ${conversationId}`);
        }
        const detail = await this._groupViewModel(lookup);
        if (detail === undefined) {
            throw new RpcError(ErrorCode.NOT_FOUND, `Unknown group: ${conversationId}`);
        }
        return {lookup, ...detail};
    }

    private async _groupViewModel(lookup: DbGroupReceiverLookup): Promise<
        | {
              bundle: NonNullable<Awaited<ReturnType<BackendController['viewModel']['groupDetail']>>>;
              receiver: GroupReceiverData;
          }
        | undefined
    > {
        const bundle = await this._readyBackend().viewModel.groupDetail(lookup);
        const data = bundle?.viewModelStore.get();
        return bundle === undefined || data === undefined ? undefined : {bundle, receiver: data.receiver};
    }

    /** Mirrors upstream's checks (`ud/common/model/group.ts`): only the creator edits or disbands, others leave. */
    private static _requireGroupRole(receiver: GroupReceiverData, role: 'creator' | 'member' | 'left'): void {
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

    private async _getGroup(conversationId: string): Promise<GroupDto> {
        const backend = this._readyBackend();
        const {receiver} = await this._groupDetail(conversationId);
        const contactDto = async (identity: IdentityString): Promise<ContactDto | undefined> => {
            const contact = await backend.model.contacts.getByIdentity(identity);
            return contact === undefined ? undefined : await this._contactDto(contact);
        };
        const creator = receiver.creator.type === 'self' ? undefined : await contactDto(receiver.creator.identity);
        const members = await Promise.all(
            receiver.members.flatMap((member) => (member.type === 'contact' ? [contactDto(member.identity)] : [])),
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
    private async _createGroup(params: {name: string; members: string[]}): Promise<{conversationId: string}> {
        const backend = this._readyBackend();
        const members = await this._contactUids(params.members);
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

    private async _renameGroup(params: {conversationId: string; name: string}): Promise<object> {
        const {bundle, receiver} = await this._groupDetail(params.conversationId);
        BridgeSession._requireGroupRole(receiver, 'creator');
        if (!(await bundle.viewModelController.edit({type: 'group', name: params.name.trim()}))) {
            throw new RpcError(ErrorCode.BACKEND_ERROR, 'Renaming the group failed');
        }
        return {};
    }

    /** Desktop's EditGroupMembersModal.svelte: the new set of members, without the creator. */
    private async _setGroupMembers(params: {conversationId: string; members: string[]}): Promise<object> {
        const {lookup, receiver} = await this._groupDetail(params.conversationId);
        BridgeSession._requireGroupRole(receiver, 'creator');
        const members = await this._contactUids(params.members);
        const edit = await this._readyBackend().viewModel.groupEdit(lookup);
        if (edit === undefined || !(await edit.viewModelController.setMembers(members))) {
            throw new RpcError(ErrorCode.BACKEND_ERROR, 'Changing the members failed');
        }
        return {};
    }

    private async _leaveGroup(params: {conversationId: string; delete?: boolean}): Promise<object> {
        const {bundle, receiver} = await this._groupDetail(params.conversationId);
        BridgeSession._requireGroupRole(receiver, 'member');
        if (!(await bundle.viewModelController.leave(params.delete === true ? 'leave-and-delete' : 'leave'))) {
            throw new RpcError(ErrorCode.BACKEND_ERROR, 'Leaving the group failed');
        }
        return {};
    }

    private async _disbandGroup(params: {conversationId: string; delete?: boolean}): Promise<object> {
        const {bundle, receiver} = await this._groupDetail(params.conversationId);
        BridgeSession._requireGroupRole(receiver, 'creator');
        if (!(await bundle.viewModelController.disband(params.delete === true ? 'disband-and-delete' : 'disband'))) {
            throw new RpcError(ErrorCode.BACKEND_ERROR, 'Disbanding the group failed');
        }
        return {};
    }

    private async _deleteGroup(conversationId: string): Promise<object> {
        const {bundle, receiver} = await this._groupDetail(conversationId);
        BridgeSession._requireGroupRole(receiver, 'left');
        if (!(await bundle.viewModelController.delete())) {
            throw new RpcError(ErrorCode.BACKEND_ERROR, 'Deleting the group failed');
        }
        return {};
    }

    private async _getProfile(): Promise<Profile> {
        const backend = this._readyBackend();
        // eslint-disable-next-line @typescript-eslint/await-thenable
        const settings = await backend.model.user.devicesSettings;
        return {identity: backend.user.identity, deviceName: settings.get().view.deviceName};
    }

    /** Like Desktop's DevicesSettings.svelte: reconnect, so the mediator gets the new name. */
    private async _renameDevice(name: string): Promise<object> {
        const backend = this._readyBackend();
        const trimmed = name.trim();
        if (!isDeviceName(trimmed)) {
            throw new RpcError(ErrorCode.INVALID_PARAMS, 'Empty device name');
        }
        // eslint-disable-next-line @typescript-eslint/await-thenable
        const settings = await backend.model.user.devicesSettings;
        await settings.get().controller.update({deviceName: trimmed});
        await backend.connectionManager.disconnect();
        return {};
    }

    /**
     * Desktop's "Remove ID and data" (DeleteProfileModal.svelte): drop this device from the mediator, delete the
     * profile, restart. The app restarts the backend, which comes up `unlinked`.
     */
    private async _unlink(): Promise<object> {
        const backend = this._readyBackend();
        try {
            await backend.connectionManager.selfKickFromMediator();
        } catch (error) {
            throw new RpcError(ErrorCode.BACKEND_ERROR, `Unlinking failed: ${String(error)}`);
        }
        this._log.info('Unlinked; deleting the profile');
        await this._worker?.terminate();
        // Everything upstream keeps (data/, temp/); the socket stays until we exit.
        for (const entry of fs.readdirSync(this._appPath, {withFileTypes: true})) {
            if (!entry.isSocket()) {
                fs.rmSync(path.join(this._appPath, entry.name), {recursive: true, force: true});
            }
        }
        // After the response is sent.
        setTimeout(() => process.exit(0), 200);
        return {};
    }

    private async _pageMessages(params: {conversationId: string; before?: string; limit?: number}): Promise<MessageDto[]> {
        const conversation = await this._getConversation(params.conversationId);
        const limit = Math.max(1, Math.min(params.limit ?? 50, 500));
        const all = [...(await conversation.get().controller.getAllMessages()).get()]
            .map((store) => ({store, ordinal: store.get().view.ordinal, id: String(store.get().view.id)}))
            .sort((a, b) => a.ordinal - b.ordinal);
        let end = all.length;
        if (params.before !== undefined) {
            end = all.findIndex(({id}) => id === params.before);
            if (end === -1) {
                throw new RpcError(ErrorCode.NOT_FOUND, `Unknown message: ${params.before}`);
            }
        }
        const page = all.slice(Math.max(0, end - limit), end);
        return await Promise.all(page.map(async ({store}) => await this._messageDto(store, params.conversationId)));
    }

    /** Push `messages.events` for every message of the conversation, not just its last one. */
    private async _openConversation(conversationId: string): Promise<object> {
        const open = this._open.get(conversationId);
        if (open !== undefined) {
            open.count++;
            return {};
        }
        const entry: {count: number; release?: () => void} = {count: 1};
        this._open.set(conversationId, entry);
        try {
            const conversation = await this._getConversation(conversationId);
            const messages = await conversation.get().controller.getAllMessages();
            const watched = new Map<MessageStore, () => void>();
            const unsubscribeSet = messages.subscribe((set) => {
                for (const store of set) {
                    if (!watched.has(store)) {
                        watched.set(
                            store,
                            // The value isn't used; the union of store types defeats inference.
                            onChange(store as {subscribe: (subscriber: (value: unknown) => void) => unknown}, () =>
                                void this._messageDto(store, conversationId).then(
                                    (dto) => this._notify('messages.events', {message: dto}),
                                    (error: unknown) => this._log.error('Message update failed:', error),
                                ),
                            ) as () => void,
                        );
                    }
                }
            }) as () => void;
            entry.release = () => {
                unsubscribeSet();
                for (const unsubscribe of watched.values()) {
                    unsubscribe();
                }
                // Keep `messages` reachable until here: the endpoint drops a remote store once it's collected.
                void messages;
            };
        } catch (error) {
            this._open.delete(conversationId);
            throw error;
        }
        if (entry.count === 0) {
            this._release(conversationId, entry);
        }
        return {};
    }

    private _closeConversation(conversationId: string): object {
        const entry = this._open.get(conversationId);
        if (entry !== undefined && --entry.count === 0 && entry.release !== undefined) {
            this._release(conversationId, entry);
        }
        return {};
    }

    private _release(conversationId: string, entry: {release?: () => void}): void {
        this._open.delete(conversationId);
        entry.release?.();
    }

    /** Like Desktop's `markAllMessagesAsRead` (`ud/common/viewmodel/conversation/main/controller`). */
    private async _markRead(conversationId: string): Promise<object> {
        const conversation = await this._getConversation(conversationId);
        await conversation.get().controller.read.fromLocal(new Date());
        return {};
    }

    private async _fetchMedia(params: {
        conversationId: string;
        messageId: string;
        part: MediaPart;
    }): Promise<CachedMedia> {
        const conversation = await this._getConversation(params.conversationId);
        const id = parseId(params.messageId, 'messageId') as MessageId;
        const store = await conversation.get().controller.getMessage(id);
        if (store === undefined) {
            throw new RpcError(ErrorCode.NOT_FOUND, `Unknown message: ${params.messageId}`);
        }
        const message = store.get();
        if (!FILE_MESSAGE_TYPES.has(message.type)) {
            throw new RpcError(ErrorCode.MEDIA_UNAVAILABLE, `Not a file message: ${params.messageId}`);
        }
        const controller = message.controller as unknown as FileMessageController;
        return await this._media.get(`${params.conversationId}-${params.messageId}-${params.part}`, async () => {
            let result: FileBytesAndMediaType | undefined;
            try {
                result = params.part === 'file' ? await controller.blob() : await controller.thumbnailBlob();
            } catch (error) {
                throw new RpcError(ErrorCode.MEDIA_UNAVAILABLE, `Download failed: ${String(error)}`);
            }
            if (result === undefined) {
                throw new RpcError(ErrorCode.MEDIA_UNAVAILABLE, 'The message has no thumbnail');
            }
            return {bytes: result.bytes as Uint8Array, mediaType: result.mediaType};
        });
    }

    private async _sendText(params: {conversationId: string; text: string}): Promise<{messageId: string}> {
        if (params.text.trim() === '') {
            throw new RpcError(ErrorCode.INVALID_PARAMS, 'Empty text');
        }
        const conversation = await this._getConversation(params.conversationId);
        const id: MessageId = randomMessageId({randomBytes: (buffer) => crypto.getRandomValues(buffer)});
        await conversation.get().controller.addMessage.fromLocal({
            direction: MessageDirection.OUTBOUND,
            id,
            createdAt: new Date(),
            type: 'text',
            text: params.text,
        });
        return {messageId: String(id)};
    }

    /** A file to send: below $HOME (the app's outbox, or where the user picked it), within upstream's size limit. */
    private static _readFile(file: string): Uint8Array {
        let real: string;
        try {
            real = fs.realpathSync(file);
        } catch {
            throw new RpcError(ErrorCode.INVALID_PARAMS, `No such file: ${file}`);
        }
        if (!real.startsWith(`${fs.realpathSync(os.homedir())}/`)) {
            throw new RpcError(ErrorCode.INVALID_PARAMS, `Not below $HOME: ${file}`);
        }
        if (fs.statSync(real).size > import.meta.env.MAX_FILE_MESSAGE_BYTES) {
            throw new RpcError(ErrorCode.INVALID_PARAMS, `Too large: ${file}`);
        }
        return fs.readFileSync(real);
    }

    /**
     * Desktop's media message dialog (`ud/app/ui/modal/media-message`) after its preparation, which the app does
     * (scaling, thumbnails). One message per file; with several, upstream groups them by a correlation ID.
     */
    private async _sendFiles(params: {conversationId: string; files: SendFile[]}): Promise<object> {
        try {
            if (params.files.length === 0) {
                throw new RpcError(ErrorCode.INVALID_PARAMS, 'No files');
            }
            const conversation = await this._getConversation(params.conversationId);
            const files = params.files.map((file) => {
                if (file.caption !== undefined && Buffer.byteLength(file.caption) > import.meta.env.MAX_FILE_MESSAGE_CAPTION_BYTES) {
                    throw new RpcError(ErrorCode.INVALID_PARAMS, 'Caption too long');
                }
                const bytes = BridgeSession._readFile(file.path);
                return {
                    bytes,
                    fileName: file.fileName,
                    fileSize: bytes.byteLength,
                    mediaType: file.mediaType,
                    sendAsFile: file.sendAsFile ?? false,
                    ...(file.caption !== undefined && file.caption.trim() !== '' ? {caption: file.caption} : {}),
                    ...(file.thumbnailPath !== undefined
                        ? {
                              thumbnailBytes: BridgeSession._readFile(file.thumbnailPath),
                              thumbnailMediaType: file.thumbnailMediaType ?? 'image/jpeg',
                          }
                        : {}),
                    ...(file.width !== undefined && file.height !== undefined
                        ? {dimensions: {width: file.width, height: file.height}}
                        : {}),
                };
            });
            const bundle = await this._readyBackend().viewModel.conversation(
                await this._receiverLookup(conversation),
            );
            if (bundle === undefined) {
                throw new RpcError(ErrorCode.NOT_FOUND, `Unknown conversation: ${params.conversationId}`);
            }
            try {
                await bundle.viewModelController.sendMessage({type: 'files', files});
            } catch (error) {
                throw new RpcError(ErrorCode.BACKEND_ERROR, `Sending failed: ${String(error)}`);
            }
            return {};
        } finally {
            // The prepared copies are single-use, sent or not.
            for (const file of params.files) {
                for (const candidate of [file.path, file.thumbnailPath]) {
                    if (candidate !== undefined && path.resolve(candidate).startsWith(`${this._outbox}/`)) {
                        fs.rmSync(candidate, {force: true});
                    }
                }
            }
        }
    }

}
