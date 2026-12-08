// SPDX-License-Identifier: AGPL-3.0-only
// Owns the backend worker and upstream's BackendController, and maps them to RPC v1 (rpc-schema/v1.md).
import {createHash} from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {Worker as NodeWorker} from 'node:worker_threads';

import * as v from '@badrap/valita';
import {create as createQrCode} from 'qrcode/lib/core/qrcode';
import {ResettableDelayed} from '@threema/ts-utils/delayed/resettable-delayed';
import {u64ToHexLe} from '@threema/ts-utils/number/u64-to-hex-le';
import {ResolvablePromise} from '@threema/ts-utils/promise/resolvable-promise';

import {APP_CONFIG} from '~/app/config';
import type {I18nType} from '~/app/ui/i18n-types';
import {EMOJI_LIST} from '~/app/ui/linking/emoji-list';
import {getGroupReceiverDataMemberCount} from '~/app/ui/components/partials/group-detail/internal/group-content/helpers';
import {sanitizeAndParseTextToHtml} from '~/app/ui/utils/text';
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
import {
    AcquaintanceLevel,
    ActivityState,
    ConnectionState,
    ConversationCategory,
    ConversationVisibility,
    GroupUserState,
    ImageRenderingType,
    MessageDirection,
    ReceiverType,
    VerificationLevel,
} from '~/common/enum';
import type {Logger, LoggerFactory} from '~/common/logging';
import type {Conversation} from '~/common/model';
import type {RemoteModelStore} from '~/common/model/utils/model-store';
import type {
    DbContactReceiverLookup,
    DbContactUid,
    DbConversationUid,
    DbGroupReceiverLookup,
    DbReceiverLookup,
} from '~/common/db';
import {
    ensureEmojiReaction,
    FEATURE_MASK_FLAG,
    isDeviceName,
    isIdentityString,
    type IdentityString,
    type MessageId,
} from '~/common/network/types';
import {randomMessageId} from '~/common/network/protocol/utils';
import {PROXY_HANDLER, type RemoteProxy} from '~/common/utils/endpoint';
import {isSingleUnicodeEmoji} from '~/common/utils/emoji';
import {EVERYONE_IDENTITY_STRING, getMentionedIdentities} from '~/common/utils/mentions';
import type {AnyMention} from '~/common/viewmodel/utils/mentions';
import type {FileBytesAndMediaType} from '~/common/utils/file';
import type {ReadableStore} from '~/common/utils/store';
import {WritableStore} from '~/common/utils/store';
import type {GroupReceiverData} from '~/common/viewmodel/utils/receiver';

import {
    ErrorCode,
    RPC_VERSION,
    type AddContactResult,
    type Avatar,
    type BridgeState,
    type ConnectionStateName,
    type Contact as ContactDto,
    type Conversation as ConversationDto,
    type FileInfo,
    type ForwardTarget,
    type Group as GroupDto,
    type LinkingEvent,
    type Location,
    type MediaPart,
    type Message as MessageDto,
    type MessageActions,
    type MessageDetails,
    type Notifications,
    type Profile,
    type Qr,
    type Quote,
    type Settings,
    type State,
} from '../../rpc-schema/v1';
import {WorkerEndpoint} from '../host/worker-endpoint';

import type {CachedMedia, MediaCache} from './media-cache';
import {
    canDeleteForEveryone,
    canDeleteForMe,
    canEdit,
    canForward,
    canQuote,
    type EditableMessage,
    editTextProblem,
    type ForwardReceiver,
    isForwardTarget,
    reactionAction,
    reactMode,
    type ReceiverState,
    mustSendAsFile,
    sendFileProblem,
    splitText,
} from './message-rules';
import {RpcError, type RpcHandlers} from './rpc-server';
import {createNotificationCreator, type NotificationTarget} from './notification-creator';
import {receiverOf, type Receiver, type TaggedLookup} from './receivers';
import {outboxFile, sendablePath} from './send-paths';
import {createStubServices} from './stub-services';
import {createSystemDialogs, type SystemDialogs} from './system-dialogs';
import {desktopHtmlToStyledText, hasFormatting, mentionsAsText} from './text-html';

type Notify = <TMethod extends keyof Notifications>(method: TMethod, params: Notifications[TMethod]) => void;
type ConversationStore = RemoteModelStore<Conversation>;
/** A group's detail view model, the only way to a group (see `receivers.ts`). */
interface GroupViewModel {
    readonly bundle: NonNullable<Awaited<ReturnType<BackendController['viewModel']['groupDetail']>>>;
    readonly receiver: GroupReceiverData;
}
type ProfilePictureStore = NonNullable<Awaited<ReturnType<BackendController['model']['groups']['getProfilePicture']>>>;
type ContactStore = NonNullable<Awaited<ReturnType<BackendController['model']['contacts']['getByUid']>>>;
/** A message model store as the endpoint delivers it to this thread. */
type LastMessageStore = Awaited<
    ReturnType<ReturnType<ConversationStore['get']>['controller']['lastMessageStore']>
>;
type MessageStore = NonNullable<ReturnType<LastMessageStore['get']>>;
type ConversationViewModelStore = NonNullable<
    Awaited<ReturnType<BackendController['viewModel']['conversation']>>
>['viewModelStore'];

/** What `can` is computed from: upstream's conversation view model (Desktop's UI reads the same). */
interface ConversationContext {
    readonly receiver: ReceiverState;
    readonly emojiReactions: boolean;
    readonly edits: boolean;
    readonly deletes: boolean;
}

/** Desktop shortens quotes to 250 characters (RegularMessage.svelte, getTextContent). */
const MAX_QUOTE_LENGTH = 250;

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
const GET_CONTACT_PARAMS = v.object({identity: v.string()});
const CREATE_GROUP_PARAMS = v.object({name: boundedName, members: v.array(v.string())});
const RENAME_GROUP_PARAMS = v.object({conversationId: v.string(), name: boundedName});
const GROUP_MEMBERS_PARAMS = v.object({conversationId: v.string(), members: v.array(v.string())});
const LEAVE_GROUP_PARAMS = v.object({conversationId: v.string(), delete: v.boolean().optional()});
const RENAME_DEVICE_PARAMS = v.object({name: v.string()});
const UNLINK_PARAMS = v.object({force: v.boolean().optional()});
const DIALOG_RESPOND_PARAMS = v.object({id: v.string(), action: v.union(v.literal('confirmed'), v.literal('dismissed'))});
const SEND_TEXT_PARAMS = v.object({
    conversationId: v.string(),
    text: v.string(),
    quotedMessageId: v.string().optional(),
});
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
type SendFilesParams = v.Infer<typeof SEND_FILES_PARAMS>;
const FORWARD_PARAMS = v.object({
    conversationId: v.string(),
    messageId: v.string(),
    toConversationIds: v.array(v.string()),
});
const MESSAGE_PARAMS = v.object({conversationId: v.string(), messageId: v.string()});
const EDIT_PARAMS = v.object({conversationId: v.string(), messageId: v.string(), text: v.string()});
const DELETE_PARAMS = v.object({
    conversationId: v.string(),
    messageId: v.string(),
    forEveryone: v.boolean().optional(),
});
const REACT_PARAMS = v.object({
    conversationId: v.string(),
    messageId: v.string(),
    emoji: v.string(),
    withdraw: v.boolean().optional(),
});
const CONVERSATION_PARAMS = v.object({conversationId: v.string()});
const SETTINGS_PARAMS = v.object({
    autoDownload: v.union(v.literal('off'), v.literal('restricted'), v.literal('always')).optional(),
});
// mirrors ud/common/settings/media.ts (RESTRICTED_DOWNLOAD_SIZE_IN_MB)
const RESTRICTED_DOWNLOAD_SIZE_IN_MB = 10;
const VISIBILITY_NAMES: Record<ConversationVisibility, ConversationDto['visibility']> = {
    [ConversationVisibility.SHOW]: 'show',
    [ConversationVisibility.PINNED]: 'pinned',
    [ConversationVisibility.ARCHIVED]: 'archived',
};
const VISIBILITY_PARAMS = v.object({
    conversationId: v.string(),
    visibility: v.union(v.literal('show'), v.literal('pinned'), v.literal('archived')),
});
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

/** The parts of a message view the bridge reads for reactions, quotes and edits (deleted messages lack them). */
interface CommonMessageView {
    readonly reactions?: readonly {readonly reaction: string; readonly senderIdentity: string; readonly reactionAt: Date}[];
    readonly history?: readonly {readonly editedAt: Date; readonly text: string}[];
    readonly lastEditedAt?: Date;
    readonly quotedMessageId?: MessageId;
}

/** Reaction methods of a non-deleted message's controller, as the endpoint delivers them. */
interface ReactionController {
    readonly addReaction: {readonly fromLocal: (reaction: string, reactedAt: Date) => Promise<void>};
    readonly withdrawReaction: {
        readonly fromLocal: (reaction: string) => Promise<void>;
        readonly direct: (reaction: string, sender: string) => Promise<void>;
    };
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

/** `can` inputs from upstream's conversation view model; `undefined` once the conversation is gone. */
function conversationContext(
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

function messageActions(context: ConversationContext, message: EditableMessage): MessageActions {
    const deleted = message.type === 'deleted';
    const now = Date.now();
    return {
        react: reactMode(context.receiver, message.direction, context.emojiReactions, deleted),
        quote: canQuote(context.receiver, deleted),
        forward: canForward(message.type, message.fileState),
        edit: canEdit(context.receiver, message, context.edits, now),
        deleteForEveryone: canDeleteForEveryone(context.receiver, message, context.deletes, now),
        deleteForMe: canDeleteForMe(message),
    };
}

/** The facts the edit and delete rules need about a message. */
function editableMessage(store: MessageStore): EditableMessage {
    const {ctx, type, view} = store.get();
    const sentAt = 'sentAt' in view ? view.sentAt : undefined;
    return {
        direction: ctx === MessageDirection.INBOUND ? 'inbound' : 'outbound',
        type,
        ...(sentAt !== undefined ? {sentAt: sentAt.getTime()} : {}),
        ...(FILE_MESSAGE_TYPES.has(type) ? {fileState: (view as unknown as FileMessageView).state} : {}),
    };
}

/** The first `count` characters as the user sees them (grapheme clusters), like upstream's getGraphemeClusters. */
function graphemes(text: string, count: number): string {
    const segments = new Intl.Segmenter(undefined, {granularity: 'grapheme'}).segment(text);
    return Array.from(segments, (segment) => segment.segment)
        .slice(0, count)
        .join('');
}

/** 1 to 3 emoji and nothing else (Whisperfish shows these large; Desktop doesn't). */
function isBigEmoji(text: string): boolean {
    const clusters = Array.from(new Intl.Segmenter(undefined, {granularity: 'grapheme'}).segment(text.trim()), (s) =>
        s.segment,
    ).filter((cluster) => cluster.trim() !== '');
    return clusters.length >= 1 && clusters.length <= 3 && clusters.every((cluster) => isSingleUnicodeEmoji(cluster));
}

// Desktop's labels for mentions of everyone and of the user without a nickname (`messaging.label--mention-*`).
const translate = ((_key: string, fallback: string) => fallback) as unknown as I18nType['t'];

/** At most `max` characters (code points, so emojis aren't cut in half). */
function shorten(text: string, max: number): string {
    const chars = [...text];
    return chars.length <= max ? text : chars.slice(0, max).join('');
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

interface OpenConversation {
    count: number;
    release?: () => void;
    viewModel?: ConversationViewModelStore;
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
    /**
     * Conversations opened with `conversations.open`: how often, how to stop watching their messages, and their
     * view model (kept up to date by the endpoint while held).
     */
    private readonly _open = new Map<string, OpenConversation>();

    public constructor(
        private readonly _appPath: string,
        private readonly _media: MediaCache,
        private readonly _logging: LoggerFactory,
        private readonly _notify: Notify,
        /** Where the app puts prepared files to send (`messages.sendFiles` deletes them). */
        private readonly _outbox: string = path.join(os.tmpdir(), 'trident-outbox'),
    ) {
        this._dialogs = createSystemDialogs(
            (method, params) => this._notify(method, params as never),
            this._logging.logger('dialog'),
            (object) => Object.assign(object, {[TRANSFER_HANDLER]: PROXY_HANDLER}),
        );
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
            'conversations.list': async () => await this._listConversations(),
            'conversations.open': async (params) =>
                await this._openConversation(parseParams(CONVERSATION_PARAMS, params).conversationId),
            'conversations.close': (params) =>
                this._closeConversation(parseParams(CONVERSATION_PARAMS, params).conversationId),
            'conversations.markRead': async (params) =>
                await this._markRead(parseParams(CONVERSATION_PARAMS, params).conversationId),
            'settings.get': async () => await this._getSettings(),
            'settings.update': async (params) => await this._updateSettings(parseParams(SETTINGS_PARAMS, params)),
            'conversations.setVisibility': async (params) =>
                await this._setVisibility(parseParams(VISIBILITY_PARAMS, params)),
            'conversations.forwardTargets': async () => await this._forwardTargets(),
            'contacts.list': async () => await this._listContacts(),
            'contacts.get': async (params) => await this._getContact(parseParams(GET_CONTACT_PARAMS, params).identity),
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
            'device.unlink': async (params) => await this._unlink(parseParams(UNLINK_PARAMS, params ?? {})),
            'messages.page': async (params) => await this._pageMessages(parseParams(PAGE_PARAMS, params)),
            'messages.sendText': async (params) =>
                await this._sendText(parseParams(SEND_TEXT_PARAMS, params)),
            'messages.react': async (params) => await this._react(parseParams(REACT_PARAMS, params)),
            'messages.sendFiles': async (params) => await this._sendFiles(parseParams(SEND_FILES_PARAMS, params)),
            'messages.forward': async (params) => await this._forward(parseParams(FORWARD_PARAMS, params)),
            'messages.edit': async (params) => await this._edit(parseParams(EDIT_PARAMS, params)),
            'messages.details': async (params) => await this._details(parseParams(MESSAGE_PARAMS, params)),
            'messages.delete': async (params) => await this._delete(parseParams(DELETE_PARAMS, params)),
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
                async (tag, messageId) => await this._notificationTarget(tag, messageId),
                (event) => this._notify('notifications.events', event),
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
        const lookup = await this._receiverLookup(conversation);
        // A new name, members or picture change the conversation's DTO too.
        const receiver = await this._receiver(lookup, true);
        if (receiver.kind === 'contact' && receiver.contact !== undefined) {
            // eslint-disable-next-line @typescript-eslint/await-thenable
            this._notificationTags.set(await receiver.contact.get().controller.notificationTag, conversation);
            this._retained.push(receiver.contact, onChange(receiver.contact, notifyConversation));
        } else if (receiver.kind === 'group' && receiver.group !== undefined) {
            const store = receiver.group.bundle.viewModelStore;
            this._retained.push(store, onChange(store, notifyConversation));
        }
        if (receiver.kind !== 'distribution-list' && receiver.picture !== undefined) {
            this._retained.push(receiver.picture, onChange(receiver.picture, notifyConversation));
        }
        this._retained.push(
            lastMessage,
            onChange(conversation, notifyConversation),
            onChange(lastMessage, (message) => {
                if (message === undefined) {
                    return;
                }
                void this._messageDto(message, id, conversation).then(
                    (dto) => this._notify('messages.events', {message: dto}),
                    (error: unknown) => this._log.error('Message update failed:', error),
                );
                notifyConversation();
            }),
        );
    }

    /**
     * Upstream's notification tag → conversation. `_watchConversation` fills it for contacts. A group's tag holds its
     * creator and group ID, which only the group's model store knows (see `_receiverLookup`), so a group's
     * conversation is found by the message on its first notification.
     */
    private readonly _notificationTags = new Map<string, ConversationStore>();

    private async _notificationTarget(tag: string, messageId: string): Promise<NotificationTarget | undefined> {
        let conversation = this._notificationTags.get(tag);
        let message: MessageStore | undefined;
        if (conversation === undefined) {
            ({conversation, message} = (await this._findGroupMessage(messageId)) ?? {});
            if (conversation === undefined) {
                return undefined;
            }
            this._notificationTags.set(tag, conversation);
        }
        let messageType: string | undefined;
        try {
            messageType = (message ?? (await this._getMessage(conversation, messageId))).get().type;
        } catch {
            // Gone already: the app shows the notification without the type.
        }
        return {
            conversationId: await conversationId(conversation),
            ...(messageType !== undefined ? {messageType} : {}),
        };
    }

    /** The group conversation holding a message, among the watched ones. */
    private async _findGroupMessage(
        messageId: string,
    ): Promise<{conversation: ConversationStore; message: MessageStore} | undefined> {
        const id = parseId(messageId, 'messageId') as MessageId;
        for (const conversation of this._watched) {
            if ((await this._receiverLookup(conversation)).type !== ReceiverType.GROUP) {
                continue;
            }
            const message = await conversation.get().controller.getMessage(id);
            if (message !== undefined) {
                return {conversation, message};
            }
        }
        return undefined;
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

    /**
     * The conversation's contact or group (`receivers.ts`): a contact's model store, a group's detail view model, and
     * the profile picture as Desktop's ProfilePictureService gets it (`ud/common/dom/ui/profile-picture.ts`).
     */
    private async _receiver(
        lookup: DbReceiverLookup,
        withPicture = false,
    ): Promise<Receiver<ContactStore, GroupViewModel, ProfilePictureStore>> {
        const backend = this._readyBackend();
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
                groupDetail: async (group) => await this._groupViewModel(group),
                groupPicture: async (group) => await backend.model.groups.getProfilePicture(group.uid),
            },
            withPicture,
        );
    }

    private async _conversationDto(conversation: ConversationStore): Promise<ConversationDto> {
        const {view, controller} = conversation.get();
        const id = await conversationId(conversation);
        const lookup = await this._receiverLookup(conversation);
        const found = await this._receiver(lookup, true);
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
            avatar: await this._avatar(found.kind !== 'distribution-list' ? found.picture : undefined, initials),
            visibility: VISIBILITY_NAMES[view.visibility],
            // Desktop: a private chat's preview reads "Private" (conversation-preview-list/helpers.ts).
            private: view.category === ConversationCategory.PROTECTED,
            unreadCount: view.unreadMessageCount,
            ...(view.lastUpdate !== undefined ? {lastUpdate: view.lastUpdate.toISOString()} : {}),
            ...(lastMessage !== undefined ? {lastMessage: await this._messageDto(lastMessage, id, conversation)} : {}),
        };
    }

    /**
     * Desktop's profile picture: the picture, else initials on the receiver's color. The picture goes to the media
     * cache under its hash, so a new picture gets a new path.
     */
    private async _avatar(pictureStore: ProfilePictureStore | undefined, initials: string): Promise<Avatar> {
        const {color, picture} = pictureStore?.get().view ?? {color: 'grey' as const, picture: undefined};
        let picturePath: string | undefined;
        if (picture !== undefined && picture.byteLength > 0) {
            const bytes = picture as Uint8Array;
            const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 32);
            // Threema sends JPEG; PNG is recognised by its signature.
            const mediaType = bytes[0] === 0x89 && bytes[1] === 0x50 ? 'image/png' : 'image/jpeg';
            picturePath = (await this._media.get(`avatar-${hash}`, async () => await Promise.resolve({bytes, mediaType})))
                .path;
        }
        return {color, initials, ...(picturePath !== undefined ? {path: picturePath} : {})};
    }

    /**
     * `context` defaults to the open conversation's (see `conversations.open`), so that every event about a message
     * of an open conversation carries `can`.
     */
    private async _messageDto(
        store: MessageStore,
        conversationId: string,
        conversation: ConversationStore,
        context: ConversationContext | undefined = this._openContext(conversationId),
    ): Promise<MessageDto> {
        const message = store.get();
        const {view} = message;
        const common = view as CommonMessageView;
        const text = 'text' in view ? view.text : 'caption' in view ? view.caption : undefined;
        const location = message.type === 'text' && text !== undefined ? parseLocation(text) : undefined;
        const display = text !== undefined && location === undefined ? await this._textDisplay(text) : {};
        let directional: Partial<MessageDto>;
        if (message.ctx === MessageDirection.INBOUND) {
            const sender = await this._sender(store);
            directional = {
                direction: 'inbound',
                senderIdentity: sender.identity,
                ...(sender.name !== undefined ? {senderName: sender.name} : {}),
                ...(sender.color !== undefined ? {senderColor: sender.color} : {}),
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
        const file = FILE_MESSAGE_TYPES.has(message.type) ? fileInfo(view as unknown as FileMessageView) : undefined;
        const quote =
            common.quotedMessageId !== undefined ? await this._quoteDto(conversation, common.quotedMessageId) : undefined;
        return {
            id: String(view.id),
            conversationId,
            type: message.type,
            ...(text !== undefined ? {text} : {}),
            ...display,
            createdAt: view.createdAt.toISOString(),
            ...directional,
            ...(file !== undefined ? {file} : {}),
            ...(location !== undefined ? {location} : {}),
            reactions: (common.reactions ?? []).map((reaction) => ({
                emoji: reaction.reaction,
                senderIdentity: reaction.senderIdentity,
                at: reaction.reactionAt.toISOString(),
            })),
            ...(quote !== undefined ? {quote} : {}),
            ...(common.lastEditedAt !== undefined
                ? {
                      editedAt: common.lastEditedAt.toISOString(),
                      history: (common.history ?? []).map((entry) => ({
                          editedAt: entry.editedAt.toISOString(),
                          text: entry.text,
                      })),
                  }
                : {}),
            ...(context !== undefined ? {can: messageActions(context, editableMessage(store))} : {}),
        } as MessageDto;
    }

    /**
     * The text as Desktop shows it (sanitizeAndParseTextToHtml with markup, mentions and links), in Qt's StyledText;
     * only if it has formatting. Mentions get the contact's name, like Desktop's getMentions.
     */
    private async _textDisplay(text: string): Promise<{html?: string; plainText?: string; bigEmoji?: true}> {
        if (isBigEmoji(text)) {
            return {bigEmoji: true};
        }
        const mentions = await this._mentions(text);
        const html = desktopHtmlToStyledText(
            sanitizeAndParseTextToHtml(text, translate, {
                mentions,
                shouldLinkMentions: false,
                shouldParseMarkup: true,
                shouldParseLinks: true,
            }),
        );
        const plainText = mentionsAsText(text, mentions);
        return {
            ...(hasFormatting(html) ? {html} : {}),
            ...(plainText !== text ? {plainText} : {}),
        };
    }

    /** Like Desktop's getMentions: who `@[ID]` in `text` is. */
    private async _mentions(text: string): Promise<AnyMention[]> {
        const mentions: AnyMention[] = [];
        for (const identity of getMentionedIdentities(text)) {
            if (identity === EVERYONE_IDENTITY_STRING) {
                mentions.push({type: 'everyone', identity: EVERYONE_IDENTITY_STRING});
            } else if (identity === this._identity) {
                mentions.push({type: 'self', identity});
            } else {
                const contact = await this._readyBackend().model.contacts.getByIdentity(identity);
                mentions.push(
                    contact !== undefined
                        ? {
                              type: 'contact',
                              identity,
                              name: contact.get().view.displayName,
                              lookup: {type: ReceiverType.CONTACT, uid: contact.ctx},
                          }
                        : {type: 'removed-contact', identity},
                );
            }
        }
        return mentions;
    }

    /** The sender of a message: the contact for inbound messages, the user for outbound ones (no name). */
    private async _sender(store: MessageStore): Promise<{identity: string; name?: string; color?: string}> {
        const message = store.get();
        if (message.ctx !== MessageDirection.INBOUND) {
            return {identity: this._identity!};
        }
        // Only inbound controllers have `sender()`; `ctx` does not narrow the remote controller type.
        const controller = message.controller as unknown as {
            sender: () => Promise<{get: () => {view: {identity: string; displayName: string; color: string}}}>;
        };
        const {view} = (await controller.sender()).get();
        // Desktop colors sender names with the contact's color (Sender.svelte, getMessageSenderData).
        return {identity: view.identity, name: view.displayName, color: view.color};
    }

    /** Like upstream's getMessageQuote (`ud/common/viewmodel/conversation/main/message/regular-message/store`). */
    private async _quoteDto(conversation: ConversationStore, quotedMessageId: MessageId): Promise<Quote | 'not-found'> {
        const store = await conversation.get().controller.getMessage(quotedMessageId);
        if (store === undefined) {
            return 'not-found';
        }
        const {type, view} = store.get();
        const text =
            type === 'deleted' ? undefined : 'text' in view ? view.text : 'caption' in view ? view.caption : undefined;
        const sender = await this._sender(store);
        // Desktop's quotes show mentions by name, as plain text.
        const shown = text !== undefined ? mentionsAsText(text, await this._mentions(text)) : undefined;
        return {
            id: String(view.id),
            type,
            senderIdentity: sender.identity,
            ...(sender.name !== undefined ? {senderName: sender.name} : {}),
            ...(shown !== undefined ? {text: shorten(shown, MAX_QUOTE_LENGTH)} : {}),
        };
    }

    private _openContext(conversationId: string): ConversationContext | undefined {
        const viewModel = this._open.get(conversationId)?.viewModel;
        return viewModel === undefined ? undefined : conversationContext(viewModel.get());
    }

    /** Desktop's conversation view model; the worker caches it per conversation. */
    private async _conversationViewModel(conversation: ConversationStore): Promise<ConversationViewModelStore> {
        // eslint-disable-next-line @typescript-eslint/await-thenable
        const lookup = await conversation.get().controller.receiverLookup;
        const bundle = await this._readyBackend().viewModel.conversation(lookup);
        if (bundle === undefined) {
            throw new RpcError(ErrorCode.NOT_FOUND, 'The conversation is gone');
        }
        return bundle.viewModelStore;
    }

    private async _context(conversationId: string, conversation: ConversationStore): Promise<ConversationContext> {
        const context =
            this._openContext(conversationId) ??
            conversationContext((await this._conversationViewModel(conversation)).get());
        if (context === undefined) {
            throw new RpcError(ErrorCode.NOT_FOUND, `The conversation is gone: ${conversationId}`);
        }
        return context;
    }

    private async _getMessage(conversation: ConversationStore, messageId: string): Promise<MessageStore> {
        const id = parseId(messageId, 'messageId') as MessageId;
        const store = await conversation.get().controller.getMessage(id);
        if (store === undefined) {
            throw new RpcError(ErrorCode.NOT_FOUND, `Unknown message: ${messageId}`);
        }
        return store;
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

    /** One contact of `contacts.list`, or null if the ID isn't one the user added. */
    private async _getContact(identity: string): Promise<ContactDto | null> {
        const contact = isIdentityString(identity)
            ? await this._readyBackend().model.contacts.getByIdentity(identity)
            : undefined;
        if (contact === undefined || contact.get().view.acquaintanceLevel !== AcquaintanceLevel.DIRECT) {
            return null;
        }
        return await this._contactDto(contact);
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

    private async _groupViewModel(lookup: DbGroupReceiverLookup): Promise<GroupViewModel | undefined> {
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
    /**
     * Desktop's "Remove ID and data". With `force` (#69) the profile goes even if the device can't drop itself from
     * the mediator (offline, already removed by the phone, locked, failed), in any state.
     */
    private async _unlink(params: {force?: boolean}): Promise<object> {
        const force = params.force === true;
        if (!force || this._state === 'ready') {
            const backend = this._readyBackend();
            try {
                await backend.connectionManager.selfKickFromMediator();
            } catch (error) {
                if (!force) {
                    throw new RpcError(ErrorCode.BACKEND_ERROR, `Unlinking failed: ${String(error)}`);
                }
                this._log.warn(`Could not drop this device from the mediator, deleting the profile anyway: ${error}`);
            }
        }
        this._log.info('Unlinked; deleting the profile');
        this._workerStopping = true;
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
        const context = await this._context(params.conversationId, conversation);
        return await Promise.all(
            page.map(async ({store}) => await this._messageDto(store, params.conversationId, conversation, context)),
        );
    }

    /** Push `messages.events` for every message of the conversation, not just its last one. */
    private async _openConversation(conversationId: string): Promise<object> {
        const open = this._open.get(conversationId);
        if (open !== undefined) {
            open.count++;
            return {};
        }
        const entry: OpenConversation = {count: 1};
        this._open.set(conversationId, entry);
        try {
            const conversation = await this._getConversation(conversationId);
            // Held while open, so `can` follows changes (e.g. a contact gets blocked).
            entry.viewModel = await this._conversationViewModel(conversation);
            const unsubscribeViewModel = entry.viewModel.subscribe(() => undefined) as () => void;
            const messages = await conversation.get().controller.getAllMessages();
            const watched = new Map<MessageStore, () => void>();
            const notifyMessage = (store: MessageStore): void =>
                void this._messageDto(store, conversationId, conversation).then(
                    (dto) => this._notify('messages.events', {message: dto}),
                    (error: unknown) => this._log.error('Message update failed:', error),
                );
            // By message ID, not store: a message deleted for everyone may come back as a new store.
            let ids = new Set<string>();
            let initial = true;
            const unsubscribeSet = messages.subscribe((set) => {
                const current = new Set<string>();
                for (const store of set) {
                    current.add(String(store.get().view.id));
                    if (!watched.has(store)) {
                        watched.set(
                            store,
                            // The value isn't used; the union of store types defeats inference.
                            onChange(store as {subscribe: (subscriber: (value: unknown) => void) => unknown}, () =>
                                notifyMessage(store),
                            ) as () => void,
                        );
                        if (!initial) {
                            notifyMessage(store);
                        }
                    }
                }
                for (const id of ids) {
                    if (!current.has(id)) {
                        this._notify('messages.removed', {conversationId, messageId: id});
                    }
                }
                for (const [store, unsubscribe] of watched) {
                    if (!set.has(store)) {
                        unsubscribe();
                        watched.delete(store);
                    }
                }
                ids = current;
                initial = false;
            }) as () => void;
            entry.release = () => {
                unsubscribeViewModel();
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

    private _release(conversationId: string, entry: OpenConversation): void {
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
        const message = (await this._getMessage(conversation, params.messageId)).get();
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

    private async _sendText(params: {
        conversationId: string;
        text: string;
        quotedMessageId?: string;
    }): Promise<{messageId: string; messageIds: string[]}> {
        if (params.text.trim() === '') {
            throw new RpcError(ErrorCode.INVALID_PARAMS, 'Empty text');
        }
        const parts = splitText(params.text);
        if (parts === undefined) {
            throw new RpcError(ErrorCode.INVALID_PARAMS, 'The text can not be split into messages');
        }
        const conversation = await this._getConversation(params.conversationId);
        let quotedMessageId: MessageId | undefined;
        if (params.quotedMessageId !== undefined) {
            const quoted = (await this._getMessage(conversation, params.quotedMessageId)).get();
            const context = await this._context(params.conversationId, conversation);
            if (!canQuote(context.receiver, quoted.type === 'deleted')) {
                throw new RpcError(ErrorCode.NOT_ALLOWED, 'This message can not be quoted');
            }
            quotedMessageId = quoted.view.id;
        }
        // What upstream's ConversationViewModelController.sendMessage does for text, minus the lost message ID. Like
        // Desktop, every part of a split text quotes the same message.
        const messageIds: string[] = [];
        for (const text of parts) {
            const id: MessageId = randomMessageId({randomBytes: (buffer) => crypto.getRandomValues(buffer)});
            await conversation.get().controller.addMessage.fromLocal({
                direction: MessageDirection.OUTBOUND,
                id,
                createdAt: new Date(),
                type: 'text',
                text,
                ...(quotedMessageId !== undefined ? {quotedMessageId} : {}),
            });
            messageIds.push(String(id));
        }
        return {messageId: messageIds[0] ?? '', messageIds};
    }

    /** Desktop's media settings (settings/internal/media-settings/helpers.ts): auto-download never, below 10 MB, or
     *  always. Local to this device, like Desktop's. */
    private async _getSettings(): Promise<Settings> {
        // eslint-disable-next-line @typescript-eslint/await-thenable
        const {autoDownload} = (await this._readyBackend().model.user.mediaSettings).get().view;
        return {
            autoDownload: !autoDownload.on ? 'off' : autoDownload.limitInMb === 0 ? 'always' : 'restricted',
            restrictedLimitMb: RESTRICTED_DOWNLOAD_SIZE_IN_MB,
        };
    }

    private async _updateSettings(params: {autoDownload?: Settings['autoDownload']}): Promise<Settings> {
        // eslint-disable-next-line @typescript-eslint/await-thenable
        const store = await this._readyBackend().model.user.mediaSettings;
        if (params.autoDownload !== undefined) {
            const autoDownload =
                params.autoDownload === 'off'
                    ? {on: false as const}
                    : {on: true as const, limitInMb: params.autoDownload === 'always' ? 0 : RESTRICTED_DOWNLOAD_SIZE_IN_MB};
            await store.get().controller.update({autoDownload});
        }
        return await this._getSettings();
    }

    /** Desktop's Pin / Archive (conversation-nav/helpers.ts); synced to the other devices. An archived chat comes
     *  back by itself with the next message (upstream's `_ensureConversationIsUnarchived`). */
    private async _setVisibility(params: {
        conversationId: string;
        visibility: 'show' | 'pinned' | 'archived';
    }): Promise<object> {
        const conversation = await this._getConversation(params.conversationId);
        const visibilities: Record<typeof params.visibility, ConversationVisibility> = {
            show: ConversationVisibility.SHOW,
            pinned: ConversationVisibility.PINNED,
            archived: ConversationVisibility.ARCHIVED,
        };
        const visibility = visibilities[params.visibility];
        await conversation.get().controller.updateVisibility.fromLocal(visibility);
        return {};
    }

    /**
     * Like Desktop's media message dialog (`ud/app/ui/modal/media-message/`): one message per file, sent through
     * upstream's conversation view model, which builds the messages and uploads the blobs. The app scales images and
     * makes thumbnails (PLAN §5 risk 3). Files must be below the home directory but not Trident's own (#67); the
     * outbox's are deleted afterwards.
     */
    private async _sendFiles(params: SendFilesParams): Promise<object> {
        if (params.files.length === 0) {
            throw new RpcError(ErrorCode.INVALID_PARAMS, 'No files');
        }
        const conversation = await this._getConversation(params.conversationId);
        fs.mkdirSync(this._outbox, {recursive: true, mode: 0o700});
        const dirs = {home: os.homedir(), forbidden: [this._appPath, this._media.dir], outbox: this._outbox};
        const readFile = (file: string): Uint8Array => {
            const sendable = sendablePath(file, dirs);
            if (!sendable.ok) {
                throw new RpcError(
                    sendable.problem === 'not-found' ? ErrorCode.NOT_FOUND : ErrorCode.NOT_ALLOWED,
                    sendable.message,
                );
            }
            return new Uint8Array(fs.readFileSync(sendable.real));
        };
        try {
            const files = params.files.map((file) => {
                const bytes = readFile(file.path);
                const caption = file.caption ?? '';
                const problem = sendFileProblem(bytes.byteLength, Buffer.byteLength(caption));
                if (problem !== undefined) {
                    throw new RpcError(ErrorCode.INVALID_PARAMS, `${file.fileName}: ${problem}`);
                }
                const thumbnailBytes = file.thumbnailPath !== undefined ? readFile(file.thumbnailPath) : undefined;
                return {
                    bytes,
                    fileName: file.fileName,
                    fileSize: bytes.byteLength,
                    mediaType: file.mediaType,
                    sendAsFile: file.sendAsFile === true || mustSendAsFile(file.mediaType),
                    ...(caption !== '' ? {caption} : {}),
                    ...(thumbnailBytes !== undefined
                        ? {thumbnailBytes, thumbnailMediaType: file.thumbnailMediaType ?? 'image/jpeg'}
                        : {}),
                    ...(file.width !== undefined && file.height !== undefined
                        ? {dimensions: {width: file.width, height: file.height}}
                        : {}),
                };
            });
            // eslint-disable-next-line @typescript-eslint/await-thenable
            const lookup = await conversation.get().controller.receiverLookup;
            const bundle = await this._readyBackend().viewModel.conversation(lookup);
            if (bundle === undefined) {
                throw new RpcError(ErrorCode.NOT_FOUND, 'The conversation is gone');
            }
            try {
                await bundle.viewModelController.sendMessage({type: 'files', files} as Parameters<
                    typeof bundle.viewModelController.sendMessage
                >[0]);
            } catch (error) {
                throw new RpcError(ErrorCode.BACKEND_ERROR, `Sending failed: ${String(error)}`);
            }
        } finally {
            for (const file of params.files) {
                for (const part of [file.path, file.thumbnailPath]) {
                    const prepared = part !== undefined ? outboxFile(part, this._outbox) : undefined;
                    if (prepared !== undefined) {
                        fs.rmSync(prepared, {force: true});
                    }
                }
            }
        }
        return {};
    }

    /**
     * Like Desktop's reaction handling (MessageList.svelte, validateAndApplyLegacyOrEmojiReaction, and
     * ConversationRegularMessageViewModelController): emoji reactions, or 👍/👎 as agree/disagree.
     */
    private async _react(params: {
        conversationId: string;
        messageId: string;
        emoji: string;
        withdraw?: boolean;
    }): Promise<object> {
        if (!isSingleUnicodeEmoji(params.emoji)) {
            throw new RpcError(ErrorCode.INVALID_PARAMS, `Not a single emoji: ${params.emoji}`);
        }
        const conversation = await this._getConversation(params.conversationId);
        const message = (await this._getMessage(conversation, params.messageId)).get();
        const context = await this._context(params.conversationId, conversation);
        const direction = message.ctx === MessageDirection.INBOUND ? 'inbound' : 'outbound';
        const mode = reactMode(context.receiver, direction, context.emojiReactions, message.type === 'deleted');
        const action = reactionAction(mode, params.emoji, params.withdraw ?? false);
        const controller = message.controller as unknown as ReactionController;
        switch (action.type) {
            case 'refused':
                throw new RpcError(ErrorCode.NOT_ALLOWED, action.reason);
            case 'add':
                await controller.addReaction.fromLocal(ensureEmojiReaction(action.emoji), new Date());
                break;
            case 'withdraw':
                await controller.withdrawReaction.fromLocal(ensureEmojiReaction(action.emoji));
                break;
            case 'legacy':
                await controller.withdrawReaction.direct(ensureEmojiReaction(action.opposite), this._identity!);
                await controller.addReaction.fromLocal(ensureEmojiReaction(action.emoji), new Date());
                break;
            default:
                break;
        }
        return {};
    }

    /** A conversation's receiver for `isForwardTarget`, with what the picker shows. */
    private async _forwardReceiver(
        conversation: ConversationStore,
        blocked: ReadonlySet<string>,
    ): Promise<{receiver: ForwardReceiver; target?: Omit<ForwardTarget, 'conversationId'>}> {
        const found = await this._receiver(await this._receiverLookup(conversation));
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
    private async _blockedIdentities(): Promise<ReadonlySet<string>> {
        // eslint-disable-next-line @typescript-eslint/await-thenable
        const privacy = await this._readyBackend().model.user.privacySettings;
        return new Set(privacy.get().view.blockedIdentities?.identities ?? []);
    }

    /** Desktop's forward dialog list (MessageForwardModal.svelte): own contacts and groups, by name. */
    private async _forwardTargets(): Promise<ForwardTarget[]> {
        const backend = this._readyBackend();
        const blocked = await this._blockedIdentities();
        const conversations = [...(await backend.model.conversations.getAll()).get()];
        const targets = await Promise.all(
            conversations.map(async (conversation) => {
                const {receiver, target} = await this._forwardReceiver(conversation, blocked);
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
    private async _forward(params: {
        conversationId: string;
        messageId: string;
        toConversationIds: string[];
    }): Promise<object> {
        const backend = this._readyBackend();
        const toIds = [...new Set(params.toConversationIds)];
        if (toIds.length === 0) {
            throw new RpcError(ErrorCode.INVALID_PARAMS, 'No conversation to forward to');
        }
        const conversation = await this._getConversation(params.conversationId);
        const message = (await this._getMessage(conversation, params.messageId)).get();
        const fileState = FILE_MESSAGE_TYPES.has(message.type)
            ? (message.view as unknown as FileMessageView).state
            : undefined;
        if (!canForward(message.type, fileState)) {
            throw new RpcError(
                ErrorCode.NOT_ALLOWED,
                fileState !== undefined && fileState !== 'synced'
                    ? 'The file is not downloaded yet'
                    : 'This message can not be forwarded',
            );
        }
        const blocked = await this._blockedIdentities();
        const lookups = await Promise.all(
            toIds.map(async (id) => {
                const target = await this._getConversation(id);
                if (!isForwardTarget((await this._forwardReceiver(target, blocked)).receiver)) {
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

    /** Like Desktop's edit (ConversationRegularMessageViewModelController.edit): new text or caption, synced. */
    private async _edit(params: {conversationId: string; messageId: string; text: string}): Promise<object> {
        const conversation = await this._getConversation(params.conversationId);
        const store = await this._getMessage(conversation, params.messageId);
        const message = store.get();
        const context = await this._context(params.conversationId, conversation);
        if (!canEdit(context.receiver, editableMessage(store), context.edits, Date.now())) {
            throw new RpcError(ErrorCode.NOT_ALLOWED, 'This message can not be edited (any more)');
        }
        const problem = editTextProblem(message.type, params.text, Buffer.byteLength(params.text));
        if (problem !== undefined) {
            throw new RpcError(ErrorCode.INVALID_PARAMS, problem);
        }
        // Only outbound controllers can edit; `ctx` does not narrow the remote controller type.
        const controller = message.controller as unknown as {
            editMessage: {fromLocal: (edit: {newText: string; lastEditedAt: Date}) => Promise<void>};
        };
        await controller.editMessage.fromLocal({newText: params.text, lastEditedAt: new Date()});
        return {};
    }

    /**
     * Desktop's DeleteMessageModal: "Delete from This Device" removes the message here only (the phone keeps it);
     * "Delete for Everyone" replaces it with "deleted" everywhere.
     */
    private async _delete(params: {conversationId: string; messageId: string; forEveryone?: boolean}): Promise<object> {
        const conversation = await this._getConversation(params.conversationId);
        const store = await this._getMessage(conversation, params.messageId);
        const message = editableMessage(store);
        const id = store.get().view.id;
        const {controller} = conversation.get();
        if (params.forEveryone === true) {
            const context = await this._context(params.conversationId, conversation);
            if (!canDeleteForEveryone(context.receiver, message, context.deletes, Date.now())) {
                throw new RpcError(ErrorCode.NOT_ALLOWED, 'This message can not be deleted for everyone (any more)');
            }
            await controller.markMessageAsDeleted.fromLocal(id, new Date());
        } else {
            if (!canDeleteForMe(message)) {
                throw new RpcError(ErrorCode.NOT_ALLOWED, 'The file is still being transferred');
            }
            await controller.removeMessage.direct(id);
            // Also for a conversation that isn't open (no watcher sees it then).
            if (!this._open.has(params.conversationId)) {
                this._notify('messages.removed', {conversationId: params.conversationId, messageId: params.messageId});
            }
        }
        return {};
    }

    /** Desktop's MessageDetailsModal, plus reactions with names (PLAN §4 task 23). */
    private async _details(params: {conversationId: string; messageId: string}): Promise<MessageDetails> {
        const backend = this._readyBackend();
        const conversation = await this._getConversation(params.conversationId);
        const store = await this._getMessage(conversation, params.messageId);
        const message = store.get();
        const view = message.view as typeof message.view & {
            readonly receivedAt?: Date;
            readonly sentAt?: Date;
            readonly deliveredAt?: Date;
            readonly deletedAt?: Date;
        };
        const common = view as CommonMessageView;
        const text = 'text' in view ? view.text : 'caption' in view ? view.caption : undefined;
        const iso = (key: string, date: Date | undefined): Record<string, string> =>
            date !== undefined ? {[key]: date.toISOString()} : {};
        const names = new Map<string, string | undefined>();
        const reactions = [];
        for (const reaction of common.reactions ?? []) {
            const identity = reaction.senderIdentity;
            if (!names.has(identity)) {
                const contact =
                    identity === this._identity || !isIdentityString(identity)
                        ? undefined
                        : await backend.model.contacts.getByIdentity(identity);
                names.set(identity, contact?.get().view.displayName);
            }
            const senderName = names.get(identity);
            reactions.push({
                emoji: reaction.reaction,
                senderIdentity: identity,
                at: reaction.reactionAt.toISOString(),
                ...(senderName !== undefined ? {senderName} : {}),
            });
        }
        return {
            id: String(view.id),
            idHex: u64ToHexLe(view.id),
            type: message.type,
            direction: message.ctx === MessageDirection.INBOUND ? 'inbound' : 'outbound',
            createdAt: view.createdAt.toISOString(),
            ...iso('receivedAt', view.receivedAt),
            ...iso('sentAt', view.sentAt),
            ...iso('deliveredAt', view.deliveredAt),
            ...iso('readAt', view.readAt),
            ...iso('editedAt', common.lastEditedAt),
            ...iso('deletedAt', view.deletedAt),
            ...(text !== undefined ? {text} : {}),
            history: (common.history ?? []).map((entry) => ({editedAt: entry.editedAt.toISOString(), text: entry.text})),
            reactions,
            ...(FILE_MESSAGE_TYPES.has(message.type) ? {file: fileInfo(view as unknown as FileMessageView)} : {}),
        };
    }
}
