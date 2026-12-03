import type { FlatSite } from './content';

/** The board's list source. Production passes `getFlatSites` (lib/content.ts). */
export type DiscoverLoader = () => Promise<FlatSite[]>;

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
    return [...sites].sort((a, b) => b.score - a.score);
}
