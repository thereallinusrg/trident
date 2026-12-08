// SPDX-License-Identifier: AGPL-3.0-only
// Checks RPC results and notifications that tests see against the types in rpc-schema/v1.ts (#72).
//
// Each value becomes a typed constant in a small TypeScript file, which the compiler checks against v1.ts. Object
// literals get TypeScript's excess property check, so a field the schema doesn't declare fails too, not only a
// missing or mistyped one. Tests record values with `expectResult`/`expectNotification`; `checkRecorded` compiles
// them all at once (one compile takes about a second).
import * as path from 'node:path';
import ts from 'typescript';

const SCHEMA = path.join(import.meta.dirname, '..', 'rpc-schema', 'v1.ts');
const recorded = [];

/** Record `result` of a successful call of `method` for checking against `Methods[method]['result']`. */
export function expectResult(method, result) {
    recorded.push([`V.Methods[${JSON.stringify(method)}]['result']`, result, `result of ${method}`]);
}

/** Record the params of a notification for checking against `Notifications[method]`. */
export function expectNotification(method, params) {
    recorded.push([`V.Notifications[${JSON.stringify(method)}]`, params, `notification ${method}`]);
}

/** Compile everything recorded so far; return one line per problem (empty if all match the schema). */
export function checkRecorded() {
    const file = path.join(path.dirname(SCHEMA), '__recorded.ts');
    const lines = [`import type * as V from './v1.ts';`];
    for (const [i, [type, value]] of recorded.entries()) {
        lines.push(`export const v${i}: ${type} = ${JSON.stringify(value)};`);
    }
    const source = lines.join('\n');
    const options = {
        strict: true,
        exactOptionalPropertyTypes: true,
        noEmit: true,
        allowImportingTsExtensions: true,
        lib: ['lib.es2022.d.ts'],
        types: [],
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
    };
    const host = ts.createCompilerHost(options);
    const readFile = host.readFile.bind(host);
    host.readFile = (name) => (path.resolve(name) === file ? source : readFile(name));
    const fileExists = host.fileExists.bind(host);
    host.fileExists = (name) => path.resolve(name) === file || fileExists(name);
    const getSourceFile = host.getSourceFile.bind(host);
    host.getSourceFile = (name, language) =>
        path.resolve(name) === file ? ts.createSourceFile(name, source, language) : getSourceFile(name, language);
    const program = ts.createProgram([file], options, host);
    return ts.getPreEmitDiagnostics(program).map((diagnostic) => {
        const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
        if (diagnostic.file === undefined || path.resolve(diagnostic.file.fileName) !== file) {
            return message;
        }
        const {line} = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
        const [, value, what] = recorded[line - 1] ?? [];
        return `${what ?? 'unknown'}: ${message}\n    ${JSON.stringify(value)}`;
    });
}
