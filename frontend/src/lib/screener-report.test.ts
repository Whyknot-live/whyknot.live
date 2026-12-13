import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    buildJsonReport,
    buildMarkdownReport,
    buildReportFilename,
    buildRescanUrl,
    buildSubmitLaunchUrl,
    formatProvenanceLine,
    formatRelativeAge,
    formatScanDateUtc,
    sanitizePrefillUrl,
    type ScreenerAudit,
} from './screener-report';

const sampleAudit: ScreenerAudit = {
    scanId: 'scan_abcdefghjkmn',
    url: 'https://astro.build',
    domain: 'astro.build',
    timestamp: '2026-12-11T11:04:00.000Z',
    durationMs: 618,
    scores: {
        overall: 94,
        performance: 96,
        accessibility: 98,
        bestPractices: 92,
        seo: 90,
    },
    metrics: {
        ttfbMs: 142,
        contentLengthBytes: 39321,
        domNodesEstimated: 420,
        scriptsCount: 4,
        stylesheetsCount: 2,
        imagesCount: 12,
        imagesMissingAltCount: 0,
        linksCount: 46,
    },
    security: {
        isHttps: true,
        score: 95,
        headers: [
            {
                name: 'Strict-Transport-Security (HSTS)',
                present: true,
                value: 'max-age=31536000',
                status: 'pass',
                description: 'Forces HTTPS.',
            },
        ],
    },
    techStack: [{ name: 'Astro', category: 'framework', confidence: 99 }],
    findings: [
        {
            id: 'perf-fast-ttfb',
            category: 'performance',
            severity: 'pass',
            title: 'Blazing Fast Response Time (142ms)',
            description: 'Fast server response.',
        },
    ],
};

describe('screener-report helpers', () => {
    it('formats UTC scan date, relative age, and provenance line', () => {
        const now = new Date('2026-12-11T11:06:00.000Z');
        assert.equal(formatScanDateUtc(sampleAudit.timestamp), 'Dec 11, 2026 at 11:04 UTC');
        assert.equal(formatRelativeAge(sampleAudit.timestamp, now), '2m ago');
        assert.equal(
            formatProvenanceLine(sampleAudit.timestamp, now, true),
            'Scanned Dec 11, 2026 at 11:04 UTC · 2m ago · Permanent link'
        );
        assert.equal(
            formatProvenanceLine(sampleAudit.timestamp, now, false),
            'Scanned Dec 11, 2026 at 11:04 UTC · 2m ago · Not saved to link'
        );
        assert.equal(formatProvenanceLine('not-a-date', now, true), 'Permanent link');
    });

    it('builds prefilled submit and re-scan URLs', () => {
        assert.equal(buildSubmitLaunchUrl('https://example.com'), '/submit?url=https%3A%2F%2Fexample.com');
        assert.equal(buildRescanUrl('https://example.com'), '/screener/scan?url=https%3A%2F%2Fexample.com');
    });

    it('sanitizes submit prefill URLs and rejects unsafe schemes', () => {
        assert.equal(sanitizePrefillUrl('https://example.com'), 'https://example.com');
        assert.equal(sanitizePrefillUrl('example.com'), 'https://example.com');
        assert.equal(sanitizePrefillUrl('javascript:alert(1)'), null);
        assert.equal(sanitizePrefillUrl('data:text/html,hi'), null);
        assert.equal(sanitizePrefillUrl(''), null);
    });

    it('builds Markdown and JSON exports with safe filenames', () => {
        const md = buildMarkdownReport(sampleAudit);
        assert.ok(md.includes('# WhyKnot Screener Audit: astro.build'));
        assert.ok(md.includes('Overall Score:** 94/100'));
        assert.ok(md.includes('Strict-Transport-Security (HSTS)'));
        assert.ok(md.includes('Astro (framework)'));

        const json = buildJsonReport(sampleAudit);
        assert.equal(JSON.parse(json).scanId, 'scan_abcdefghjkmn');

        assert.equal(buildReportFilename('astro.build', 'md'), 'astro.build-screener-report.md');
        assert.equal(buildReportFilename('astro.build', 'json'), 'astro.build-screener-report.json');
    });
});
