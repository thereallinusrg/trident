// SPDX-License-Identifier: AGPL-3.0-only
// Decrypted copies of message media for the app (rpc-schema/v1.md, "Media cache"). Upstream keeps files encrypted, so
// the app can only read what the bridge writes here.
import * as fs from 'node:fs';
import * as path from 'node:path';

/** Above this, the oldest files are deleted. */
const MAX_BYTES = 200 * 1024 * 1024;

const EXTENSIONS: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'video/mp4': '.mp4',
    'audio/mp4': '.m4a',
    'audio/aac': '.aac',
    'application/pdf': '.pdf',
};

export interface CachedMedia {
    readonly path: string;
    readonly mediaType: string;
}

export class MediaCache {
    private readonly _entries = new Map<string, CachedMedia & {size: number; usedAt: number}>();
    private readonly _pending = new Map<string, Promise<CachedMedia>>();

    public constructor(private readonly _dir: string) {}

    /** Where the decrypted copies are; never sent back out (#67). */
    public get dir(): string {
        return this._dir;
    }

    /** Delete everything in the cache directory (on start and on exit). */
    public purge(): void {
        fs.rmSync(this._dir, {recursive: true, force: true});
        this._entries.clear();
    }

    /**
     * The cached file for `key`, or the result of `load` written to the cache. Concurrent calls for the same key
     * share one `load`.
     */
    public async get(
        key: string,
        load: () => Promise<{readonly bytes: Uint8Array; readonly mediaType: string}>,
    ): Promise<CachedMedia> {
        const entry = this._entries.get(key);
        if (entry !== undefined && fs.existsSync(entry.path)) {
            entry.usedAt = Date.now();
            return {path: entry.path, mediaType: entry.mediaType};
        }
        let pending = this._pending.get(key);
        if (pending === undefined) {
            pending = this._write(key, load).finally(() => this._pending.delete(key));
            this._pending.set(key, pending);
        }
        return await pending;
    }

    private async _write(
        key: string,
        load: () => Promise<{readonly bytes: Uint8Array; readonly mediaType: string}>,
    ): Promise<CachedMedia> {
        const {bytes, mediaType} = await load();
        fs.mkdirSync(this._dir, {recursive: true, mode: 0o700});
        const file = path.join(this._dir, `${key}${EXTENSIONS[mediaType] ?? ''}`);
        await fs.promises.writeFile(file, bytes, {mode: 0o600});
        this._entries.set(key, {path: file, mediaType, size: bytes.byteLength, usedAt: Date.now()});
        this._trim(key);
        return {path: file, mediaType};
    }

    /** Delete the least recently used files until the cache fits, but never `keep`. */
    private _trim(keep: string): void {
        let total = 0;
        for (const entry of this._entries.values()) {
            total += entry.size;
        }
        const oldestFirst = [...this._entries].sort(([, a], [, b]) => a.usedAt - b.usedAt);
        for (const [key, entry] of oldestFirst) {
            if (total <= MAX_BYTES) {
                break;
            }
            if (key !== keep) {
                fs.rmSync(entry.path, {force: true});
                this._entries.delete(key);
                total -= entry.size;
            }
        }
    }
}
