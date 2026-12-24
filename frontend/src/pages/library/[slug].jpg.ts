/* /library/<slug>.jpg: our picture of a hand-picked site, copied from the store at build time.
   It is not checked in, because the design in it belongs to the site's owner: taking an entry out
   of the store takes the picture off WhyKnot with the next build. */
import type { APIRoute } from 'astro';
import { fetchSitePicture } from '../../lib/site-merge';
import { getFlatSites } from '../../lib/content';

export async function getStaticPaths() {
    const sites = await getFlatSites();
    return sites.filter((site) => site.pictureTakenAt).map((site) => ({ params: { slug: site.slug } }));
}

export const GET: APIRoute = async ({ params }) =>
    new Response(await fetchSitePicture(import.meta.env.PUBLIC_API_BASE_URL ?? '', params.slug ?? ''), {
        headers: { 'content-type': 'image/jpeg' },
    });
