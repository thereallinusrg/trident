// SPDX-License-Identifier: AGPL-3.0-only
// A fake trident-backend for QML tests and screenshots (#121, PLAN task 45): serves RPC v1 (rpc-schema/v1.md) on a Unix
// socket with made-up data. Every name and ID here is invented. No dependencies: it runs with the Node in the SDK image
// and on the phone.
//
//   node fake-backend.mjs <socket> [state]     state: ready (default), locked, unlinked, linking, error
//
// The app connects with TRIDENT_SOCKET=<socket>. fake-backend.test.mjs checks every answer against rpc-schema/v1.ts.
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as path from 'node:path';

const OWN = 'TRIDENT1';
const day = (offset, time = '09:30:00') => new Date(Date.parse(`2026-12-10T${time}Z`) + offset * 86400000).toISOString();

function contact(identity, name, extra = {}) {
    return {
        identity,
        name,
        verification: 'server-verified',
        activity: 'active',
        conversationId: `c-${identity}`,
        ...extra,
    };
}

export const contacts = [
    contact('ALEX0001', 'Alex Muster', {verification: 'fully-verified', nickname: 'alex'}),
    contact('SAM00002', 'Sam Beispiel'),
    contact('ROBIN003', 'Robin Exemple', {verification: 'unverified'}),
    contact('KIM00004', 'Kim Esempio', {activity: 'inactive'}),
    contact('GONE0005', 'Former Contact', {activity: 'invalid', verification: 'unverified'}),
];
const byId = Object.fromEntries(contacts.map((c) => [c.identity, c]));
const GROUP = 'c-group-1';

const ALL_ACTIONS = {react: 'emoji', quote: true, forward: true, edit: false, deleteForEveryone: false, deleteForMe: true};
const OWN_ACTIONS = {...ALL_ACTIONS, edit: true, deleteForEveryone: true};

function message(conversationId, id, fields) {
    const inbound = fields.direction !== 'outbound';
    return {
        id,
        conversationId,
        direction: 'inbound',
        type: 'text',
        createdAt: day(0),
        reactions: [],
        ...(inbound ? {} : {status: 'read'}),
        can: inbound ? ALL_ACTIONS : OWN_ACTIONS,
        ...fields,
    };
}

function inboundFrom(identity) {
    return {senderIdentity: identity, senderName: byId[identity].name, senderColor: 'teal'};
}

const file = (mediaType, size, extra = {}) => ({mediaType, size, hasThumbnail: false, state: 'synced', ...extra});

/** A chat with one message of each kind the app shows. */
function alexMessages() {
    const c = 'c-ALEX0001';
    const from = inboundFrom('ALEX0001');
    return [
        message(c, '1', {...from, createdAt: day(-2), text: 'Hello! Are we still on for Saturday?'}),
        message(c, '2', {direction: 'outbound', createdAt: day(-2, '09:35:00'), text: 'Yes, *of course*. See you at ten.',
            html: 'Yes, <b>of course</b>. See you at ten.', status: 'read',
            reactions: [{emoji: '👍', senderIdentity: 'ALEX0001', at: day(-2, '09:36:00')}]}),
        message(c, '3', {...from, createdAt: day(-1), text: '🎉', bigEmoji: true}),
        message(c, '4', {...from, createdAt: day(-1, '10:00:00'), type: 'image', text: 'The view from the top',
            file: file('image/jpeg', 482113, {name: 'summit.jpg', width: 2000, height: 1500, hasThumbnail: true})}),
        message(c, '5', {...from, createdAt: day(-1, '10:01:00'), type: 'image',
            file: file('image/webp', 30211, {width: 512, height: 512, hasThumbnail: true, sticker: true})}),
        message(c, '6', {...from, createdAt: day(-1, '10:02:00'), type: 'image',
            file: file('image/gif', 1203311, {width: 480, height: 270, hasThumbnail: true, animated: true})}),
        message(c, '7', {direction: 'outbound', createdAt: day(-1, '11:00:00'), type: 'video', status: 'delivered',
            file: file('video/mp4', 8123456, {name: 'clip.mp4', width: 1080, height: 1920, duration: 14, hasThumbnail: true})}),
        message(c, '8', {...from, createdAt: day(-1, '11:05:00'), type: 'audio',
            file: file('audio/aac', 61234, {duration: 7, state: 'unsynced'})}),
        message(c, '9', {...from, createdAt: day(-1, '11:06:00'), type: 'file', text: 'The plan for Saturday',
            file: file('application/pdf', 230411, {name: 'plan.pdf', state: 'unsynced'})}),
        message(c, '10', {...from, createdAt: day(0, '08:00:00'),
            text: 'Train station\nhttps://maps.example/?q=47.37,8.54', location: {lat: 47.377, lon: 8.540, label: 'Train station'}}),
        message(c, '11', {direction: 'outbound', createdAt: day(0, '08:10:00'), text: 'On my way!', status: 'sent',
            quote: {id: '10', type: 'text', senderIdentity: 'ALEX0001', senderName: 'Alex Muster', text: 'Train station'}}),
        message(c, '12', {direction: 'outbound', createdAt: day(0, '08:12:00'), text: 'Running late, 10 minutes',
            status: 'delivered', editedAt: day(0, '08:13:00'), history: [
                {editedAt: day(0, '08:12:00'), text: 'Running late, 5 minutes'},
                {editedAt: day(0, '08:13:00'), text: 'Running late, 10 minutes'},
            ]}),
        message(c, '13', {...from, createdAt: day(0, '08:20:00'), type: 'deleted', can: {...ALL_ACTIONS, react: 'none', quote: false, forward: false}}),
        message(c, '14', {...from, createdAt: day(0, '08:21:00'), type: 'poll',
            can: {...ALL_ACTIONS, forward: false}}),
        message(c, '15', {...from, createdAt: day(0, '09:29:00'), text: 'Visit https://example.org for the map, @[TRIDENT1]',
            html: 'Visit <a href="https://example.org">https://example.org</a> for the map, @Me',
            plainText: 'Visit https://example.org for the map, @Me'}),
        message(c, '16', {direction: 'outbound', createdAt: day(0, '09:30:00'), text: 'A message still being sent', status: 'pending'}),
    ];
}

function groupMessages() {
    return [
        message(GROUP, '101', {...inboundFrom('SAM00002'), createdAt: day(-1), text: 'Who brings the cake?'}),
        message(GROUP, '102', {...inboundFrom('ROBIN003'), senderColor: 'deep-orange', createdAt: day(-1, '09:40:00'),
            text: 'I can!', quote: {id: '101', type: 'text', senderIdentity: 'SAM00002', senderName: 'Sam Beispiel',
                text: 'Who brings the cake?'}}),
        message(GROUP, '103', {direction: 'outbound', createdAt: day(0), text: 'Then I bring candles 🕯️', status: 'sent'}),
        message(GROUP, '104', {...inboundFrom('SAM00002'), createdAt: day(0, '09:31:00'), quote: 'not-found', text: 'Replying to an old one'}),
    ];
}

const messagesByConversation = {
    'c-ALEX0001': alexMessages(),
    [GROUP]: groupMessages(),
    'c-SAM00002': [message('c-SAM00002', '201', {...inboundFrom('SAM00002'), text: 'Thanks for yesterday!'})],
    'c-ROBIN003': [message('c-ROBIN003', '301', {...inboundFrom('ROBIN003'), createdAt: day(-30), text: 'An archived chat'})],
    'c-KIM00004': [message('c-KIM00004', '401', {...inboundFrom('KIM00004'), createdAt: day(-3), text: 'Something private'})],
};

function last(conversationId) {
    const list = messagesByConversation[conversationId];
    if (list === undefined || list.length === 0) {
        return {};
    }
    const {can, ...lastMessage} = list.at(-1);
    return {lastMessage, lastUpdate: lastMessage.createdAt};
}

function avatar(name, color) {
    return {color, initials: name.split(' ').map((part) => part[0]).join('').slice(0, 2).toUpperCase()};
}

export const conversations = [
    {id: 'c-ALEX0001', type: 'contact', name: 'Alex Muster', identity: 'ALEX0001', avatar: avatar('Alex Muster', 'teal'),
        visibility: 'pinned', private: false, unreadCount: 2, ...last('c-ALEX0001')},
    {id: GROUP, type: 'group', name: 'Birthday party', memberCount: 4, avatar: avatar('Birthday party', 'deep-orange'),
        visibility: 'show', private: false, unreadCount: 0, ...last(GROUP)},
    {id: 'c-SAM00002', type: 'contact', name: 'Sam Beispiel', identity: 'SAM00002', avatar: avatar('Sam Beispiel', 'indigo'),
        visibility: 'show', private: false, unreadCount: 1, ...last('c-SAM00002')},
    {id: 'c-KIM00004', type: 'contact', name: 'Kim Esempio', identity: 'KIM00004', avatar: avatar('Kim Esempio', 'pink'),
        visibility: 'show', private: true, unreadCount: 0, ...last('c-KIM00004')},
    {id: 'c-ROBIN003', type: 'contact', name: 'Robin Exemple', identity: 'ROBIN003', avatar: avatar('Robin Exemple', 'green'),
        visibility: 'archived', private: false, unreadCount: 0, ...last('c-ROBIN003')},
    {id: 'c-GONE0005', type: 'contact', name: 'Former Contact', identity: 'GONE0005', avatar: avatar('Former Contact', 'grey'),
        visibility: 'show', private: false, unreadCount: 0},
];

const group = {
    conversationId: GROUP,
    name: 'Birthday party',
    creator: byId.SAM00002,
    members: [byId.ALEX0001, byId.ROBIN003],
    isLeft: false,
};

const QR_SIZE = 25;
const qr = {
    size: QR_SIZE,
    modules: Array.from({length: QR_SIZE * QR_SIZE}, (_, i) => ((i * 7) % 3 === 0 ? '1' : '0')).join(''),
};

// A 1×1 PNG for every thumbnail and picture the app fetches.
const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64',
);

export class FakeBackend {
    constructor(socketPath, state = 'ready') {
        this.socketPath = socketPath;
        this.state = state;
        // Beside the socket: the app may see a different /tmp (sb2 in the SDK image).
        this.mediaDir = fs.mkdtempSync(path.join(path.dirname(socketPath), 'fake-media-'));
        this.clients = new Set();
        this.calls = [];
    }

    _state() {
        return {
            rpcVersion: 1,
            state: this.state,
            ...(this.state === 'ready' ? {identity: OWN, connection: 'connected'} : {}),
            ...(this.state === 'error' ? {error: 'The fake backend was started in the error state'} : {}),
        };
    }

    _media(part) {
        const file = path.join(this.mediaDir, `${part}.png`);
        fs.writeFileSync(file, PNG);
        return {path: file, mediaType: 'image/png'};
    }

    /** The result of `method`, or throws `{code, message}`. */
    handle(method, params = {}) {
        this.calls.push(method);
        const conversation = (id) => {
            const found = conversations.find((c) => c.id === id);
            if (found === undefined) {
                throw {code: -32002, message: `No conversation ${id}`};
            }
            return found;
        };
        switch (method) {
            case 'getState':
                return this._state();
            case 'debug.memory':
                return {rss: 1, external: 0, bridge: {used: 1, total: 1, limit: 1}, worker: {used: 1, total: 1, limit: 1}};
            case 'unlock':
                this.state = 'ready';
                setTimeout(() => this.notify('state.events', this._state()), 0);
                return {};
            case 'linking.start':
                this.state = 'linking';
                setTimeout(() => this.notify('linking.events', {state: 'waiting-for-handshake', joinUri: 'threema-fake://link', qr}), 0);
                return {};
            case 'conversations.list':
                return conversations;
            case 'conversations.forwardTargets':
                return conversations
                    .filter((c) => c.id !== 'c-GONE0005')
                    .map((c) => ({conversationId: c.id, type: c.type === 'group' ? 'group' : 'contact', name: c.name,
                        ...(c.identity !== undefined ? {identity: c.identity} : {})}));
            case 'contacts.list':
                return contacts;
            case 'contacts.get':
                return byId[params.identity] ?? null;
            case 'contacts.add':
                return byId[params.identity] !== undefined
                    ? {status: 'already-added', contact: byId[params.identity]}
                    : {status: 'invalid'};
            case 'groups.get':
                conversation(params.conversationId);
                return group;
            case 'groups.create':
                return {conversationId: GROUP};
            case 'profile.get':
                return {identity: OWN, deviceName: 'Trident'};
            case 'settings.get':
            case 'settings.update':
                return {autoDownload: params?.autoDownload ?? 'restricted', restrictedLimitMb: 10, minPasswordLength: 8};
            case 'dialogs.list':
                return [];
            case 'messages.page': {
                conversation(params.conversationId);
                const list = messagesByConversation[params.conversationId] ?? [];
                const end = params.before === undefined ? list.length : list.findIndex((m) => m.id === params.before);
                return list.slice(Math.max(0, end - (params.limit ?? 50)), Math.max(0, end));
            }
            case 'messages.details': {
                const found = (messagesByConversation[params.conversationId] ?? []).find((m) => m.id === params.messageId);
                if (found === undefined) {
                    throw {code: -32002, message: `No message ${params.messageId}`};
                }
                const outbound = found.direction === 'outbound';
                return {
                    id: found.id,
                    idHex: Number(found.id).toString(16).padStart(16, '0'),
                    type: found.type,
                    direction: found.direction,
                    createdAt: found.createdAt,
                    ...(outbound ? {sentAt: found.createdAt, deliveredAt: found.createdAt} : {receivedAt: found.createdAt}),
                    ...(found.editedAt !== undefined ? {editedAt: found.editedAt} : {}),
                    ...(found.text !== undefined ? {text: found.text} : {}),
                    history: found.history ?? [],
                    reactions: found.reactions.map((r) => ({...r, senderName: byId[r.senderIdentity]?.name ?? r.senderIdentity})),
                    ...(found.file !== undefined ? {file: found.file} : {}),
                };
            }
            case 'messages.sendText':
                return {messageId: '900', messageIds: ['900']};
            case 'messages.sendLocation':
                return {messageId: '901'};
            case 'media.fetch': {
                const found = (messagesByConversation[params.conversationId] ?? []).find((m) => m.id === params.messageId);
                // Only pictures: a video or audio file would have to play.
                if (params.part === 'file' && found?.type !== 'image') {
                    throw {code: -32004, message: 'The fake backend has no such file'};
                }
                return this._media(params.part);
            }
            case 'conversations.open':
            case 'conversations.close':
            case 'conversations.markRead':
            case 'conversations.setVisibility':
            case 'conversations.empty':
            case 'password.change':
            case 'conversations.delete':
            case 'groups.rename':
            case 'groups.setMembers':
            case 'groups.leave':
            case 'groups.disband':
            case 'groups.delete':
            case 'device.rename':
            case 'device.unlink':
            case 'dialogs.respond':
            case 'messages.sendFiles':
            case 'messages.forward':
            case 'messages.edit':
            case 'messages.delete':
            case 'messages.react':
                return {};
            default:
                throw {code: -32601, message: `Method not found: ${method}`};
        }
    }

    notify(method, params) {
        const line = `${JSON.stringify({jsonrpc: '2.0', method, params})}\n`;
        for (const client of this.clients) {
            client.write(line);
        }
    }

    listen() {
        fs.rmSync(this.socketPath, {force: true});
        this.server = net.createServer((socket) => {
            this.clients.add(socket);
            socket.on('close', () => this.clients.delete(socket));
            socket.on('error', () => this.clients.delete(socket));
            let buffer = '';
            socket.on('data', (data) => {
                buffer += data;
                let newline;
                while ((newline = buffer.indexOf('\n')) >= 0) {
                    const line = buffer.slice(0, newline);
                    buffer = buffer.slice(newline + 1);
                    this._answer(socket, line);
                }
            });
        });
        return new Promise((resolve) => this.server.listen(this.socketPath, resolve));
    }

    _answer(socket, line) {
        let request;
        try {
            request = JSON.parse(line);
        } catch {
            socket.write(`${JSON.stringify({jsonrpc: '2.0', id: null, error: {code: -32700, message: 'Parse error'}})}\n`);
            return;
        }
        let reply;
        try {
            reply = {result: this.handle(request.method, request.params)};
        } catch (error) {
            reply = {error: {code: error.code ?? -32003, message: error.message ?? String(error)}};
        }
        if (request.id !== undefined) {
            socket.write(`${JSON.stringify({jsonrpc: '2.0', id: request.id, ...reply})}\n`);
        }
    }

    close() {
        for (const client of this.clients) {
            client.destroy();
        }
        fs.rmSync(this.mediaDir, {recursive: true, force: true});
        return new Promise((resolve) => this.server.close(() => resolve()));
    }
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const [socketPath, state] = process.argv.slice(2);
    if (socketPath === undefined) {
        console.error('usage: node fake-backend.mjs <socket> [ready|locked|unlinked|linking|error]');
        process.exit(2);
    }
    const backend = new FakeBackend(socketPath, state);
    await backend.listen();
    console.log(`fake backend (${backend.state}) on ${socketPath}`);
    const stop = () => backend.close().then(() => process.exit(0));
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
}
