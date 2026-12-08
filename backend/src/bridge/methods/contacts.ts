// SPDX-License-Identifier: AGPL-3.0-only
// The `contacts.*` methods.
import * as v from '@badrap/valita';

import {AcquaintanceLevel, VerificationLevel} from '~/common/enum';
import {isIdentityString} from '~/common/network/types';

import {type AddContactResult, type Contact as ContactDto, ErrorCode} from '../../../rpc-schema/v1';
import {
    parseParams,
    type SessionContext,
} from '../context';
import {contactDto} from '../dto/contact';
import {RpcError, type RpcHandlers} from '../rpc-server';

// Desktop's MAX_CONTACT_NAME_BYTES and MAX_GROUP_NAME_BYTES (`ud/app/ui/utils/constants.ts`).
const MAX_NAME_BYTES = 256;
export const boundedName = v.string().assert((name) => Buffer.byteLength(name) <= MAX_NAME_BYTES, 'name too long');
const contactName = boundedName.optional();
const ADD_CONTACT_PARAMS = v.object({
    identity: v.string(),
    firstName: contactName,
    lastName: contactName,
    // From a scanned contact QR code (`3mid:<ID>,<public key>`): 32 bytes as hex.
    publicKey: v
        .string()
        .assert((key) => /^[\da-f]{64}$/iu.test(key), 'publicKey must be 64 hex digits')
        .optional(),
});
const GET_CONTACT_PARAMS = v.object({identity: v.string()});

/** The contacts Desktop's contact list shows (`receiver-nav/helpers.ts`): added by the user, by name. */
async function listContacts(ctx: SessionContext): Promise<ContactDto[]> {
    const contacts = [...(await ctx.backend().model.contacts.getAll()).get()].filter(
        (contact) => contact.get().view.acquaintanceLevel === AcquaintanceLevel.DIRECT,
    );
    const dtos = await Promise.all(contacts.map(async (contact) => await contactDto(contact)));
    return dtos.sort((a, b) => a.name.localeCompare(b.name));
}

/** One contact of `contacts.list`, or null if the ID isn't one the user added. */
async function getContact(ctx: SessionContext, identity: string): Promise<ContactDto | null> {
    const contact = isIdentityString(identity)
        ? await ctx.backend().model.contacts.getByIdentity(identity)
        : undefined;
    if (contact === undefined || contact.get().view.acquaintanceLevel !== AcquaintanceLevel.DIRECT) {
        return null;
    }
    return await contactDto(contact);
}

/** Desktop's ContactAddForm.svelte in one call: look the ID up, then add it or upgrade a group-only contact. */
async function addContact(ctx: SessionContext, params: {
    identity: string;
    firstName?: string;
    lastName?: string;
    publicKey?: string;
}): Promise<AddContactResult> {
    const backend = ctx.backend();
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
        case 'new': {
            // A scanned key that matches the directory's verifies the contact in person, as on the phone (#39).
            const scanned = params.publicKey?.toLowerCase();
            if (scanned !== undefined && scanned !== Buffer.from(lookup.contactInit.publicKey).toString('hex')) {
                return {status: 'key-mismatch'};
            }
            const verificationLevel: VerificationLevel =
                scanned !== undefined ? VerificationLevel.FULLY_VERIFIED : lookup.contactInit.verificationLevel;
            // 'race': another device added it meanwhile; it exists now either way.
            await viewModelController.createContact({...lookup.contactInit, ...names, verificationLevel});
            break;
        }
        default:
            break;
    }
    const contact = await backend.model.contacts.getByIdentity(identity);
    if (contact === undefined) {
        throw new RpcError(ErrorCode.BACKEND_ERROR, `Contact not found after adding: ${identity}`);
    }
    if (params.publicKey !== undefined && lookup?.type !== 'new') {
        // Known already: the scanned key must be the one we have; then the contact is verified in person.
        if (params.publicKey.toLowerCase() !== Buffer.from(contact.get().view.publicKey).toString('hex')) {
            return {status: 'key-mismatch'};
        }
        if (contact.get().view.verificationLevel !== VerificationLevel.FULLY_VERIFIED) {
            await contact.get().controller.update.fromLocal({verificationLevel: VerificationLevel.FULLY_VERIFIED});
        }
    }
    return {status: lookup?.type === 'exists-direct' ? 'already-added' : 'added', contact: await contactDto(contact)};
}
export function contactHandlers(ctx: SessionContext): Pick<RpcHandlers, 'contacts.list' | 'contacts.get' | 'contacts.add'> {
    return {
        'contacts.list': async () => await listContacts(ctx),
        'contacts.get': async (params) => await getContact(ctx, parseParams(GET_CONTACT_PARAMS, params).identity),
        'contacts.add': async (params) => await addContact(ctx, parseParams(ADD_CONTACT_PARAMS, params)),
    };
}
