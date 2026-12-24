/**
 * Google Analytics, only after a clear yes.
 *
 * Until the visitor allows it nothing here contacts Google. No answer counts as no, and answers
 * given to the older cookie banner are not reused: that banner asked about other things.
 * Ad signals stay denied for good. The privacy page describes this file; change both together.
 */

import { safePath } from './safe-path';
import { isPrivatePage } from './visits';

const ID = 'G-6YR39XYML4';
const OFF_SWITCH = `ga-disable-${ID}`;
const ONE_YEAR = 365 * 24 * 60 * 60;

export const GOOGLE_KEY = 'whyknot_google_analytics';

type Store = Pick<Storage, 'getItem' | 'setItem'>;
type GoogleWindow = Window &
    typeof globalThis & { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void; [key: `ga-disable-${string}`]: boolean };

export function googleAllowed(store: Pick<Store, 'getItem'> | null): boolean {
    try {
        return store?.getItem(GOOGLE_KEY) === 'yes';
    } catch {
        return false;
    }
}

/** Keeps the answer. Returns false when the browser refuses storage. */
export function answerGoogle(store: Store | null, allow: boolean): boolean {
    let saved = false;
    try {
        store?.setItem(GOOGLE_KEY, allow ? 'yes' : 'no');
        saved = store !== null;
    } catch {
        // The answer still applies to this page.
    }
    if (allow) startGoogle();
    else stopGoogle();
    return saved;
}

/** A choice made in another tab applies here too, or this tab would go on reporting after a no. */
export function followOtherTab(event: { key: string | null; newValue: string | null }): void {
    // key is null when the other tab cleared all storage.
    if (event.key !== null && event.key !== GOOGLE_KEY) return;
    if (event.newValue === 'yes') startGoogle();
    else stopGoogle();
}

/** Page load: count only a remembered yes, and clear what an earlier version may have left. */
export function resumeGoogle(store: Pick<Store, 'getItem'> | null): void {
    if (googleAllowed(store)) startGoogle();
    else clearGoogleCookies();
}

function startGoogle(): void {
    if (!/(^|\.)whyknot\.live$/.test(location.hostname)) return;
    // Any query string can carry a private code, and automatic form tracking may read the raw address.
    if (location.search) return;
    if (isPrivatePage(location.pathname, document)) return;
    const page = window as GoogleWindow;
    page[OFF_SWITCH] = false;
    if (page.gtag) {
        page.gtag('consent', 'update', { analytics_storage: 'granted' });
        return;
    }
    const queue: unknown[] = (page.dataLayer ??= []);
    page.gtag = function gtag() {
        // Google's script reads the arguments object itself, not an array.
        // eslint-disable-next-line prefer-rest-params
        queue.push(arguments);
    };
    page.gtag('consent', 'default', {
        analytics_storage: 'granted',
        ad_storage: 'denied',
        ad_user_data: 'denied',
        ad_personalization: 'denied',
    });
    page.gtag('js', new Date());
    page.gtag('config', ID, {
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
        cookie_expires: ONE_YEAR,
        cookie_flags: 'SameSite=Lax;Secure',
        // Links can carry private codes, so nothing after a question mark is sent.
        page_location: location.origin + safePath(location.pathname),
        // Only the site a visitor came from: another site's path can name a person too.
        page_referrer: siteOf(document.referrer),
    });
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${ID}`;
    document.head.append(script);
}

function stopGoogle(): void {
    const page = window as GoogleWindow;
    // Google's own off switch: a script that is already loaded sends nothing more.
    page[OFF_SWITCH] = true;
    page.gtag?.('consent', 'update', { analytics_storage: 'denied' });
    clearGoogleCookies();
}

function siteOf(url: string): string {
    try {
        return new URL(url).origin;
    } catch {
        return '';
    }
}

function clearGoogleCookies(): void {
    const domains = ['', '; domain=.whyknot.live', `; domain=.${location.hostname}`];
    for (const pair of document.cookie.split('; ')) {
        const name = pair.split('=')[0];
        if (!/^_ga(_|$)/.test(name)) continue;
        for (const domain of domains) document.cookie = `${name}=; max-age=0; path=/${domain}`;
    }
}
