/**
 * discover — pure state, view preset, and URL query-param helpers for /discover.
 *
 * Astro-free so client scripts and unit tests share one contract.
 */

export type DiscoverView = 'all' | 'picks' | 'verified' | 'newest';
export type DiscoverSort = 'score' | 'performance' | 'newest';

export interface DiscoverState {
    view: DiscoverView;
    topic: string;
    sort: DiscoverSort;
}

export interface DiscoverCardMeta {
    topic: string;
    score: number;
    verified: boolean;
}

export const DISCOVER_VIEWS: readonly { id: DiscoverView; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'picks', label: "Editor's picks" },
    { id: 'verified', label: 'Verified' },
    { id: 'newest', label: 'Newest' },
];

const VIEW_ALIASES: Record<string, DiscoverView> = {
    all: 'all',
    trending: 'all',
    picks: 'picks',
    'editors-picks': 'picks',
    verified: 'verified',
    newest: 'newest',
    new: 'newest',
    rising: 'newest',
};

const VALID_SORTS = new Set<DiscoverSort>(['score', 'performance', 'newest']);

export function normalizeDiscoverView(raw: string | null | undefined): DiscoverView {
    if (!raw) return 'all';
    return VIEW_ALIASES[raw.trim().toLowerCase()] ?? 'all';
}

export function normalizeDiscoverSort(raw: string | null | undefined, view: DiscoverView): DiscoverSort {
    const key = raw?.trim().toLowerCase() as DiscoverSort | undefined;
    if (key && VALID_SORTS.has(key)) return key;
    return view === 'newest' ? 'newest' : 'score';
}

export function parseDiscoverParams(
    search: string,
    validTopics: ReadonlySet<string>,
): DiscoverState {
    const params = new URLSearchParams(search);
    const view = normalizeDiscoverView(params.get('view'));
    const rawTopic = params.get('topic')?.trim().toLowerCase() ?? 'all';
    const topic = rawTopic !== 'all' && validTopics.has(rawTopic) ? rawTopic : 'all';
    const sort = normalizeDiscoverSort(params.get('sort'), view);
    return { view, topic, sort };
}

export function serializeDiscoverParams(state: DiscoverState): string {
    const params = new URLSearchParams();
    if (state.view !== 'all') {
        params.set('view', state.view);
    }
    if (state.topic !== 'all') {
        params.set('topic', state.topic);
    }
    const defaultSort: DiscoverSort = state.view === 'newest' ? 'newest' : 'score';
    if (state.sort !== defaultSort) {
        params.set('sort', state.sort);
    }
    const qs = params.toString();
    return qs ? `?${qs}` : '';
}

export function matchesDiscoverView(card: Pick<DiscoverCardMeta, 'score' | 'verified'>, view: DiscoverView): boolean {
    if (view === 'picks') return card.score >= 90;
    if (view === 'verified') return card.verified;
    return true;
}
