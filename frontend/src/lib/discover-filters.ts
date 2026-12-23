/* Discover multi-facet filtering, sorting, and URL query state.
   Pure functions shared by /discover client script and unit tests.
   Honors C2 (verified uses only site.verified) and C3 (sort uses only
   score, performance, and publishedAt — never sponsored fields). */

export type DiscoverSortKey = 'score' | 'performance' | 'newest';

export interface DiscoverFilterState {
    category: string;
    stack: string;
    type: string;
    verified: boolean;
    sort: DiscoverSortKey;
}

export interface DiscoverFilterOptions {
    categories: readonly string[];
    stacks: readonly string[];
    types: readonly string[];
}

export interface DiscoverSiteMeta {
    category: string;
    type: string;
    stack: readonly string[];
    verified: boolean;
    lapsed?: boolean;
    score: number;
    performance: number;
    publishedAt: number;
}

export const DEFAULT_DISCOVER_STATE: DiscoverFilterState = Object.freeze({
    category: 'all',
    stack: 'all',
    type: 'all',
    verified: false,
    sort: 'score',
});

const VALID_SORTS: ReadonlySet<DiscoverSortKey> = new Set(['score', 'performance', 'newest']);

function matchOption(raw: string | null, allowed: readonly string[]): string {
    if (!raw) return 'all';
    const trimmed = raw.trim();
    if (!trimmed || trimmed.toLowerCase() === 'all') return 'all';
    const lower = trimmed.toLowerCase();
    const found = allowed.find((item) => item.toLowerCase() === lower);
    return found ?? 'all';
}

export function parseDiscoverParams(
    search: string,
    options: DiscoverFilterOptions,
): DiscoverFilterState {
    const params = new URLSearchParams(search);
    const category = matchOption(params.get('category'), options.categories);
    const stack = matchOption(params.get('stack'), options.stacks);
    const type = matchOption(params.get('type'), options.types);

    const rawVerified = (params.get('verified') ?? '').trim().toLowerCase();
    const verified = rawVerified === '1' || rawVerified === 'true';

    const rawSort = (params.get('sort') ?? '').trim().toLowerCase() as DiscoverSortKey;
    const sort: DiscoverSortKey = VALID_SORTS.has(rawSort) ? rawSort : 'score';

    return { category, stack, type, verified, sort };
}

export function serializeDiscoverParams(state: DiscoverFilterState): string {
    const params = new URLSearchParams();
    if (state.category && state.category !== 'all') params.set('category', state.category);
    if (state.stack && state.stack !== 'all') params.set('stack', state.stack);
    if (state.type && state.type !== 'all') params.set('type', state.type);
    if (state.verified) params.set('verified', '1');
    if (state.sort && state.sort !== 'score') params.set('sort', state.sort);
    const qs = params.toString();
    return qs ? `?${qs}` : '';
}

export function countActiveFilters(state: DiscoverFilterState): number {
    let count = 0;
    if (state.category !== 'all') count += 1;
    if (state.stack !== 'all') count += 1;
    if (state.type !== 'all') count += 1;
    if (state.verified) count += 1;
    return count;
}

export function hasNonDefaultState(state: DiscoverFilterState): boolean {
    return countActiveFilters(state) > 0 || state.sort !== 'score';
}

export function matchesDiscoverFilters(
    site: DiscoverSiteMeta,
    state: DiscoverFilterState,
): boolean {
    if (state.category !== 'all' && site.category !== state.category) return false;
    if (state.type !== 'all' && site.type !== state.type) return false;
    if (state.stack !== 'all' && !site.stack.includes(state.stack)) return false;
    if (state.verified && !site.verified) return false;
    return true;
}

export function compareDiscoverItems(
    a: DiscoverSiteMeta,
    b: DiscoverSiteMeta,
    sort: DiscoverSortKey,
): number {
    const lapsedDiff = Number(Boolean(a.lapsed)) - Number(Boolean(b.lapsed));
    if (lapsedDiff !== 0) return lapsedDiff;
    if (sort === 'performance') {
        const diff = b.performance - a.performance;
        return diff !== 0 ? diff : b.score - a.score;
    }
    if (sort === 'newest') {
        const diff = b.publishedAt - a.publishedAt;
        return diff !== 0 ? diff : b.score - a.score;
    }
    return b.score - a.score;
}
