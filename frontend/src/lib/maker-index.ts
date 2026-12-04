/**
 * Maker pages from the store.
 *
 * A maker profile today comes only from the checked-in collection (`src/content/makers.json`), and
 * the approved-claim merge can only *raise* a badge on a profile that already exists
 * (`src/lib/claim-merge.ts:133-155` maps over `makers`). So a maker who verified their own domain
 * through the claim flow has an approved row in the store and **no page at all**: `/maker/<handle>`
 * builds nothing for them.
 *
 * The rules, and why each is there:
 *
 * - an approved claim is proof of a maker. The claim document already carries the handle and the
 *   domain, and approval is what makes it count (`backend/src/routes/admin.ts:428-441`), so this
 *   module never asks the admin path for a second write;
 * - a curated maker always wins: if the collection already has the handle, the claim only keeps
 *   raising its badge, and the editor's name and bio are never replaced by a derived row;
 * - a derived maker invents nothing. The name is the handle, the bio states the one verified fact,
 *   and the join date is the approval day — the day the maker became verifiable;
 * - the handle is compared lowercased, because a claim stores it as it was typed and the profile
 *   slug is lowercase; a miss would make an approval invisible;
 * - the newest approval per handle wins, since a retried approval leaves two rows for one claim;
 * - a site belongs to a maker when its published host is the maker's verified domain, under the same
 *   normalisation the badge uses (`src/lib/claim-merge.ts:46-62`). This is the only link: a scanned
 *   site carries no maker field (`backend/src/utils/sites.ts:37-58`).
 *
 * Pure: no Astro, no network, no database.
 */

import { bareDomain, bareHost, parseApprovedClaim, type ApprovedClaim } from './claim-merge';

/** The fields a claimed maker is created with. Everything here is an approved fact. */
export interface DerivedMaker {
    slug: string;
    name: string;
    bio: string;
    domain: string;
    verified: true;
    verifiedAt: Date;
    joinedAt: Date;
    claimStatus: 'claimed';
    editorMaintained: false;
    links: Record<string, never>;
    origin: 'claim';
}

/** The newest approval per handle, keyed lowercased. A retried approval leaves two rows. */
function newestPerHandle(rows: readonly unknown[] | null | undefined): Map<string, ApprovedClaim> {
    const map = new Map<string, ApprovedClaim>();
    if (!Array.isArray(rows)) return map;
    for (const raw of rows) {
        const claim = parseApprovedClaim(raw);
        if (!claim) continue;
        const key = claim.makerHandle.toLowerCase();
        const held = map.get(key);
        if (!held || claim.reviewedAt > held.reviewedAt) map.set(key, claim);
    }
    return map;
}

/** What a derived maker says about itself. Only the approval is a fact; nothing here guesses. */
export function claimedMaker(claim: ApprovedClaim): DerivedMaker {
    const handle = claim.makerHandle.toLowerCase();
    return {
        slug: handle,
        name: claim.makerHandle,
        bio: `Verified owner of ${claim.domain}.`,
        domain: claim.domain,
        verified: true,
        verifiedAt: claim.reviewedAt,
        joinedAt: claim.reviewedAt,
        claimStatus: 'claimed',
        editorMaintained: false,
        links: {},
        origin: 'claim',
    };
}

/**
 * Curated makers plus one derived row per approved claim nobody curated. Never mutates its input,
 * and preserves object identity for every curated row so a caller can diff cheaply.
 */
export function makersFromClaims<M extends { slug: string }>(
    makers: readonly M[],
    claims: readonly unknown[] | null | undefined
): (M | DerivedMaker)[] {
    const byHandle = newestPerHandle(claims);
    if (byHandle.size === 0) return [...makers];

    const known = new Set(makers.map((maker) => maker.slug.toLowerCase()));
    const derived: DerivedMaker[] = [];
    for (const [handle, claim] of byHandle) {
        if (known.has(handle)) continue;
        known.add(handle);
        derived.push(claimedMaker(claim));
    }
    derived.sort((a, b) => a.name.localeCompare(b.name));
    return [...makers, ...derived];
}

/**
 * The listings a maker owns: the merged site rows whose host is the maker's verified domain. A
 * maker with no recorded domain owns nothing this function can prove, so it returns an empty list.
 */
export function sitesForMaker<S extends { url: string }>(
    domain: string | undefined,
    sites: readonly S[]
): S[] {
    const wanted = domain ? bareDomain(domain) : '';
    if (!wanted || !wanted.includes('.')) return [];
    return sites.filter((site) => bareHost(site.url) === wanted);
}
