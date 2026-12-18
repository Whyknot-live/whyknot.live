import { getCollection } from 'astro:content';
import { domainClaimState } from '../../../lib/content';
import { buildSiteReportResponse } from '../../../lib/site-report';

export async function getStaticPaths() {
    const sites = await getCollection('sites');
    return sites.map((entry) => ({ params: { slug: entry.id } }));
}

export async function GET({ params }: { params: { slug: string } }) {
    const sites = await getCollection('sites');
    const entry = sites.find((item) => item.id === params.slug);
    const site = entry ? { slug: entry.id, ...entry.data, ...domainClaimState(entry.data) } : undefined;
    return buildSiteReportResponse(site);
}
