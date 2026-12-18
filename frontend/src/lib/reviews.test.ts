import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import {
    MAX_BODY,
    MAX_REPLY_BODY,
    MIN_BODY,
    MIN_REPLY_BODY,
    averageLabel,
    readReviews,
    readSiteReviews,
    replyFormProblem,
    reviewFormProblem,
    reviewsUrl,
    writeHelpfulVote,
    writeMakerReply,
    writeReview,
} from './reviews';

type Call = { url: string; init?: RequestInit };

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });
}

function recorder(response: () => Response): { fetchImpl: typeof fetch; calls: Call[] } {
    const calls: Call[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init });
        return response();
    }) as unknown as typeof fetch;
    return { fetchImpl, calls };
}

const REVIEW = {
    author: 'jay',
    handle: 'jay',
    rating: 4,
    date: '2026-12-04T12:00:00.000Z',
    body: 'A careful audit with a report I could act on.',
};

const ANSWER = { ok: true, average: 4, count: 1, reviews: [REVIEW] };

describe('reviews url', () => {
    it('trims trailing slashes and keeps the api prefix', () => {
        assert.strictEqual(
            reviewsUrl('https://api.example.com//', 'acme.test'),
            'https://api.example.com/api/sites/acme.test/reviews',
        );
    });

    it('encodes the slug so a crafted one cannot add a path segment', () => {
        assert.strictEqual(
            reviewsUrl('https://api.example.com', 'a/b?c'),
            'https://api.example.com/api/sites/a%2Fb%3Fc/reviews',
        );
    });
});

describe('reading an answer', () => {
    it('keeps an honest empty site: no average, a zero count', () => {
        assert.deepStrictEqual(readReviews({ ok: true, average: null, count: 0, reviews: [] }), {
            average: null,
            count: 0,
            reviews: [],
        });
    });

    it('keeps the served numbers and the served reviews', () => {
        const summary = readReviews(ANSWER);
        assert.deepStrictEqual(summary, { average: 4, count: 1, reviews: [REVIEW] });
    });

    it('refuses a broken answer rather than printing a placeholder', () => {
        const broken = [
            { ok: false, average: null, count: 0, reviews: [] },
            { ok: true, average: null, count: -1, reviews: [] },
            { ok: true, average: null, count: 1.5, reviews: [] },
            { ok: true, average: 0, count: 1, reviews: [REVIEW] },
            { ok: true, average: 5.5, count: 1, reviews: [REVIEW] },
            { ok: true, average: 4, count: 1, reviews: 'none' },
            { ok: true, average: 4, count: 1, reviews: [{ ...REVIEW, rating: 9 }] },
        ];
        for (const payload of broken) {
            assert.strictEqual(readReviews(payload), null, JSON.stringify(payload));
        }
    });
});

describe('the form rule', () => {
    it('wants a whole star', () => {
        for (const rating of [0, 6, 4.5, null]) {
            assert.match(String(reviewFormProblem(rating, 'x'.repeat(40))), /1 to 5 stars/);
        }
    });

    it('measures at the server limits', () => {
        assert.ok(reviewFormProblem(4, 'x'.repeat(MIN_BODY - 1)));
        assert.strictEqual(reviewFormProblem(4, 'x'.repeat(MIN_BODY)), null);
        assert.strictEqual(reviewFormProblem(4, 'x'.repeat(MAX_BODY)), null);
        assert.ok(reviewFormProblem(4, 'x'.repeat(MAX_BODY + 1)));
    });

    it('labels a summary without inventing a number', () => {
        assert.strictEqual(averageLabel(null, 0), 'No reviews yet');
        assert.strictEqual(averageLabel(5, 1), '5.0 from 1 review');
        assert.strictEqual(averageLabel(4.5, 3), '4.5 from 3 reviews');
    });
});

describe('writing a review', () => {
    const base = { apiBase: 'https://api.example.com', slug: 'acme.test', rating: 4, body: 'x'.repeat(40) };

    it('posts with the token in the header and returns the server summary', async () => {
        const { fetchImpl, calls } = recorder(() => jsonResponse({ ...ANSWER, created: true }));
        const result = await writeReview({ ...base, token: 'tok', fetchImpl });
        assert.strictEqual(result.kind, 'ok');
        if (result.kind !== 'ok') return;
        assert.strictEqual(result.created, true);
        assert.strictEqual(result.summary.count, 1);
        assert.strictEqual(calls.length, 1);
        assert.strictEqual(calls[0].init?.method, 'POST');
        const headers = calls[0].init?.headers as Record<string, string>;
        assert.strictEqual(headers.Authorization, 'Bearer tok');
        assert.ok(!String(calls[0].url).includes('tok'), 'the token must not travel in the URL');
        assert.strictEqual(JSON.parse(String(calls[0].init?.body)).rating, 4);
    });

    it('does not send a review the form already refuses', async () => {
        const { fetchImpl, calls } = recorder(() => jsonResponse(ANSWER));
        const result = await writeReview({ ...base, body: 'too short', token: 'tok', fetchImpl });
        assert.strictEqual(result.kind, 'invalid');
        assert.strictEqual(calls.length, 0);
    });

    it('needs a token before it sends anything', async () => {
        const { fetchImpl, calls } = recorder(() => jsonResponse(ANSWER));
        const result = await writeReview({ ...base, token: '', fetchImpl });
        assert.strictEqual(result.kind, 'unauthorized');
        assert.strictEqual(calls.length, 0);
    });

    it('maps every refusal to its own result', async () => {
        const cases: [number, string][] = [
            [401, 'unauthorized'],
            [404, 'not_found'],
            [503, 'unavailable'],
        ];
        for (const [status, kind] of cases) {
            const { fetchImpl } = recorder(() => jsonResponse({ ok: false }, status));
            const result = await writeReview({ ...base, token: 'tok', fetchImpl });
            assert.strictEqual(result.kind, kind, `status ${status}`);
        }
    });

    it('carries the server’s own sentence for a refusal', async () => {
        const { fetchImpl } = recorder(() =>
            jsonResponse({ ok: false, reason: 'A review needs between 20 and 600 characters.' }, 400),
        );
        const result = await writeReview({ ...base, token: 'tok', fetchImpl });
        assert.strictEqual(result.kind, 'invalid');
        if (result.kind === 'invalid') {
            assert.match(result.reason, /20 and 600/);
        }
    });

    it('reads a queued review as pending, and shows no card for it', async () => {
        // Jay's pick, 5 Dec 2026: an editor approves before it shows. The answer carries `pending`
        // and no card, so the page must not print one the profile does not have.
        const { fetchImpl } = recorder(() =>
            jsonResponse({
                ok: true,
                created: true,
                status: 'pending',
                review: null,
                average: null,
                count: 0,
                reviews: [],
            }),
        );
        const result = await writeReview({ ...base, token: 'tok', fetchImpl });
        assert.strictEqual(result.kind, 'ok');
        if (result.kind !== 'ok') return;
        assert.strictEqual(result.state, 'pending');
        assert.strictEqual(result.review, null);
        assert.strictEqual(result.summary.count, 0);
    });

    it('keeps the published cards the server sends back after a pending post (FSA-04b)', async () => {
        // The page paints this summary wholesale: a pending post must return the published
        // list it already had, never an empty one, or the cards vanish until reload.
        const published = {
            author: 'Ada Byron',
            handle: 'ada-byron',
            rating: 5,
            date: '2026-12-01T10:00:00.000Z',
            body: 'x'.repeat(40),
        };
        const { fetchImpl } = recorder(() =>
            jsonResponse({
                ok: true,
                created: true,
                status: 'pending',
                review: null,
                average: 5,
                count: 1,
                reviews: [published],
            }),
        );
        const result = await writeReview({ ...base, token: 'tok', fetchImpl });
        assert.strictEqual(result.kind, 'ok');
        if (result.kind !== 'ok') return;
        assert.strictEqual(result.state, 'pending');
        assert.deepStrictEqual(result.summary.reviews, [published]);
        assert.strictEqual(result.summary.count, 1);
    });

    it('treats a missing status as a published review, which is what an older server did', async () => {
        const { fetchImpl } = recorder(() => jsonResponse(ANSWER));
        const result = await writeReview({ ...base, token: 'tok', fetchImpl });
        assert.strictEqual(result.kind, 'ok');
        if (result.kind !== 'ok') return;
        assert.strictEqual(result.state, 'approved');
    });

    it('answers a network throw without a status code', async () => {
        const fetchImpl = (async () => {
            throw new Error('offline');
        }) as unknown as typeof fetch;
        const result = await writeReview({ ...base, token: 'tok', fetchImpl });
        assert.deepStrictEqual(result, { kind: 'failed', status: 0 });
    });
});

describe('reading a site with no reviews yet (alertcopy-fix defect 2)', () => {
    const base = { apiBase: 'https://api.example.com', slug: 'acme.test' };

    it('empty-but-healthy answers ok with an honest empty summary, never an error kind', async () => {
        // Deliberate pin (alertcopy-fix defect 2): a backend that is up and a site
        // nobody has reviewed answer { ok:true, average:null, count:0, reviews:[] }
        // (backend routes/reviews.ts GET), which must read as ok-empty so the
        // profile paints "No reviews yet" — error copy is for real failures only.
        const { fetchImpl } = recorder(() => jsonResponse({ ok: true, average: null, count: 0, reviews: [] }));
        const result = await readSiteReviews({ ...base, fetchImpl });
        assert.deepStrictEqual(result, { kind: 'ok', summary: { average: null, count: 0, reviews: [] } });
        if (result.kind !== 'ok') return;
        assert.strictEqual(averageLabel(result.summary.average, result.summary.count), 'No reviews yet');
    });

    it('an outage is unavailable and a thrown fetch is failed, never ok-empty', async () => {
        const outage = recorder(() => jsonResponse({ ok: false }, 503));
        assert.deepStrictEqual(await readSiteReviews({ ...base, fetchImpl: outage.fetchImpl }), {
            kind: 'unavailable',
        });
        const throwing = (async () => {
            throw new Error('offline');
        }) as unknown as typeof fetch;
        assert.deepStrictEqual(await readSiteReviews({ ...base, fetchImpl: throwing }), {
            kind: 'failed',
            status: 0,
        });
    });

    it('the profile paints the ok summary and reserves load-error copy for non-ok results', () => {
        const component = readFileSync(new URL('../components/SiteReviews.astro', import.meta.url), 'utf8');
        assert.match(component, /result\.kind === 'ok'/, 'the ok branch must paint the server summary');
        assert.match(component, /paint\(result\.summary\)/, 'the ok branch must paint the summary wholesale');
        assert.match(component, /'Reviews could not load'/, 'load-error copy exists, for non-ok results only');
    });
});

// FSA-03 helpful votes: the count is the server's, one per maker session.
describe('helpful votes (FSA-03)', () => {
    const base = { apiBase: 'https://api.example.com', slug: 'acme.test' };

    it('reads a served helpfulCount, and passes a legacy row without one through (card defaults it to zero)', () => {
        const withCount = readReviews({ ok: true, average: 4, count: 1, reviews: [{ ...REVIEW, helpfulCount: 3 }] });
        assert.strictEqual(withCount?.reviews[0].helpfulCount, 3);
        const legacy = readReviews(ANSWER);
        assert.strictEqual(legacy?.reviews[0].helpfulCount, undefined);
    });

    it('refuses a broken helpfulCount rather than printing it', () => {
        assert.strictEqual(
            readReviews({ ok: true, average: 4, count: 1, reviews: [{ ...REVIEW, helpfulCount: -1 }] }),
            null,
        );
        assert.strictEqual(
            readReviews({ ok: true, average: 4, count: 1, reviews: [{ ...REVIEW, helpfulCount: 1.5 }] }),
            null,
        );
    });

    it('posts with the token in the header to the nested helpful path', async () => {
        const { fetchImpl, calls } = recorder(() => jsonResponse({ ok: true, helpfulCount: 2, created: true }));
        const result = await writeHelpfulVote({ ...base, reviewId: 'abc123', token: 'tok', fetchImpl });
        assert.deepStrictEqual(result, { kind: 'ok', helpfulCount: 2, created: true });
        assert.strictEqual(calls[0].url, 'https://api.example.com/api/sites/acme.test/reviews/abc123/helpful');
        assert.strictEqual(calls[0].init?.method, 'POST');
        const headers = calls[0].init?.headers as Record<string, string>;
        assert.strictEqual(headers.Authorization, 'Bearer tok');
    });

    it('a duplicate vote answers the same count with created:false, not an error', async () => {
        const { fetchImpl } = recorder(() => jsonResponse({ ok: true, helpfulCount: 1, created: false }));
        const result = await writeHelpfulVote({ ...base, reviewId: 'abc123', token: 'tok', fetchImpl });
        assert.deepStrictEqual(result, { kind: 'ok', helpfulCount: 1, created: false });
    });

    it('needs a token before it sends, and maps refusals to their own kinds', async () => {
        const { fetchImpl, calls } = recorder(() => jsonResponse({ ok: false }, 401));
        assert.deepStrictEqual(await writeHelpfulVote({ ...base, reviewId: 'abc123', token: '', fetchImpl }), {
            kind: 'unauthorized',
        });
        assert.strictEqual(calls.length, 0);
        assert.deepStrictEqual(await writeHelpfulVote({ ...base, reviewId: 'abc123', token: 'tok', fetchImpl }), {
            kind: 'unauthorized',
        });
    });

    it('the card carries a Helpful button wired by delegation, honest without a session', () => {
        const component = readFileSync(new URL('../components/SiteReviews.astro', import.meta.url), 'utf8');
        assert.match(component, /data-helpful-review/, 'card button carries the review id');
        assert.match(component, /Helpful/, 'button label exists');
        assert.match(component, /addEventListener\('click'/, 'list delegation is wired');
        assert.match(component, /writeHelpfulVote/, 'the click path calls the lib');
    });

    it('negative control: the pre-FSA-03 component had no helpful wiring', () => {
        const fixture = `<article class="review-card">card without any vote control</article>`;
        assert.doesNotMatch(fixture, /data-helpful-review/);
    });
});

// Maker replies (FSA-03 remainder): the verified maker answers on the card;
// the server gate decides who that is, the client only maps its answers.
describe('maker replies (FSA-03 remainder)', () => {
    const base = { apiBase: 'https://api.example.com', slug: 'acme.test', reviewId: 'abc123' };
    const REPLY = {
        id: 'r1',
        author: 'jay',
        handle: 'jay',
        date: '2026-12-05T12:00:00.000Z',
        body: 'Thanks for the careful read — fixed now.',
    };

    it('keeps served replies on the review, and refuses a malformed reply row', () => {
        const withReply = readReviews({ ok: true, average: 4, count: 1, reviews: [{ ...REVIEW, replies: [REPLY] }] });
        assert.deepStrictEqual(withReply?.reviews[0].replies, [REPLY]);
        assert.strictEqual(
            readReviews({
                ok: true,
                average: 4,
                count: 1,
                reviews: [{ ...REVIEW, replies: [{ ...REPLY, body: 42 }] }],
            }),
            null,
        );
        assert.strictEqual(
            readReviews({ ok: true, average: 4, count: 1, reviews: [{ ...REVIEW, replies: 'none' }] }),
            null,
        );
        // An older server without replies still reads cleanly.
        assert.deepStrictEqual(readReviews(ANSWER)?.reviews, [REVIEW]);
    });

    it('measures a reply at the server limits: 1 and 601 refused, 2 and 600 sent', () => {
        assert.ok(replyFormProblem('x'.repeat(MIN_REPLY_BODY - 1)));
        assert.strictEqual(replyFormProblem('x'.repeat(MIN_REPLY_BODY)), null);
        assert.strictEqual(replyFormProblem('x'.repeat(MAX_REPLY_BODY)), null);
        assert.ok(replyFormProblem('x'.repeat(MAX_REPLY_BODY + 1)));
    });

    it('posts with the token in the header to the nested replies path', async () => {
        const { fetchImpl, calls } = recorder(() => jsonResponse({ ok: true, created: true, status: 'pending' }));
        const result = await writeMakerReply({ ...base, token: 'tok', body: REPLY.body, fetchImpl });
        assert.deepStrictEqual(result, { kind: 'ok', created: true });
        assert.strictEqual(calls[0].url, 'https://api.example.com/api/sites/acme.test/reviews/abc123/replies');
        assert.strictEqual(calls[0].init?.method, 'POST');
        const headers = calls[0].init?.headers as Record<string, string>;
        assert.strictEqual(headers.Authorization, 'Bearer tok');
        assert.strictEqual(JSON.parse(String(calls[0].init?.body)).body, REPLY.body);
    });

    it('maps the gate refusals to their own kinds: 401 unauthorized, 403 forbidden, 404, 503', async () => {
        const cases: [number, string][] = [
            [401, 'unauthorized'],
            [403, 'forbidden'],
            [404, 'not_found'],
            [503, 'unavailable'],
        ];
        for (const [status, kind] of cases) {
            const { fetchImpl } = recorder(() => jsonResponse({ ok: false }, status));
            const result = await writeMakerReply({ ...base, token: 'tok', body: REPLY.body, fetchImpl });
            assert.strictEqual(result.kind, kind, `status ${status}`);
        }
    });

    it('needs a token and a sendable body before it sends anything', async () => {
        const { fetchImpl, calls } = recorder(() => jsonResponse({ ok: true, created: true, status: 'pending' }));
        assert.deepStrictEqual(await writeMakerReply({ ...base, token: '', body: REPLY.body, fetchImpl }), {
            kind: 'unauthorized',
        });
        const tooLong = await writeMakerReply({
            ...base,
            token: 'tok',
            body: 'x'.repeat(MAX_REPLY_BODY + 1),
            fetchImpl,
        });
        assert.strictEqual(tooLong.kind, 'invalid');
        assert.strictEqual(calls.length, 0);
    });

    it('the card carries a maker reply form wired by delegation, labelled as the maker', () => {
        const component = readFileSync(new URL('../components/SiteReviews.astro', import.meta.url), 'utf8');
        assert.match(component, /data-maker-reply/, 'the form carries the review id');
        assert.match(component, /Maker reply/, 'published replies are labelled as the maker');
        assert.match(component, /writeMakerReply/, 'the submit path calls the lib');
    });
});
