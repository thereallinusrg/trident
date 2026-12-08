// SPDX-License-Identifier: AGPL-3.0-only
// Where the bridge reads a conversation's contact or group from.
//
// Never a group's model store: upstream keeps every model store it hands to another thread live and posts each new
// view of it (RemoteModelStore.expose). A group's view holds contact model stores, which can't be cloned, so the next
// change to the group kills the worker with DataCloneError. Groups therefore go through Desktop's group detail view
// model and the group repository's profile picture, like Desktop's UI (`ud/common/dom/ui/profile-picture.ts`).
// Contacts keep their model store, whose view is plain data.
//
// No runtime imports: the unit tests load this file directly (test/receivers.test.mjs).

/** A conversation's receiver lookup, tagged (`context.ts` narrows upstream's DbReceiverLookup into this). */
export type TaggedLookup<TContactLookup, TGroupLookup> =
    | {readonly kind: 'contact'; readonly lookup: TContactLookup}
    | {readonly kind: 'group'; readonly lookup: TGroupLookup}
    | {readonly kind: 'distribution-list'};

/** The ways to a receiver the bridge may use; `context.ts` binds them to upstream's backend. */
export interface ReceiverSources<TContactLookup, TGroupLookup, TContact, TGroup, TPicture> {
    /** `model.contacts.getByUid` */
    readonly contact: (lookup: TContactLookup) => Promise<TContact | undefined>;
    /** The contact's `controller.profilePicture` */
    readonly contactPicture: (contact: TContact) => Promise<TPicture>;
    /** `viewModel.groupDetail` */
    readonly groupDetail: (lookup: TGroupLookup) => Promise<TGroup | undefined>;
    /** `model.groups.getProfilePicture` */
    readonly groupPicture: (lookup: TGroupLookup) => Promise<TPicture | undefined>;
}

export type Receiver<TContact, TGroup, TPicture> =
    | {readonly kind: 'contact'; readonly contact?: TContact; readonly picture?: TPicture}
    | {readonly kind: 'group'; readonly group?: TGroup; readonly picture?: TPicture}
    | {readonly kind: 'distribution-list'};

/** A conversation's receiver. Absent parts are gone (deleted meanwhile). */
export async function receiverOf<TContactLookup, TGroupLookup, TContact, TGroup, TPicture>(
    tagged: TaggedLookup<TContactLookup, TGroupLookup>,
    sources: ReceiverSources<TContactLookup, TGroupLookup, TContact, TGroup, TPicture>,
    withPicture = false,
): Promise<Receiver<TContact, TGroup, TPicture>> {
    switch (tagged.kind) {
        case 'contact': {
            const contact = await sources.contact(tagged.lookup);
            if (contact === undefined) {
                return {kind: 'contact'};
            }
            return withPicture
                ? {kind: 'contact', contact, picture: await sources.contactPicture(contact)}
                : {kind: 'contact', contact};
        }
        case 'group': {
            const group = await sources.groupDetail(tagged.lookup);
            const picture = withPicture ? await sources.groupPicture(tagged.lookup) : undefined;
            return {
                kind: 'group',
                ...(group !== undefined ? {group} : {}),
                ...(picture !== undefined ? {picture} : {}),
            };
        }
        default:
            // Distribution lists are a stub upstream (DESK-771).
            return {kind: 'distribution-list'};
    }
}
