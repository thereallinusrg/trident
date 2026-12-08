// SPDX-License-Identifier: AGPL-3.0-only
// Which files messages.sendFiles may read (#67). Only the app calls the RPC, with picker results and its own prepared
// files; this is defence in depth, so a confused caller can't make the bridge send its keys or database.
// Only Node imports: the unit tests load this file directly (test/send-paths.test.mjs).
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface SendDirs {
    /** Anything below it may be sent... */
    readonly home: string;
    /** ...except below these (the profile, the media cache)... */
    readonly forbidden: readonly string[];
    /** ...but the app's prepared files here always may, even if the outbox is inside the profile. */
    readonly outbox: string;
}

export type SendablePath =
    | {readonly ok: true; readonly real: string}
    | {readonly ok: false; readonly problem: 'not-found' | 'not-allowed'; readonly message: string};

function real(file: string): string | undefined {
    try {
        return fs.realpathSync.native(file);
    } catch {
        return undefined;
    }
}

function inside(file: string, dir: string): boolean {
    const dirReal = real(dir) ?? path.resolve(dir);
    return file.startsWith(dirReal + path.sep);
}

/** The real path of `file` if it may be sent: a regular file, decided by where it really is (symlinks resolved). */
export function sendablePath(file: string, dirs: SendDirs): SendablePath {
    const resolved = real(file);
    if (resolved === undefined) {
        return {ok: false, problem: 'not-found', message: `No such file: ${file}`};
    }
    if (!fs.statSync(resolved).isFile()) {
        return {ok: false, problem: 'not-allowed', message: `Not a regular file: ${file}`};
    }
    if (!inside(resolved, dirs.outbox)) {
        if (dirs.forbidden.some((dir) => inside(resolved, dir))) {
            return {ok: false, problem: 'not-allowed', message: `Trident's own data can't be sent: ${file}`};
        }
        if (!inside(resolved, dirs.home)) {
            return {ok: false, problem: 'not-allowed', message: `Not below the home directory: ${file}`};
        }
    }
    return {ok: true, real: resolved};
}

/** The real path of `file` if it is one of the outbox's (to delete after sending), as the read decided it. */
export function outboxFile(file: string, outbox: string): string | undefined {
    const resolved = real(file);
    return resolved !== undefined && inside(resolved, outbox) ? resolved : undefined;
}
