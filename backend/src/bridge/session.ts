// SPDX-License-Identifier: AGPL-3.0-only
// Owns the backend worker and upstream's BackendController, and maps them to RPC v0 (rpc-schema/v0.md).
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
import {ConnectionState, MessageDirection, ReceiverType} from '~/common/enum';
import type {Logger, LoggerFactory} from '~/common/logging';
import type {Conversation} from '~/common/model';
import type {RemoteModelStore} from '~/common/model/utils/model-store';
import type {DbConversationUid} from '~/common/db';
import type {MessageId} from '~/common/network/types';
import {randomMessageId} from '~/common/network/protocol/utils';
import type {RemoteProxy} from '~/common/utils/endpoint';
import type {ReadableStore} from '~/common/utils/store';
import {WritableStore} from '~/common/utils/store';

import {
    ErrorCode,
    RPC_VERSION,
    type BridgeState,
    type ConnectionStateName,
    type Conversation as ConversationDto,
    type LinkingEvent,
    type Message as MessageDto,
    type Notifications,
    type Qr,
    type State,
} from '../../rpc-schema/v0';
import {WorkerEndpoint} from '../host/worker-endpoint';

import {RpcError, type RpcHandlers} from './rpc-server';
import {createStubServices} from './stub-services';

type Notify = <TMethod extends keyof Notifications>(method: TMethod, params: Notifications[TMethod]) => void;
type ConversationStore = RemoteModelStore<Conversation>;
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

const UNLOCK_PARAMS = v.object({password: v.string()});
const PAGE_PARAMS = v.object({
    conversationId: v.string(),
    before: v.string().optional(),
    limit: v.number().optional(),
});
const SEND_TEXT_PARAMS = v.object({conversationId: v.string(), text: v.string()});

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

    public constructor(
        private readonly _appPath: string,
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
            'messages.page': async (params) => await this._pageMessages(parseParams(PAGE_PARAMS, params)),
            'messages.sendText': async (params) =>
                await this._sendText(parseParams(SEND_TEXT_PARAMS, params)),
        };
    }

    /** Start the worker. Afterwards the state is `unlinked` or `locked`. */
    public async start(): Promise<void> {
        const worker = new NodeWorker(path.join(__dirname, 'backend-worker.cjs'), {name: 'Backend Worker'});
        worker.on('error', (error) => {
            this._log.error('Unhandled exception in worker:', error);
            this._setState('error', `Backend worker crashed: ${error.message}`);
        });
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
        const id = await conversationId(conversation);
        this._retained.push(
            lastMessage,
            onChange(conversation, notifyConversation),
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

    private async _conversationDto(conversation: ConversationStore): Promise<ConversationDto> {
        const {view, controller} = conversation.get();
        const id = await conversationId(conversation);
        const receiver = (await controller.receiver()).get();
        const lastMessage = (await controller.lastMessageStore()).get();
        return {
            id,
            type: RECEIVER_TYPE_NAMES[receiver.type],
            // Distribution lists are a stub upstream (DESK-236) and have no name yet.
            name: 'displayName' in receiver.view ? receiver.view.displayName : '',
            ...(receiver.type === ReceiverType.CONTACT ? {identity: receiver.view.identity} : {}),
            unreadCount: view.unreadMessageCount,
            ...(view.lastUpdate !== undefined ? {lastUpdate: view.lastUpdate.toISOString()} : {}),
            ...(lastMessage !== undefined ? {lastMessage: await this._messageDto(lastMessage, id)} : {}),
        };
    }

    private async _messageDto(store: MessageStore, conversationId: string): Promise<MessageDto> {
        const message = store.get();
        const {view} = message;
        const text = 'text' in view ? view.text : 'caption' in view ? view.caption : undefined;
        let directional: Partial<MessageDto>;
        if (message.ctx === MessageDirection.INBOUND) {
            // Only inbound controllers have `sender()`; `ctx` does not narrow the remote controller type.
            const controller = message.controller as unknown as {
                sender: () => Promise<{get: () => {view: {identity: string}}}>;
            };
            const sender = (await controller.sender()).get();
            directional = {direction: 'inbound', senderIdentity: sender.view.identity};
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
        } as MessageDto;
    }

    private async _listConversations(): Promise<ConversationDto[]> {
        const conversations = [...(await this._readyBackend().model.conversations.getAll()).get()];
        const dtos = await Promise.all(conversations.map(async (conversation) => await this._conversationDto(conversation)));
        return dtos.sort((a, b) => (b.lastUpdate ?? '').localeCompare(a.lastUpdate ?? ''));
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
}
