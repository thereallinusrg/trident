// SPDX-License-Identifier: AGPL-3.0-only
// Module resolve hook for tests that load src/ directly: the sources import siblings without an extension, as
// the bundler allows; Node's type stripping needs the `.ts`.
export async function resolve(specifier, context, next) {
    if (/^\.\.?\//u.test(specifier) && !/\.[cm]?[jt]s$/u.test(specifier)) {
        try {
            return await next(`${specifier}.ts`, context);
        } catch {
            // Not a .ts file: resolve as given.
        }
    }
    return await next(specifier, context);
}
