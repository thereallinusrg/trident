// SPDX-License-Identifier: AGPL-3.0-only
// Contacts as RPC v1 DTOs.
import {ActivityState, VerificationLevel} from '~/common/enum';

import type {Contact as ContactDto} from '../../../rpc-schema/v1';
import {type ContactStore, conversationId} from '../context';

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

export async function contactDto(contact: ContactStore): Promise<ContactDto> {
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
