import { getIndexableSites } from '../lib/content';
import { buildRssResponse } from '../lib/rss-feed';

export async function GET({ site }: { site?: URL }) {
    const sites = await getIndexableSites();
    return buildRssResponse(sites, site?.origin);
}
