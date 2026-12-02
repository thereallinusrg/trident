// SPDX-License-Identifier: AGPL-3.0-only
// Types for the part of `qrcode` the bridge bundles: its encoder, without the renderers (and the CLI
// dependencies that come with the package entry point).
declare module 'qrcode/lib/core/qrcode' {
    export function create(
        text: string,
        options?: {readonly errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H'},
    ): {readonly modules: {readonly size: number; readonly data: Uint8Array}};
}
