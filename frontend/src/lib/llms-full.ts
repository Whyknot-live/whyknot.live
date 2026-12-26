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

/** Store text cannot add Markdown lines, structure or links to the machine-readable document. */
function safeInlineText(value: string): string {
    return value
        .replace(/[\r\n\u2028\u2029]+/g, ' ')
        .trim()
        .replace(/\\/g, '\\\\')
        .replace(/\[/g, '\\[')
        .replace(/</g, '\\<')
        .replace(/^([#>\-`])/, '\\$1');
}

/** Machine-readable verification line, derived from the same state the badge shows. */
export function verificationLine(site: { verified: boolean; verifyState?: ClaimVerifyState }): string {
    const state = effectiveVerifyState(site);
    return state === 'verified' ? 'verified domain ownership' : state;
}

export function buildLlmsFullTxt(sites: readonly LlmsFullSite[]): string {
    const sections = sites.map((site) => {
        const facts = [
            `# ${safeInlineText(site.name)} (https://www.whyknot.live/sites/${safeInlineText(site.slug)}/)`,
            '',
            `> ${safeInlineText(site.tagline)}`,
            '',
            `- URL: ${safeInlineText(site.url)}`,
            `- Type: ${safeInlineText(site.type)} / Category: ${safeInlineText(site.category)}`,
            `- WhyKnot score: ${site.score}/100 (editorial + automated screening)`,
            `- Performance: ${site.performance}/100`,
            `- Accessibility: ${site.accessibility ?? 'awaiting scan'}`,
            `- SEO: ${site.seo ?? 'awaiting scan'}`,
            `- Best practices: ${site.bestPractices ?? 'awaiting scan'}`,
            `- Verification: ${safeInlineText(verificationLine(site))}`,
            ...(site.audience ? [`- Audience: ${safeInlineText(site.audience)}`] : []),
            ...(site.businessModel ? [`- Business model: ${safeInlineText(site.businessModel)}`] : []),
            ...(site.stack.length > 0 ? [`- Technology (detected, heuristic): ${site.stack.map(safeInlineText).join(', ')}`] : []),
            `- Added: ${formatIsoDate(site.publishedAt)}`,
            ...(site.editorNote ? ['', `Editor's note: ${safeInlineText(site.editorNote)}`] : []),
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
