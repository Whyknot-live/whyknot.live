import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractCallExpression, readSource } from './guard-helpers';
import type { Filter } from 'mongodb';
import { MAIL_SEARCH_MAX_LENGTH, buildMailListFilter, type MailMessageDoc } from '../routes/mail';

/** The regex branches of a search filter, by field name. */
function patternOf(filter: Filter<MailMessageDoc>, field: string): RegExp | undefined {
    const branches = (filter.$or ?? []) as unknown as Array<Record<string, RegExp>>;
    for (const branch of branches) {
        if (branch[field]) return branch[field];
    }
    return undefined;
}

test('a blank or missing query filters nothing', () => {
    assert.deepEqual(buildMailListFilter(undefined), {});
    assert.deepEqual(buildMailListFilter(''), {});
    assert.deepEqual(buildMailListFilter('   '), {});
});

test('a query searches subject, sender name, sender address, snippet and body', () => {
    const filter = buildMailListFilter('pricing');
    const branches = (filter.$or ?? []) as unknown as Array<Record<string, RegExp>>;
    const fields = branches
        .map((branch) => Object.keys(branch))
        .flat()
        .sort();
    assert.deepEqual(fields, ['from.email', 'from.name', 'snippet', 'subject', 'text']);
});

test('the search is case-insensitive across each field it names', () => {
    const filter = buildMailListFilter('READER');
    const pattern = patternOf(filter, 'from.email');
    assert.ok(pattern);
    assert.ok(pattern.flags.includes('i'));
    assert.ok(pattern.test('reader@example.com'));
    assert.ok(patternOf(filter, 'from.name')?.test('Reader'));
    assert.ok(patternOf(filter, 'subject')?.test('A reader asks'));
    assert.ok(patternOf(filter, 'snippet')?.test('the reader wrote'));
    assert.ok(patternOf(filter, 'text')?.test('DEAR READER'));
});

test('regex characters in the query are matched literally, never compiled', () => {
    const filter = buildMailListFilter('a.*b?');
    const pattern = patternOf(filter, 'subject');
    assert.ok(pattern);
    assert.ok(pattern.test('a.*b?'));
    assert.ok(!pattern.test('axxb'));
    assert.ok(pattern.source.includes('\\.'));
    assert.ok(pattern.source.includes('\\*'));
    assert.ok(pattern.source.includes('\\?'));
});

test('a query is bounded so it cannot ask the store for a huge expression', () => {
    const filter = buildMailListFilter('x'.repeat(MAIL_SEARCH_MAX_LENGTH + 400));
    const pattern = patternOf(filter, 'subject');
    assert.ok(pattern);
    assert.equal(pattern.source.length, MAIL_SEARCH_MAX_LENGTH);
});

test('bracket-heavy input stays a literal search', () => {
    const filter = buildMailListFilter('((([');
    const pattern = patternOf(filter, 'text');
    assert.ok(pattern);
    assert.ok(pattern.test('subject: (((['));
    assert.ok(!pattern.test('anything else'));
});

function hasGuardedMailSearchListRoute(source: string): boolean {
    const listRoute = extractCallExpression(source, /mailRouter\.get\s*\(\s*['"]\/mail['"]/);
    if (!listRoute) return false;
    return (
        listRoute.includes('verifyAdminToken') &&
        listRoute.includes('buildMailListFilter') &&
        listRoute.includes('clampMailLimit') &&
        !/new\s+RegExp\s*\(/.test(listRoute)
    );
}

test('the list route uses the shared filter and stays admin-only', () => {
    const source = readSource(import.meta.url, '../routes/mail.ts');
    assert.equal(
        hasGuardedMailSearchListRoute(source),
        true,
        'mail list route must stay admin-only and use buildMailListFilter without inline RegExp',
    );
});

test('negative control: inline new RegExp or missing buildMailListFilter fails the list search guard', () => {
    const withRawRegex = `
    mailRouter.get('/mail', verifyAdminToken, async (c) => {
      const q = c.req.query('q')
      const rx = new RegExp(q, 'i')
      const filter = buildMailListFilter(q)
      const limit = clampMailLimit(c.req.query('limit'))
      return c.json({ rx, filter, limit })
    })
  `;
    assert.equal(hasGuardedMailSearchListRoute(withRawRegex), false, 'inline new RegExp must fail');

    const missingAdmin = `
    mailRouter.get('/mail', async (c) => {
      const filter = buildMailListFilter(c.req.query('q'))
      const limit = clampMailLimit(c.req.query('limit'))
      return c.json({ filter, limit })
    })
    mailRouter.get('/mail/:id', verifyAdminToken, async (c) => c.json({}))
  `;
    assert.equal(hasGuardedMailSearchListRoute(missingAdmin), false, 'missing verifyAdminToken on /mail must fail');
});
