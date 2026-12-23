/**
 * The page-view beacon: one aggregate count per page per day, in our own database.
 *
 * This is "our own page counters" from Jay's brief, and it is deliberately the least that can
 * work. It sends one path to our API and nothing else: no cookie, no visitor id, no referrer,
 * no user agent, no screen size. The server stores `{ path, day, count }` and cannot tell two
 * visitors apart, which is why the cookie notice's promise stays true.
 *
 * Nothing here is third-party, so nothing here waits for a consent banner: there is no browser
 * storage to consent to. The only gate is visibility - a page that was never shown (a background
 * tab, a prerender) is not a view.
 */
import { getApiBaseUrl } from './api-base';
import { safePath } from './safe-path';

export const PAGE_VIEW_PATH = '/api/views';

type FetchLike = (input: string, init: RequestInit) => Promise<unknown>;

/**
 * Record one view of the current page.
 *
 * `lastPath` makes a second call for the same path a no-op, so a page that fires `astro:page-load`
 * twice still counts once; navigating to a different page and back counts again, because that is
 * a second view. Every failure is swallowed: a counter that breaks a page is worse than no counter.
 */
export function createPageCounter(fetchImpl?: FetchLike) {
    let lastPath: string | null = null;

    function send(path: string) {
        const fetchFn = fetchImpl ?? ((input: string, init: RequestInit) => fetch(input, init));
        try {
            void fetchFn(`${getApiBaseUrl()}${PAGE_VIEW_PATH}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ path }),
                // No cookie is sent, even when the API shares this origin: the count is about the
                // page, not the person, and the request must be able to say so.
                credentials: 'omit',
                keepalive: true,
            }).catch(() => undefined);
        } catch {
            // A failed count never breaks a page.
        }
    }

    function recordNow(): boolean {
        if (typeof window === 'undefined' || typeof document === 'undefined') return false;
        const path = window.location.pathname;
        if (!path || path === lastPath) return false;
        // A page that is not visible is not a view.
        if (document.visibilityState !== 'visible') return false;
        lastPath = path;
        send(safePath(path));
        return true;
    }

    return {
        /** Count this page now if it is visible; otherwise as soon as it becomes visible. */
        init(): void {
            if (typeof window === 'undefined' || typeof document === 'undefined') return;
            if (recordNow()) return;
            if (document.visibilityState !== 'visible') {
                document.addEventListener(
                    'visibilitychange',
                    () => {
                        recordNow();
                    },
                    { once: true }
                );
            }
        },
    };
}

/** The one counter the layout uses. */
export const pageCounter = createPageCounter();
