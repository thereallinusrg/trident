// SPDX-License-Identifier: AGPL-3.0-only
// Owns the backend worker and upstream's BackendController: start, state, linking, unlock. The RPC v1 methods
// (rpc-schema/v1.md) live in methods/, their DTOs in dto/ and the subscriptions in watch/; they share `SessionContext`.
import * as os from 'node:os';
import * as path from 'node:path';
import * as v8 from 'node:v8';
import {Worker as NodeWorker} from 'node:worker_threads';

import * as v from '@badrap/valita';
import {create as createQrCode} from 'qrcode/lib/core/qrcode';
import {ResettableDelayed} from '@threema/ts-utils/delayed/resettable-delayed';
import {ResolvablePromise} from '@threema/ts-utils/promise/resolvable-promise';

import {APP_CONFIG} from '~/app/config';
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
import {TRANSFER_HANDLER} from '~/common/index';
import type {SystemInfo} from '~/common/electron-ipc';
import {ConnectionState} from '~/common/enum';
import type {Logger, LoggerFactory} from '~/common/logging';
import type {IdentityString} from '~/common/network/types';
import {PROXY_HANDLER, type RemoteProxy} from '~/common/utils/endpoint';
import type {ReadableStore} from '~/common/utils/store';
import {WritableStore} from '~/common/utils/store';

import {
    ErrorCode,
    RPC_VERSION,
    type BridgeState,
    type ConnectionStateName,
    type HeapUsage,
    type LinkingEvent,
    type MemoryUsage,
    type Qr,
    type State,
} from '../../rpc-schema/v1';
import {WorkerEndpoint} from '../host/worker-endpoint';

import {type Notify, parseParams, type SessionContext} from './context';
import type {MediaCache} from './media-cache';
import {contactHandlers} from './methods/contacts';
import {conversationHandlers} from './methods/conversations';
import {deviceHandlers, replaceDefaultDeviceName} from './methods/device';
import {groupHandlers} from './methods/groups';
import {mediaHandlers} from './methods/media';
import {messageHandlers} from './methods/messages';
import {settingsHandlers} from './methods/settings';
import {RpcError, type RpcHandlers} from './rpc-server';
import {createNotificationCreator} from './notification-creator';
import {createStubServices} from './stub-services';
import {createSystemDialogs, type SystemDialogs} from './system-dialogs';
import {ConversationWatcher} from './watch/conversations';

const CONNECTION_STATE_NAMES: Record<ConnectionState, ConnectionStateName> = {
    [ConnectionState.CONNECTING]: 'connecting',
    [ConnectionState.HANDSHAKE]: 'handshake',
    [ConnectionState.PARTIALLY_CONNECTED]: 'partially-connected',
    [ConnectionState.CONNECTED]: 'connected',
    [ConnectionState.DISCONNECTED]: 'disconnected',
};

const UNLOCK_PARAMS = v.object({password: v.string()});
const DIALOG_RESPOND_PARAMS = v.object({id: v.string(), action: v.union(v.literal('confirmed'), v.literal('dismissed'))});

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

export class BridgeSession {
    private _state: BridgeState = 'locked';
    private _identity: IdentityString | undefined;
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
    /** What methods/, dto/ and watch/ get instead of `this`. */
    private readonly _ctx: SessionContext;
    private readonly _watcher: ConversationWatcher;

    public constructor(
        private readonly _appPath: string,
        media: MediaCache,
        private readonly _logging: LoggerFactory,
        private readonly _notify: Notify,
        /** Where the app puts prepared files to send (`messages.sendFiles` deletes them). */
        outbox: string = path.join(os.tmpdir(), 'trident-outbox'),
    ) {
        this._dialogs = createSystemDialogs(
            (method, params) => this._notify(method, params as never),
            this._logging.logger('dialog'),
            (object) => Object.assign(object, {[TRANSFER_HANDLER]: PROXY_HANDLER}),
        );
        this._ctx = {
            log: this._log,
            notify: this._notify,
            media,
            appPath: this._appPath,
            outbox,
            open: new Map(),
            state: () => this._state,
            identity: () => this._identity,
            backend: () => this._readyBackend(),
            stopWorker: async () => {
                this._workerStopping = true;
                await this._worker?.terminate();
            },
        };
        this._watcher = new ConversationWatcher(this._ctx);
    }

    /** Upstream's system dialogs, kept across backend restarts so an app that connects later gets them (#53). */
    private readonly _dialogs: SystemDialogs;

    /** Set before the bridge ends the worker itself (unlink), so its exit isn't a crash. */
    private _workerStopping = false;

    private get _log(): Logger {
        return this._logging.logger('session');
    }

    public get handlers(): RpcHandlers {
        return {
            getState: () => this._getState(),
            'debug.memory': async () => await this._memoryUsage(),
            'dialogs.list': () => this._dialogs.list(),
            'dialogs.respond': (params) => {
                const {id, action} = parseParams(DIALOG_RESPOND_PARAMS, params);
                if (!this._dialogs.respond(id, action)) {
                    throw new RpcError(ErrorCode.NOT_FOUND, `No open dialog ${id}`);
                }
                return {};
            },
            'linking.start': () => this._startLinking(),
            unlock: async (params) => await this._unlock(parseParams(UNLOCK_PARAMS, params).password),
            ...conversationHandlers(this._ctx),
            ...settingsHandlers(this._ctx),
            ...contactHandlers(this._ctx),
            ...groupHandlers(this._ctx),
            ...deviceHandlers(this._ctx),
            ...messageHandlers(this._ctx),
            ...mediaHandlers(this._ctx),
        };
    }

    /** Start the worker. Afterwards the state is `unlinked` or `locked`. */
    public async start(): Promise<void> {
        const worker = new NodeWorker(path.join(__dirname, 'backend-worker.cjs'), {name: 'Backend Worker'});
        worker.on('error', (error) => {
            this._log.error('Unhandled exception in worker:', error);
            this._setState('error', `Backend worker crashed: ${error.message}`);
        });
        // Nothing works without the worker: exit non-zero and let the app start the backend again (#63). Shortly
        // after, so connected clients get the state first.
        worker.on('exit', (code) => {
            if (this._workerStopping) {
                return;
            }
            this._log.error(`Backend worker exited with ${code}`);
            this._setState('error', `Backend worker exited with ${code}`);
            setTimeout(() => process.exit(1), 200);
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
        );

        if (await this._creator.hasIdentity()) {
            // The app may have sent its saved password while the worker loaded (it's `_earlyPassword` now): stay
            // 'unlocking' then, not 'locked' (#136).
            if (this._state !== 'unlocking') {
                this._setState('locked');
            }
            void this._createBackend(endpoint);
        } else {
            this._setState('unlinked');
            this._endpoint = endpoint;
        }
    }

    private _endpoint: ReturnType<typeof createEndpointService> | undefined;
    private _worker: NodeWorker | undefined;

    private async _memoryUsage(): Promise<MemoryUsage> {
        const heap = (stats: v8.HeapInfo): HeapUsage => ({
            used: stats.used_heap_size,
            total: stats.total_heap_size,
            limit: stats.heap_size_limit,
        });
        const {rss, external} = process.memoryUsage();
        // Rejects once the worker has stopped (unlink).
        const workerStats = await this._worker?.getHeapStatistics().catch(() => undefined);
        const worker = workerStats === undefined ? undefined : heap(workerStats);
        return {rss, external, bridge: heap(v8.getHeapStatistics()), ...(worker !== undefined ? {worker} : {})};
    }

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
            // Like Desktop's SetPassword.svelte: only when setting a password, never when unlocking.
            if (password.length < APP_CONFIG.MIN_PASSWORD_LENGTH) {
                throw new RpcError(
                    ErrorCode.INVALID_PARAMS,
                    `The password needs at least ${APP_CONFIG.MIN_PASSWORD_LENGTH} characters`,
                );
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
                    event = {state: state.state, minPasswordLength: APP_CONFIG.MIN_PASSWORD_LENGTH};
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
            // As upstream's CLI does (`ud/cli/services.ts`); only its updater reads them.
            osVersion: os.version(),
            osRelease: os.release(),
            arch: process.arch,
            locale: 'en',
            isSafeStorageAvailable: false,
        };
        const services: ServicesForBackendController = {
            ...createStubServices(this._logging.logger('stub')),
            systemDialog: this._dialogs.service,
            notification: createNotificationCreator(
                async (tag, messageId) => await this._watcher.notificationTarget(tag, messageId),
                (event) => {
                    this._watcher.notified.add(event.messageId);
                    this._notify('notifications.events', event);
                },
                this._logging.logger('notification'),
            ),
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
        try {
            if (await replaceDefaultDeviceName(backend)) {
                this._log.info('Renamed the device from upstream\'s default to Trident');
            }
        } catch (error) {
            this._log.warn('Could not rename the device:', error);
        }
        await this._watcher.watchConversations(backend);
        this._setState('ready');
        this._unlockResult?.resolve();
    }

    private _readyBackend(): BackendController {
        this._requireState('ready');
        return this._backend!;
    }
}
