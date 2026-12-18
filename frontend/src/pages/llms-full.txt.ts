import { getIndexableSites } from '../lib/content';
import { buildLlmsFullResponse } from '../lib/llms-full';

export async function GET() {
    const sites = await getIndexableSites();
    return buildLlmsFullResponse(sites);
}
