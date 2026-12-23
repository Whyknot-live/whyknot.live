/**
 * The one rule behind a verified badge: an approved domain claim exists and
 * its domain is the host the site actually lives on. Missing claims, claims
 * for another host, and unparseable URLs all fail closed to unverified.
 *
 * Claim methods mirror the backend checks (dns, file, meta) in
 * backend/src/utils/verify-checks.ts. Nothing here trusts a stored boolean.
 */
export interface DomainClaim {
    domain: string;
    method: 'dns' | 'file' | 'meta';
    approvedAt: Date;
}

export interface ClaimableSite {
    url: string;
    domainClaim?: DomainClaim;
}

function bareHost(url: string): string {
    try {
        return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
        return '';
    }
}

/** The host a published URL lives on, under the same rule the badge uses. Empty when unparseable. */
export function siteHost(url: string): string {
    return bareHost(url);
}

function bareDomain(domain: string): string {
    return domain
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/\/.*$/, '')
        .replace(/^www\./, '')
        .replace(/\.+$/, '');
}

export function domainClaimState(site: ClaimableSite): { verified: boolean; verifiedAt?: Date } {
    const claim = site.domainClaim;
    if (!claim) return { verified: false };
    const host = bareHost(site.url);
    const claimed = bareDomain(claim.domain);
    if (!host || !claimed || host !== claimed) return { verified: false };
    return { verified: true, verifiedAt: claim.approvedAt };
}
