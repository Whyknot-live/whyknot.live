import { getCollection } from 'astro:content';
import { getIndexableSites, getFlatCollections, getFlatTopics } from '../lib/content';
import { buildLlmsTxtResponse } from '../lib/llms-txt';

export async function GET() {
    const [sites, collections, topics, entries] = await Promise.all([
        getIndexableSites(),
        getFlatCollections(),
        getFlatTopics(),
        // The report route is built from the checked-in collection only, so a scanned row has no
        // report.md and must not be offered one.
        getCollection('sites'),
    ]);
    const withReport = new Set(entries.map((entry) => entry.id));
    return buildLlmsTxtResponse({ sites, collections, topics, reportSlugs: withReport });
}
