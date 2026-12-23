import type { FlatSite } from './content';
import { rankByScoreTrustFirst } from './claim-merge';

/** The board's list source. Production passes `getFlatSites` (lib/content.ts). */
export type DiscoverLoader = () => Promise<FlatSite[]>;

/**
 * The most cards the board renders.
 *
 * The store can now hold more pages than a visitor-facing grid should paint, and every card is
 * server-rendered: a library of a thousand scans would be a thousand cards in one HTML file. The
 * page says it is showing the top slice and links to `/sites` for the rest.
 */
export const DISCOVER_CARD_LIMIT = 120;

/**
 * The discover board's list.
 *
 * It must come from the merged library (`getFlatSites`), the same source `/sites/<slug>` and every
 * other listing page build from. Reading the checked-in collection alone left the board saying
 * "0 sites / Nothing listed yet" while two stored sites had working profile pages: the store filled
 * the profiles and never reached the board. Taking the loader as an argument keeps this module free
 * of `astro:content`, so a test can hand it an empty collection plus store rows and prove they
 * reach the board.
 */
export async function loadDiscoverBoard(loadSites: DiscoverLoader): Promise<FlatSite[]> {
    const sites = await loadSites();
    // Default board order is score-descending, but a profile whose verification
    // has lapsed (expired/stale/failed badge) never outranks a current row.
    return rankByScoreTrustFirst(sites).slice(0, DISCOVER_CARD_LIMIT);
}
