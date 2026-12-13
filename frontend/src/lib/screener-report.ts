/**
 * Pure formatting, export, and URL helpers for Screener reports and launch prefill.
 */

export interface ScreenerAudit {
    scanId: string;
    url: string;
    domain: string;
    timestamp: string;
    durationMs: number;
    scores: {
        overall: number;
        performance: number;
        accessibility: number;
        bestPractices: number;
        seo: number;
    };
    metrics: {
        ttfbMs: number;
        contentLengthBytes: number;
        domNodesEstimated: number;
        scriptsCount: number;
        stylesheetsCount: number;
        imagesCount: number;
        imagesMissingAltCount: number;
        linksCount: number;
    };
    security: {
        isHttps: boolean;
        score: number;
        headers: Array<{
            name: string;
            present: boolean;
            value: string | null;
            status: 'pass' | 'warning' | 'fail';
            description: string;
        }>;
    };
    techStack: Array<{ name: string; category: string; confidence: number }>;
    findings: Array<{
        id: string;
        category: string;
        severity: 'high' | 'medium' | 'low' | 'pass';
        title: string;
        description: string;
        recommendation?: string;
    }>;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatBytes(n: number): string {
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

/** Format an ISO timestamp as `Dec 11, 2026 at 11:04 UTC`. */
export function formatScanDateUtc(iso: string): string | null {
    const date = new Date(iso);
    if (Number.isNaN(date.valueOf())) return null;
    const month = MONTHS[date.getUTCMonth()];
    const day = date.getUTCDate();
    const year = date.getUTCFullYear();
    const hours = String(date.getUTCHours()).padStart(2, '0');
    const minutes = String(date.getUTCMinutes()).padStart(2, '0');
    return `${month} ${day}, ${year} at ${hours}:${minutes} UTC`;
}

/** Format relative age between an ISO timestamp and `now` (e.g. `just now`, `2m ago`, `3h ago`, `5d ago`). */
export function formatRelativeAge(iso: string, now: Date = new Date()): string | null {
    const date = new Date(iso);
    if (Number.isNaN(date.valueOf())) return null;
    const diffSec = Math.max(0, Math.floor((now.getTime() - date.getTime()) / 1000));
    if (diffSec < 60) return 'just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    return `${diffDays}d ago`;
}

/** Format the provenance line shown in the Screener report header. */
export function formatProvenanceLine(iso: string, now: Date = new Date(), persisted = true): string {
    const dateText = formatScanDateUtc(iso);
    const ageText = formatRelativeAge(iso, now);
    const retention = persisted ? 'Permanent link' : 'Not saved to link';
    if (!dateText || !ageText) return retention;
    return `Scanned ${dateText} · ${ageText} · ${retention}`;
}

export function buildSubmitLaunchUrl(url: string): string {
    const trimmed = url.trim();
    if (!trimmed) return '/submit';
    return `/submit?url=${encodeURIComponent(trimmed)}`;
}

export function buildRescanUrl(url: string): string {
    const trimmed = url.trim();
    if (!trimmed) return '/screener';
    return `/screener/scan?url=${encodeURIComponent(trimmed)}`;
}

/**
 * Sanitize a `?url=` query parameter for prefilling `#submit-url`.
 * Accepts valid http/https URLs (or bare hostnames normalized with https://) and rejects unsafe schemes.
 */
export function sanitizePrefillUrl(raw: string | null | undefined): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 2048) return null;
    const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
        const parsed = new URL(withScheme);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        if (!parsed.hostname) return null;
        return withScheme;
    } catch {
        return null;
    }
}

export function buildReportFilename(domain: string, ext: 'md' | 'json'): string {
    const safeDomain = domain.trim().toLowerCase().replace(/[^a-z0-9.-]+/g, '-').replace(/^-+|-+$/g, '') || 'site';
    return `${safeDomain}-screener-report.${ext}`;
}

export function buildMarkdownReport(audit: ScreenerAudit): string {
    const scannedAt = formatScanDateUtc(audit.timestamp) ?? audit.timestamp;
    const lines: string[] = [
        `# WhyKnot Screener Audit: ${audit.domain}`,
        '',
        `- **URL:** ${audit.url}`,
        `- **Scan ID:** \`${audit.scanId}\``,
        `- **Scanned:** ${scannedAt}`,
        `- **Overall Score:** ${audit.scores.overall}/100`,
        '',
        '## Scores',
        '',
        `- Performance: ${audit.scores.performance}/100`,
        `- Accessibility: ${audit.scores.accessibility}/100`,
        `- Best Practices: ${audit.scores.bestPractices}/100`,
        `- SEO: ${audit.scores.seo}/100`,
        '',
        '## Measurements',
        '',
        `- Response time: ${audit.metrics.ttfbMs} ms`,
        `- Page weight: ${formatBytes(audit.metrics.contentLengthBytes)}`,
        `- Scripts: ${audit.metrics.scriptsCount}`,
        `- Stylesheets: ${audit.metrics.stylesheetsCount}`,
        `- Images: ${audit.metrics.imagesCount} (${audit.metrics.imagesMissingAltCount} missing alt)`,
        `- Links: ${audit.metrics.linksCount}`,
        `- Scan time: ${audit.durationMs} ms`,
        '',
        '## Security Headers',
        '',
    ];

    for (const h of audit.security.headers) {
        const val = h.value ? ` — \`${h.value}\`` : '';
        lines.push(`- **${h.name}**: ${h.status.toUpperCase()}${val}`);
    }

    lines.push('', '## Detected Stack', '');
    if (audit.techStack.length === 0) {
        lines.push('- No common technologies detected.');
    } else {
        for (const t of audit.techStack) {
            lines.push(`- ${t.name} (${t.category})`);
        }
    }

    lines.push('', '## Findings', '');
    if (audit.findings.length === 0) {
        lines.push('- No issues found.');
    } else {
        for (const f of audit.findings) {
            lines.push(`- **[${f.severity.toUpperCase()}] ${f.title}**: ${f.description}`);
            if (f.recommendation) {
                lines.push(`  - Recommendation: ${f.recommendation}`);
            }
        }
    }

    return `${lines.join('\n')}\n`;
}

export function buildJsonReport(audit: ScreenerAudit): string {
    return `${JSON.stringify(audit, null, 2)}\n`;
}
