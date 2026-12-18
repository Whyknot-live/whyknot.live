import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readSource } from './guard-helpers';
import {
    EDITORIAL_SITES,
    bareSiteHost,
    editorialHostForSlug,
    replyTargetHost,
    type EditorialSiteRegistry,
} from '../utils/editorial-sites';

// FSA-03 follow-up: the maker-reply gate resolves an editorial entry-id slug
// to the host of the entry's checked-in URL. The registry shape below is the
// frontend collection's own shape (`frontend/src/content/sites.json`, loaded
// by `frontend/src/content.config.ts:101`): entry id -> { url, ... }.

const REGISTRY: EditorialSiteRegistry = {
    'arcade-atlas': { url: 'https://arcade-atlas.example' },
    'www-shop': { url: 'https://www.Shop.Example.com/some/path?q=1' },
    'broken-site': { url: '' },
    'no-url-site': {},
};

describe('editorial slug resolution (FSA-03 follow-up)', () => {
    it('resolves an editorial entry-id slug to its canonical URL host', () => {
        assert.strictEqual(editorialHostForSlug('arcade-atlas', REGISTRY), 'arcade-atlas.example');
        assert.strictEqual(replyTargetHost('arcade-atlas', REGISTRY), 'arcade-atlas.example');
    });

    it('strips www, case, path and query from the canonical URL host', () => {
        assert.strictEqual(editorialHostForSlug('www-shop', REGISTRY), 'shop.example.com');
    });

    it('answers null for a slug with no editorial entry (the host-slug fallback owns it)', () => {
        assert.strictEqual(editorialHostForSlug('ghost-site', REGISTRY), null);
        assert.strictEqual(editorialHostForSlug('acme.test', REGISTRY), null);
    });

    it('fails closed for a schemeless entry URL instead of targeting its bare string (catch hardening)', () => {
        const schemeless: EditorialSiteRegistry = { 'schemeless-site': { url: 'shop.example/some/path' } };
        assert.strictEqual(editorialHostForSlug('schemeless-site', schemeless), '');
        assert.strictEqual(replyTargetHost('schemeless-site', schemeless), '');
    });

    it('fails closed for an editorial entry whose URL yields no host — never falls back to the slug', () => {
        assert.strictEqual(editorialHostForSlug('broken-site', REGISTRY), '');
        assert.strictEqual(editorialHostForSlug('no-url-site', REGISTRY), '');
        assert.strictEqual(replyTargetHost('broken-site', REGISTRY), '');
        assert.strictEqual(replyTargetHost('no-url-site', REGISTRY), '');
    });

    it('leaves host-slug profiles on the slug-as-host rule, www included', () => {
        assert.strictEqual(replyTargetHost('acme.test', REGISTRY), 'acme.test');
        assert.strictEqual(replyTargetHost('WWW.Acme.Test', REGISTRY), 'acme.test');
        assert.strictEqual(bareSiteHost('https://WWW.Acme.Test:8443/path'), 'acme.test');
    });

    const isRegistryInSync = (registry: EditorialSiteRegistry, onDisk: Record<string, { url?: unknown }>): boolean => {
        const regKeys = Object.keys(registry).sort();
        const diskKeys = Object.keys(onDisk).sort();
        if (regKeys.length !== diskKeys.length) return false;
        for (let i = 0; i < regKeys.length; i++) {
            const key = regKeys[i];
            if (key !== diskKeys[i]) return false;
            if (JSON.stringify(registry[key]) !== JSON.stringify(onDisk[key])) return false;
        }
        return true;
    };

    it('the default registry IS the checked-in frontend sites collection (single source, no copy)', () => {
        // Read the file the frontend loads, by an independent path (fs, not the
        // module import), and pin the backend default to exactly its contents:
        // if the backend ever resolves from a divergent copy, this fails.
        const onDisk = JSON.parse(readSource(import.meta.url, '../../../frontend/src/content/sites.json')) as Record<
            string,
            { url?: unknown }
        >;
        assert.deepStrictEqual(EDITORIAL_SITES, onDisk);
        assert.strictEqual(isRegistryInSync(EDITORIAL_SITES, onDisk), true);
        for (const [slug, entry] of Object.entries(onDisk)) {
            let expected = '';
            try {
                expected = new URL(String(entry.url)).hostname.toLowerCase().replace(/^www\./, '');
            } catch {
                expected = '';
            }
            assert.strictEqual(editorialHostForSlug(slug), expected, slug);
            assert.strictEqual(replyTargetHost(slug), expected, slug);
        }
    });

    it('negative control: a divergent or missing entry fails the registry sync guard', () => {
        const onDisk = { 'arcade-atlas': { url: 'https://arcade-atlas.example' } };
        assert.strictEqual(isRegistryInSync({ 'arcade-atlas': { url: 'https://other.example' } }, onDisk), false);
        assert.strictEqual(isRegistryInSync({}, onDisk), false);
    });
});
