import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
    SUBMIT_DRAFT_KEY,
    clearSubmitDraft,
    parseTopicList,
    readSubmitDraft,
    saveSubmitDraft,
    slugifyLaunchName,
    type DraftStorage,
} from './submit-draft';

function fakeStorage(): DraftStorage & { map: Map<string, string> } {
    const map = new Map<string, string>();
    return {
        map,
        getItem: (key: string) => map.get(key) ?? null,
        setItem: (key: string, value: string) => {
            map.set(key, value);
        },
        removeItem: (key: string) => {
            map.delete(key);
        },
    };
}

describe('submit draft storage', () => {
    it('round-trips all fields, step, and scrape metadata under the versioned key', () => {
        const storage = fakeStorage();
        saveSubmitDraft(
            {
                url: 'https://kestrel.dev',
                name: 'Kestrel',
                tagline: 'Fast local SQLite explorer for desktop teams',
                topics: 'devtools, sqlite, desktop',
                makerHandle: '@arjun',
                story: 'Built for fast offline queries.',
                step: 2,
                scrape: {
                    title: 'Kestrel',
                    description: 'Fast local SQLite explorer for desktop teams',
                    stackHints: ['astro'],
                    suggestedTagline: 'Fast local SQLite explorer for desktop teams',
                    suggestedTopics: ['devtools', 'sqlite', 'desktop'],
                    ogImage: 'https://kestrel.dev/og.png',
                },
                updatedAt: 1700000000000,
            },
            storage
        );

        assert.ok(storage.map.has(SUBMIT_DRAFT_KEY));
        const restored = readSubmitDraft(storage);
        assert.deepStrictEqual(restored, {
            version: 1,
            url: 'https://kestrel.dev',
            name: 'Kestrel',
            tagline: 'Fast local SQLite explorer for desktop teams',
            topics: 'devtools, sqlite, desktop',
            makerHandle: '@arjun',
            story: 'Built for fast offline queries.',
            step: 2,
            scrape: {
                title: 'Kestrel',
                description: 'Fast local SQLite explorer for desktop teams',
                stackHints: ['astro'],
                suggestedTagline: 'Fast local SQLite explorer for desktop teams',
                suggestedTopics: ['devtools', 'sqlite', 'desktop'],
                ogImage: 'https://kestrel.dev/og.png',
            },
            updatedAt: 1700000000000,
        });
    });

    it('clears the stored draft on clearSubmitDraft', () => {
        const storage = fakeStorage();
        saveSubmitDraft(
            {
                url: 'https://kestrel.dev',
                name: 'Kestrel',
                tagline: '',
                topics: '',
                makerHandle: '',
                story: '',
                step: 1,
            },
            storage
        );
        clearSubmitDraft(storage);
        assert.strictEqual(readSubmitDraft(storage), null);
        assert.strictEqual(storage.map.has(SUBMIT_DRAFT_KEY), false);
    });

    it('removes the entry instead of saving an empty step-1 draft', () => {
        const storage = fakeStorage();
        saveSubmitDraft(
            {
                url: 'https://kestrel.dev',
                name: '',
                tagline: '',
                topics: '',
                makerHandle: '',
                story: '',
                step: 1,
            },
            storage
        );
        assert.ok(storage.map.has(SUBMIT_DRAFT_KEY));

        saveSubmitDraft(
            {
                url: '',
                name: '',
                tagline: '',
                topics: '',
                makerHandle: '',
                story: '',
                step: 1,
            },
            storage
        );
        assert.strictEqual(storage.map.has(SUBMIT_DRAFT_KEY), false);
    });

    it('ignores corrupt JSON and mismatched schema versions', () => {
        const storage = fakeStorage();
        storage.setItem(SUBMIT_DRAFT_KEY, '{not-json');
        assert.strictEqual(readSubmitDraft(storage), null);

        storage.setItem(SUBMIT_DRAFT_KEY, JSON.stringify({ version: 2, url: 'https://a.com' }));
        assert.strictEqual(readSubmitDraft(storage), null);
    });

    it('survives storage errors and missing storage', () => {
        const broken: DraftStorage = {
            getItem: () => {
                throw new Error('blocked');
            },
            setItem: () => {
                throw new Error('quota');
            },
            removeItem: () => {
                throw new Error('blocked');
            },
        };
        assert.doesNotThrow(() =>
            saveSubmitDraft(
                { url: 'https://kestrel.dev', name: '', tagline: '', topics: '', makerHandle: '', story: '', step: 1 },
                broken
            )
        );
        assert.strictEqual(readSubmitDraft(broken), null);
        assert.doesNotThrow(() => clearSubmitDraft(broken));
        assert.strictEqual(readSubmitDraft(null), null);
    });
});

describe('submit preview helpers', () => {
    it('slugifies launch names with a fallback for empty strings', () => {
        assert.strictEqual(slugifyLaunchName('Kestrel DB 2.0'), 'kestrel-db-2-0');
        assert.strictEqual(slugifyLaunchName('   '), 'your-product');
    });

    it('parses up to 5 deduplicated topics', () => {
        assert.deepStrictEqual(
            parseTopicList('devtools, sqlite, DevTools, desktop, macos, cli, extra'),
            ['devtools', 'sqlite', 'desktop', 'macos', 'cli']
        );
    });
});
