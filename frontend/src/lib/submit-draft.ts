/**
 * Submit form draft persistence.
 *
 * Keeps in-progress launch fields in localStorage under a versioned key so
 * refreshing /submit or visiting /pricing mid-flow never drops maker inputs.
 * Mirrors the storage-injection pattern in maker-session.ts.
 */

export const SUBMIT_DRAFT_KEY = 'whyknot:submit-draft:v1';
export const SUBMIT_DRAFT_VERSION = 1;

export type SubmitStep = 1 | 2 | 3;

export interface SubmitDraftScrapeMeta {
    title?: string;
    description?: string;
    stackHints?: string[];
    suggestedTagline?: string;
    suggestedTopics?: string[];
    ogImage?: string | null;
}

export interface SubmitDraft {
    version: typeof SUBMIT_DRAFT_VERSION;
    url: string;
    name: string;
    tagline: string;
    topics: string;
    makerHandle: string;
    story: string;
    step: SubmitStep;
    scrape?: SubmitDraftScrapeMeta;
    updatedAt: number;
}

export type SubmitDraftInput = Omit<SubmitDraft, 'version' | 'updatedAt'> & {
    updatedAt?: number;
};

/** Minimal Web Storage slice needed by this module (testable without a DOM). */
export type DraftStorage = {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
};

function browserStorage(): DraftStorage | null {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
}

function normalizeStep(value: unknown): SubmitStep {
    if (value === 2 || value === '2') return 2;
    if (value === 3 || value === '3') return 3;
    return 1;
}

function asString(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

function asStringArray(value: unknown): string[] | undefined {
    if (!Array.isArray(value)) return undefined;
    return value.filter((item): item is string => typeof item === 'string');
}

function normalizeScrapeMeta(value: unknown): SubmitDraftScrapeMeta | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const raw = value as Record<string, unknown>;
    const meta: SubmitDraftScrapeMeta = {};
    if (typeof raw.title === 'string') meta.title = raw.title;
    if (typeof raw.description === 'string') meta.description = raw.description;
    const stackHints = asStringArray(raw.stackHints);
    if (stackHints) meta.stackHints = stackHints;
    if (typeof raw.suggestedTagline === 'string') meta.suggestedTagline = raw.suggestedTagline;
    const suggestedTopics = asStringArray(raw.suggestedTopics);
    if (suggestedTopics) meta.suggestedTopics = suggestedTopics;
    if (typeof raw.ogImage === 'string' || raw.ogImage === null) {
        meta.ogImage = raw.ogImage;
    }
    return Object.keys(meta).length > 0 ? meta : undefined;
}

export function hasSubmitDraftContent(draft: Pick<SubmitDraft, 'url' | 'name' | 'tagline' | 'topics' | 'makerHandle' | 'story' | 'scrape'>): boolean {
    if (
        draft.url.trim() ||
        draft.name.trim() ||
        draft.tagline.trim() ||
        draft.topics.trim() ||
        draft.makerHandle.trim() ||
        draft.story.trim()
    ) {
        return true;
    }
    return Boolean(draft.scrape && Object.keys(draft.scrape).length > 0);
}

/** Slugify product name identically to backend/src/utils/submit.ts. */
export function slugifyLaunchName(name: string): string {
    const slug = name
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return slug || 'your-product';
}

/** Parse comma-separated topics into up to 5 trimmed unique tags. */
export function parseTopicList(raw: string, max = 5): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const part of raw.split(',')) {
        const cleaned = part.trim();
        if (!cleaned) continue;
        const key = cleaned.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(cleaned);
        if (out.length >= max) break;
    }
    return out;
}

export function saveSubmitDraft(
    input: SubmitDraftInput,
    storage: DraftStorage | null = browserStorage()
): void {
    if (!storage) return;
    const draft: SubmitDraft = {
        version: SUBMIT_DRAFT_VERSION,
        url: input.url,
        name: input.name,
        tagline: input.tagline,
        topics: input.topics,
        makerHandle: input.makerHandle,
        story: input.story,
        step: normalizeStep(input.step),
        scrape: input.scrape,
        updatedAt: typeof input.updatedAt === 'number' ? input.updatedAt : Date.now(),
    };
    try {
        if (!hasSubmitDraftContent(draft) && draft.step === 1) {
            storage.removeItem(SUBMIT_DRAFT_KEY);
            return;
        }
        storage.setItem(SUBMIT_DRAFT_KEY, JSON.stringify(draft));
    } catch {
        // Private mode or quota exceeded: submit still works without persistence.
    }
}

export function readSubmitDraft(
    storage: DraftStorage | null = browserStorage()
): SubmitDraft | null {
    if (!storage) return null;
    try {
        const raw = storage.getItem(SUBMIT_DRAFT_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Record<string, unknown> | null;
        if (!parsed || typeof parsed !== 'object' || parsed.version !== SUBMIT_DRAFT_VERSION) {
            return null;
        }
        const draft: SubmitDraft = {
            version: SUBMIT_DRAFT_VERSION,
            url: asString(parsed.url),
            name: asString(parsed.name),
            tagline: asString(parsed.tagline),
            topics: asString(parsed.topics),
            makerHandle: asString(parsed.makerHandle),
            story: asString(parsed.story),
            step: normalizeStep(parsed.step),
            scrape: normalizeScrapeMeta(parsed.scrape),
            updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
        };
        if (!hasSubmitDraftContent(draft) && draft.step === 1) {
            return null;
        }
        return draft;
    } catch {
        return null;
    }
}

export function clearSubmitDraft(
    storage: DraftStorage | null = browserStorage()
): void {
    if (!storage) return;
    try {
        storage.removeItem(SUBMIT_DRAFT_KEY);
    } catch {
        // Storage blocked: nothing to clear.
    }
}
