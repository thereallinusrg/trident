// SPDX-License-Identifier: AGPL-3.0-only
// Reuses upstream's CLI build config, so import.meta.env.* is injected exactly as upstream does it.
// Runs with cwd = apps/desktop (see the build script): upstream's config reads ./package.json and ./src.
import * as path from 'node:path';
import {fileURLToPath} from 'node:url';

import type {ConfigEnv, UserConfig} from 'vite';

import upstreamConfig from '../desktop/config/vite.config';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP_SRC = path.join(HERE, '../desktop/src');

export default function defineConfig(env: ConfigEnv): UserConfig {
    process.env.VITE_MAKE ??= 'cli,cli,consumer,live';
    const config = upstreamConfig(env);
    return {
        ...config,
        define: {
            ...config.define,
            // Vite 8 (rolldown) turns import.meta.url into `{}.url` in CJS output, and libthreema's wasm-bindgen
            // init then fails on `new URL("data:…", "undefined")`. Give it the bundle's own file URL instead.
            'import.meta.url': 'require("node:url").pathToFileURL(__filename).href',
        },
        build: {
            ...config.build,
            target: 'node22',
            outDir: path.join(HERE, 'dist'),
            lib: {
                entry: {
                    index: path.join(HERE, 'src/index.ts'),
                    'backend-worker': path.join(HERE, 'src/host/backend-worker.ts'),
                },
                formats: ['cjs'],
            },
            rollupOptions: {
                ...config.build?.rollupOptions,
                // Kept external: bundled, vite would swap its `util`/`fs` for browser polyfills. The packaged
                // node_modules holds it next to argon2 and better-sqlcipher (scripts/build-rpm.sh).
                external: ['undici'],
            },
        },
        resolve: {
            // Upstream's tsconfig-paths plugin only covers its own sources, not ours.
            alias: [{find: /^~\/(app|common|worker)\//u, replacement: `${DESKTOP_SRC}/$1/`}],
            // One mediabunny: @mediabunny/aac-encoder registers itself with the copy upstream converts with.
            dedupe: ['mediabunny'],
        },
    };
}
