import { describe, it } from 'node:test';
import assert from 'node:assert';
import { categoryHref } from './links';

describe('categoryHref', () => {
    // The facet pages are built with slugify() (lib/facets.ts), so a category with a space or
    // capitals must reach the same URL the facet builder emits or the breadcrumb is a 404.
    it('uses the same slug the facet builder uses, not a lowercased label', () => {
        assert.strictEqual(categoryHref('Project tools'), '/categories/project-tools');
        assert.strictEqual(categoryHref('Design & type'), '/categories/design-type');
        assert.strictEqual(categoryHref('Scanned'), '/categories/scanned');
    });
});
