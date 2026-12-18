import { getFlatSites } from '../lib/content';
import { buildRssResponse } from '../lib/rss-feed';

export async function GET({ site }: { site?: URL }) {
    const sites = await getFlatSites();
    return buildRssResponse(sites, site?.origin);
}
