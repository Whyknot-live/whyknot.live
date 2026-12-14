import { getCollection, type CollectionEntry } from 'astro:content';
import { domainClaimState } from './domain-claim';
import { fetchCatalogLaunches, mergeLaunches } from './catalog-merge';
import { fetchIssueRows, mergeIssues, parseArchiveIssues, type ArchiveIssue } from './newsletter-archive';
import {
    applyVerifiedClaims,
    fetchApprovedClaims,
    parseApprovedClaim,
    type ApprovedClaim,
    type ClaimVerifyState,
} from './claim-merge';
import { makersFromClaims } from './maker-index';
import { backingVelocity } from './ranking';
import { isIndexableSite, loadSiteRows, mergeSiteRows, onceLogger } from './site-merge';
import { slugify } from './slug';
import newsletterSeed from '../content/newsletter.json';

export { domainClaimState } from './domain-claim';
export { isIndexableSite };
export { slugify };

export type SiteEntry = CollectionEntry<'sites'>;
export type LaunchEntry = CollectionEntry<'launches'>;
export type TopicEntry = CollectionEntry<'topics'>;
export type CollectionEntryData = CollectionEntry<'collections'>;

export type FlatSite = SiteEntry['data'] & {
    slug: string;
    // Derived from domainClaim, never stored by hand. See domainClaimState().
    verified: boolean;
    verifiedAt?: Date;
    // GOAL-14: the badge state the pages render. Editorial rows derive
    // `verified`/`unverified` from the boolean above (checked-in domainClaim
    // has no recheck data and never expires); store-claim rows carry the
    // recheck-derived `stale`/`expired` from claim-merge. Always set by the
    // mapping below, so pages can pass it straight to VerifyBadge.
    verifyState: ClaimVerifyState;
    // The scanned page's own og:image, when it published one. Store-backed sites only.
    screenshot?: string | null;
    // Where the entry came from: an editor's checked-in row, or an automated scan of the store.
    // A scan is anonymous input and stays out of the sitemap until an editor reviews it.
    origin?: 'editor' | 'scan';
    reviewed?: boolean;
};



export type FlatLaunch = LaunchEntry['data'] & {
    slug: string;
};

export type FlatCollection = CollectionEntryData['data'] & {
    slug: string;
};

export type MakerEntry = CollectionEntry<'makers'>;

export type FlatTopic = TopicEntry['data'] & {
    slug: string;
};

export type FlatMaker = MakerEntry['data'] & {
    slug: string;
    // Derived: a maker badge needs a claimed profile with a recorded domain.
    verified: boolean;
    // Set when an approved claim raised the badge; a hand-set claim keeps its own day.
    verifiedAt?: Date;
    // GOAL-14 badge state, same rule as FlatSite above: editorial makers are
    // `verified`/`unverified`; a store claim may carry `stale`/`expired`.
    verifyState: ClaimVerifyState;
    // `claim` marks a profile that exists only because an approved claim created it.
    origin?: 'editor' | 'claim';
};

/**
 * The verified badge's two sources, in one place.
 *
 * The checked-in `domainClaim` field still works; an approved claim in the store now raises the
 * same badge, because approval used to change nothing the site could see
 * (`backend/src/routes/admin.ts:431-441` writes `claims`, and the badge read only content).
 * `applyVerifiedClaims` may only raise a badge, never lower one.
 */
const announceClaimsFallback = onceLogger(console.info);

async function approvedClaims(): Promise<unknown[] | null> {
    const apiBase = (import.meta.env.PUBLIC_API_BASE_URL ?? '').trim();
    if (!apiBase) return null;
    return fetchApprovedClaims(apiBase, fetch, announceClaimsFallback);
}

// One line per build, however many pages ask for the list.
const announceSitesFallback = onceLogger(console.info);
const announceIssuesFallback = onceLogger(console.info);
const announceCatalogFallback = onceLogger(console.info);

/** The three inputs `getFlatSites` reads, injectable so a test can stand in for Astro and the store. */
export type SiteSourceDeps = {
    entries?: SiteEntry[];
    apiBase?: string;
    fetchImpl?: typeof fetch;
};

export async function getFlatSites(deps: SiteSourceDeps = {}): Promise<FlatSite[]> {
    const entries = deps.entries ?? (await getCollection('sites'));
    const curated = entries
        .map((entry) => {
            const claimState = domainClaimState(entry.data);
            return {
                slug: entry.id,
                ...entry.data,
                ...claimState,
                // Editorial boundary: a checked-in domainClaim never expires.
                verifyState: (claimState.verified ? 'verified' : 'unverified') as ClaimVerifyState,
                origin: 'editor' as const,
            };
        })
        .sort((a, b) => b.score - a.score);

    // A scanned site is a stored row (backend/src/utils/sites.ts); the checked-in collection is
    // the editor's copy. Merge keeps the editorial fields and takes the measured ones
    // (frontend/src/lib/site-merge.ts), and a store that is down leaves the collection intact.
    const apiBase = (deps.apiBase ?? import.meta.env.PUBLIC_API_BASE_URL ?? '').trim();
    const rows = await loadSiteRows(apiBase, curated.length === 0, deps.fetchImpl ?? fetch, announceSitesFallback);
    const mergedRaw: FlatSite[] = rows ? (mergeSiteRows(curated, rows) as FlatSite[]) : curated;
    // Scanned rows arrive without a verifyState; editorial default from the boolean.
    // A scanned row can also upgrade `verified` (site-merge) after the curated
    // mapping set verifyState, so recompute whenever the pair would disagree.
    const merged: FlatSite[] = mergedRaw.map((site) =>
        site.verifyState && !(site.verified && site.verifyState === 'unverified')
            ? site
            : { ...site, verifyState: (site.verified ? 'verified' : 'unverified') as ClaimVerifyState },
    );

    const claims = await approvedClaims();
    if (!claims) return merged.sort((a, b) => b.score - a.score);
    return applyVerifiedClaims([], merged, claims).sites.sort((a, b) => b.score - a.score);
}

/**
 * Publicly indexable sites for discovery feeds (`/rss.xml`, `/llms.txt`, `/llms-full.txt`).
 *
 * Excludes unreviewed automated scans while keeping checked-in editorial sites and reviewed scans.
 */
export async function getIndexableSites(deps: SiteSourceDeps = {}): Promise<FlatSite[]> {
    return (await getFlatSites(deps)).filter(isIndexableSite);
}

/**
 * The newsletter archive's one source.
 *
 * The seed is checked in (`src/content/newsletter.json`). Issues sent from the admin endpoint
 * are stored in Mongo and served by `GET /api/newsletter/issues`
 * (backend/src/routes/newsletter.ts); they are merged by `mergeIssues`, which keeps the seed
 * order and the store's wording. When the API base is unset, or the store does not answer, the
 * build uses the seed and says so in one line: a database outage never fails a build, and the
 * archive never shows an issue that is not complete.
 */
export async function getNewsletterIssues(): Promise<ArchiveIssue[]> {
    const seed = ((newsletterSeed as { issues?: unknown }).issues ?? []) as unknown[];
    // The seed goes through the same parser as the store: one malformed row is dropped, never
    // rendered as a half issue.
    const curated = parseArchiveIssues(seed);

    const apiBase = (import.meta.env.PUBLIC_API_BASE_URL ?? '').trim();
    if (!apiBase) return curated;

    const rows = await fetchIssueRows(apiBase, fetch, announceIssuesFallback);
    if (!rows) return curated;
    return mergeIssues(curated, rows);
}

/**
 * The launch board's one source.
 *
 * Curated entries come from the content collection. An approved submission lives in Mongo and
 * arrives from `GET /api/launches` (backend/src/routes/catalog.ts); it is merged by
 * `mergeLaunches`, which keeps the curated order and the store's wording. When the API base is
 * unset, or the store does not answer, the build uses the collection and says so in one line:
 * a database outage never fails a build, and the site never shows an invented launch.
 */
export async function getFlatLaunches(): Promise<FlatLaunch[]> {
    const entries = await getCollection('launches');
    const curated = entries
        .map((entry) => ({ slug: entry.id, ...entry.data }))
        .sort((a, b) => a.rank - b.rank);

    const apiBase = (import.meta.env.PUBLIC_API_BASE_URL ?? '').trim();
    if (!apiBase) return curated;

    const rows = await fetchCatalogLaunches(apiBase, fetch, announceCatalogFallback);
    if (!rows) return curated;
    return mergeLaunches(curated, rows, new Date()) as FlatLaunch[];
}

export async function getFlatCollections(): Promise<FlatCollection[]> {
    const entries = await getCollection('collections');
    return entries
        .map((entry) => ({ slug: entry.id, ...entry.data }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

export async function getFlatTopics(): Promise<FlatTopic[]> {
    const entries = await getCollection('topics');
    return entries
        .map((entry) => ({ slug: entry.id, ...entry.data }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

export async function getFlatMakers(): Promise<FlatMaker[]> {
    const entries = await getCollection('makers');
    const curated = entries
        .map((entry) => {
            const verified = entry.data.claimStatus === 'claimed' && Boolean(entry.data.domain);
            return {
                slug: entry.id,
                ...entry.data,
                verified,
                // Editorial boundary: a checked-in maker claim never expires.
                verifyState: (verified ? 'verified' : 'unverified') as ClaimVerifyState,
            };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    const claims = await approvedClaims();
    if (!claims) return curated;
    // Approval raises a badge on a profile the collection already has, and now also creates the
    // profile for a maker nobody curated: an approved claim is the only proof of a maker we hold.
    const raised = applyVerifiedClaims(curated, [], claims).makers;
    const mergedMakers = makersFromClaims(raised, claims);
    // Claim-derived profiles are built by maker-index from the claim's approval day alone;
    // enrich them here with the claim's recheck state so a stale/expired claim-derived maker
    // does not render as fresh `verified`.
    const claimByHandle = new Map<string, ApprovedClaim>();
    for (const raw of claims) {
        const claim = parseApprovedClaim(raw);
        if (!claim) continue;
        const key = claim.makerHandle.toLowerCase();
        const held = claimByHandle.get(key);
        if (!held || claim.reviewedAt > held.reviewedAt) claimByHandle.set(key, claim);
    }
    return mergedMakers
        .map((maker) => {
            const row = maker as FlatMaker;
            if (row.verifyState) return row;
            const claim = row.origin === 'claim' ? claimByHandle.get(row.slug.toLowerCase()) : undefined;
            if (claim) {
                return {
                    ...row,
                    verifyState: claim.badgeState as ClaimVerifyState,
                    verifiedAt: claim.lastPassAt ?? claim.reviewedAt,
                };
            }
            return { ...row, verifyState: (row.verified ? 'verified' : 'unverified') as ClaimVerifyState };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
}

export function launchesForMaker(launches: FlatLaunch[], handle: string): FlatLaunch[] {
    return launches.filter((launch) => launch.makerHandle === handle);
}

/**
 * Backing velocity: weighted votes plus triple-weighted discussion, per day live.
 *
 * The formula and the weights live in `lib/ranking.ts` so the boards and
 * `/legal/methodology` cannot disagree; this stays as the name the pages use.
 */
export function launchVelocity(launch: FlatLaunch, now: number): number {
    return backingVelocity(launch, now);
}

/** Single-value taxonomy facets present on a site. */
export type SiteFacetKey = 'category' | 'intent' | 'industry' | 'style';

export interface TaxonomyTerm {
    value: string;
    slug: string;
    count: number;
}

export function facetTerms(sites: FlatSite[], key: SiteFacetKey): TaxonomyTerm[] {
    const counts = new Map<string, { value: string; count: number }>();
    for (const site of sites) {
        const raw = site[key];
        if (!raw) continue;
        const slug = slugify(raw);
        const current = counts.get(slug) ?? { value: raw, count: 0 };
        current.count += 1;
        counts.set(slug, current);
    }
    return [...counts.entries()]
        .map(([slug, term]) => ({ ...term, slug }))
        .sort((a, b) => a.value.localeCompare(b.value));
}

export function sitesForFacet(sites: FlatSite[], key: SiteFacetKey, slug: string): FlatSite[] {
    return sites.filter((site) => site[key] && slugify(site[key] as string) === slug);
}

// The stack taxonomy lives in an Astro-free module so the bidirectional-link test can load it;
// this re-export keeps every page's import unchanged (row 13, alternatives graph).
export { stackTerms, sitesForStack } from './stack-terms';

/** Same-category first, then top-scored remainder. */
export function similarSites(sites: FlatSite[], current: FlatSite, count = 3): FlatSite[] {
    const others = sites.filter((site) => site.slug !== current.slug);
    const sameCategory = others.filter((site) => site.category === current.category);
    const rest = others.filter((site) => site.category !== current.category);
    return [...sameCategory, ...rest].slice(0, count);
}

export function collectionsForSite(collections: FlatCollection[], slug: string): FlatCollection[] {
    return collections.filter((collection) => collection.siteSlugs.includes(slug));
}

export function formatDate(value: Date | string): string {
    const date = value instanceof Date ? value : new Date(value);
    return date.toISOString().slice(0, 10);
}

// P1 launch-events thin wrappers (pure logic lives in ./launch-events, Astro-free).
// launchDayBounds lives there too so it is testable: it anchors on the newest
// NON-scheduled publishedAt (see launch-events.ts) and never on a future slot.
export { isIn30dWindow, isUpcoming, isScheduled, liveOnly, launchDayBounds, weeklyWinners, countdownParts, formatDayRange, weekKey, rankedRecent } from './launch-events';
export function launchScheduledAt(l: FlatLaunch): Date {
    return (l as unknown as { scheduledAt?: Date }).scheduledAt ?? l.publishedAt;
}
export function monthBoard(ls: FlatLaunch[], now: number): FlatLaunch[] {
    return ls.filter((l) => l.publishedAt.valueOf() <= now && now - l.publishedAt.valueOf() <= 30 * 24 * 60 * 60 * 1000)
        .sort((a, b) => b.publishedAt.valueOf() - a.publishedAt.valueOf());
}
