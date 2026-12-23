import { getFlatSites } from '../lib/content';
import { buildLlmsFullResponse } from '../lib/llms-full';

export async function GET() {
    const sites = await getFlatSites();
    return buildLlmsFullResponse(sites);
}
