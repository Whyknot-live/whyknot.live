import { effectiveVerifyState, type ClaimVerifyState } from './claim-merge';

export interface SiteReportInput {
    slug: string;
    name: string;
    tagline: string;
    url: string;
    type: string;
    category: string;
    score: number;
    performance: number;
    accessibility?: number | null;
    seo?: number | null;
    bestPractices?: number | null;
    verified: boolean;
    verifyState?: ClaimVerifyState;
    audience?: string;
    businessModel?: string;
    stack: readonly string[];
    publishedAt: Date | string;
}

function line(label: string, value: string | number): string {
    return `- **${label}:** ${value}`;
}

export function reportVerificationLine(site: { verified: boolean; verifyState?: ClaimVerifyState }): string {
    const state = effectiveVerifyState(site);
    return state === 'verified' ? 'verified (domain ownership)' : state;
}

export function buildSiteReportMarkdown(site: SiteReportInput): string {
    const published =
        site.publishedAt instanceof Date ? site.publishedAt.toISOString().slice(0, 10) : String(site.publishedAt);
    return [
        `# ${site.name}`,
        '',
        `> ${site.tagline}`,
        '',
        line('URL', site.url),
        line('Type', site.type),
        line('Category', site.category),
        line('WhyKnot score', `${site.score}/100`),
        line('Performance', `${site.performance}/100`),
        line('Accessibility', site.accessibility ?? 'awaiting scan'),
        line('SEO', site.seo ?? 'awaiting scan'),
        line('Best practices', site.bestPractices ?? 'awaiting scan'),
        line('Verification', reportVerificationLine(site)),
        ...(site.audience ? [line('Audience', site.audience)] : []),
        ...(site.businessModel ? [line('Business model', site.businessModel)] : []),
        ...(site.stack.length > 0 ? [line('Technology (detected, heuristic)', site.stack.join(', '))] : []),
        line('Added', published),
        line('Profile', `https://www.whyknot.live/sites/${site.slug}`),
        '',
        '_Automated fields are heuristic detections with stated confidence. See the profile for provenance._',
        '',
    ].join('\n');
}

export function buildSiteReportResponse(site: SiteReportInput | undefined): Response {
    if (!site) {
        return new Response('Not found', { status: 404 });
    }
    return new Response(buildSiteReportMarkdown(site), {
        status: 200,
        headers: {
            'Content-Type': 'text/markdown; charset=utf-8',
            'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400',
        },
    });
}
