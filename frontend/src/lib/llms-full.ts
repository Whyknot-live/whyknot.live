import { effectiveVerifyState, type ClaimVerifyState } from './claim-merge';

export interface LlmsFullSite {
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
    editorNote?: string;
}

function formatIsoDate(value: Date | string): string {
    const date = value instanceof Date ? value : new Date(value);
    return date.toISOString().slice(0, 10);
}

/** Machine-readable verification line, derived from the same state the badge shows. */
export function verificationLine(site: { verified: boolean; verifyState?: ClaimVerifyState }): string {
    const state = effectiveVerifyState(site);
    return state === 'verified' ? 'verified domain ownership' : state;
}

export function buildLlmsFullTxt(sites: readonly LlmsFullSite[]): string {
    const sections = sites.map((site) => {
        const facts = [
            `# ${site.name} (https://www.whyknot.live/sites/${site.slug}/)`,
            '',
            `> ${site.tagline}`,
            '',
            `- URL: ${site.url}`,
            `- Type: ${site.type} / Category: ${site.category}`,
            `- WhyKnot score: ${site.score}/100 (editorial + automated screening)`,
            `- Performance: ${site.performance}/100`,
            `- Accessibility: ${site.accessibility ?? 'awaiting scan'}`,
            `- SEO: ${site.seo ?? 'awaiting scan'}`,
            `- Best practices: ${site.bestPractices ?? 'awaiting scan'}`,
            `- Verification: ${verificationLine(site)}`,
            ...(site.audience ? [`- Audience: ${site.audience}`] : []),
            ...(site.businessModel ? [`- Business model: ${site.businessModel}`] : []),
            ...(site.stack.length > 0 ? [`- Technology (detected, heuristic): ${site.stack.join(', ')}`] : []),
            `- Added: ${formatIsoDate(site.publishedAt)}`,
            ...(site.editorNote ? ['', `Editor's note: ${site.editorNote}`] : []),
        ];
        return facts.join('\n');
    });

    return ['# WhyKnot: full library', '', ...sections.flatMap((section) => [section, '', '---', ''])].join('\n');
}

export function buildLlmsFullResponse(sites: readonly LlmsFullSite[]): Response {
    return new Response(buildLlmsFullTxt(sites), {
        status: 200,
        headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400',
        },
    });
}
