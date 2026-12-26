/**
 * Anonymous visitor numbers, clicks, page speed and crash reports, sent to PostHog (US servers).
 *
 * A small sender instead of posthog-js: the library is 60 to 120 KB compressed, and this
 * posts only the fields listed here, so the privacy page can name every one of them.
 *
 * What it costs on the free plan (1,000,000 events a month for all of Jay's sites together):
 * one event for the page and at most three more (two clicks, leaving, speed). When a month gets busy,
 * PUBLIC_POSTHOG_EXTRAS_ONE_IN makes only one page load in 5, or in 30, send those three.
 * Heatmap points cost nothing, and errors have their own allowance.
 *
 * No cookie, no browser storage, no recording. PostHog's cookieless mode turns the IP address,
 * browser name and site into a code that changes daily, then deletes the first two:
 * https://posthog.com/docs/privacy/cookieless-tracking
 *
 * If you add a field, change /privacy-policy in the same commit.
 */

import { safePath } from './safe-path';

const ENDPOINT = 'https://us.i.posthog.com/i/v0/e/';
const MAX_ERRORS_PER_PAGE = 5;

/** Tells Jay's products apart inside the one free project. Every event must carry it. */
const SITE = 'whyknot';

/** The cap for one page load, on top of its page view. */
const MAX_EXTRAS_PER_PAGE = 3;
const MAX_CLICKS_PER_PAGE = 2;
const MAX_HEATMAP_POINTS = 50;

/**
 * PostHog's free plan draws heatmaps for 3 exact addresses, shared by all of Jay's sites. This list
 * must match Settings > Heatmaps > Heatmap capture URLs. Do not send others: that is the plan's limit.
 */
const HEATMAP_PAGES = ['/', '/pricing', '/launches'];

/** Pages where people type or see their own things: only the visit and errors count. */
const PRIVATE_PAGE = /^\/(account|edit|payment|submit|newsletter|verify|maker|contact|feedback|screener|sponsor|launch-status|cancel-or-refund|sites|404)(\/|$)/;

/** The few page markers the client needs to name a page without its real address. */
export interface PageMarkers {
    querySelector?: (selector: string) => unknown;
    getElementById?: (id: string) => unknown;
    title?: string;
}

export const VISITS_OFF_KEY = 'whyknot_visits_off';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Props = Record<string, unknown>;

interface Signals {
    timeZone?: string;
    doNotTrack?: string | null;
    globalPrivacyControl?: boolean;
}

// EU, EEA and UK zones that do not start with "Europe/".
const EUROPE_ELSEWHERE =
    /^(Atlantic\/(Canary|Madeira|Azores|Reykjavik|Faroe)|Asia\/(Nicosia|Famagusta)|Africa\/Ceuta|Arctic\/Longyearbyen|America\/(Guadeloupe|Martinique|Cayenne|Marigot)|Indian\/(Reunion|Mayotte))$/;

export function visitsAreOff(store: Pick<Store, 'getItem'> | null): boolean {
    try {
        return store?.getItem(VISITS_OFF_KEY) === 'true';
    } catch {
        return false;
    }
}

/** Returns false when the browser refuses storage, so the page can say the choice was not kept. */
export function setVisitsOff(store: Store | null, off: boolean): boolean {
    try {
        if (!store) return false;
        if (off) store.setItem(VISITS_OFF_KEY, 'true');
        else store.removeItem(VISITS_OFF_KEY);
        return true;
    } catch {
        return false;
    }
}

/** Europe is left out: some of its regulators want consent even for cookieless counting. */
export function mayCount(signals: Signals, store: Pick<Store, 'getItem'> | null): boolean {
    if (signals.globalPrivacyControl || signals.doNotTrack === '1') return false;
    const zone = signals.timeZone;
    if (!zone || zone.startsWith('Europe/') || EUROPE_ELSEWHERE.test(zone)) return false;
    return !visitsAreOff(store);
}

/** Error text can quote what somebody typed: drop emails, link queries, long codes and long numbers. */
export function cleanText(text: string): string {
    return text
        .slice(0, 2000)
        .replace(/\/screener\/report\/[^\s"'?#):]+\/?/g, '/screener/report/')
        .replace(/[^\s@"'<>()]+@[^\s@"'<>()]+/g, '[email]')
        .replace(/(https?:\/\/[^\s?#"')]+)[?#][^\s"')]*/g, '$1')
        .replace(/\b(?=\w*\d)[\w-]{20,}\b/g, '[code]')
        .replace(/\+?\d[\d\s-]{6,}\d/g, '[number]')
        .slice(0, 300);
}

/** A URL without its query, hash or a screener report's code. */
export function cleanReferrer(url: string): string {
    try {
        const parsed = new URL(url);
        return parsed.origin + safePath(parsed.pathname);
    } catch {
        return '';
    }
}

/** The 404 page's card marks an unknown address that kept its real URL. */
export function isNotFoundPage(doc?: PageMarkers | null): boolean {
    if (!doc) return false;
    try {
        return Boolean(doc.querySelector?.('.not-found')) || doc.title === 'Page Not Found | WhyKnot';
    } catch {
        return false;
    }
}

/** An unbuilt launch URL is rewritten to the status shell, whose root element is #listing-root. */
export function isPendingLaunch(pathname: string, doc?: PageMarkers | null): boolean {
    if (!doc || !/^\/launches\/[^/]+\/?$/.test(pathname)) return false;
    try {
        return Boolean(doc.getElementById?.('listing-root'));
    } catch {
        return false;
    }
}

/** The page address we count: unknown pages become /404 and pending launches /launch-status/. */
export function countedPath(pathname: string, doc?: PageMarkers | null): string {
    if (isNotFoundPage(doc)) return '/404';
    if (isPendingLaunch(pathname, doc)) return '/launch-status/';
    return safePath(pathname);
}

function deviceType(userAgent: string): string {
    if (/iPad|Tablet|Android(?!.*Mobile)/i.test(userAgent)) return 'Tablet';
    return /Mobi/i.test(userAgent) ? 'Mobile' : 'Desktop';
}

export function pageProps(url: string, referrer: string, userAgent: string, doc?: PageMarkers | null): Props {
    const page = new URL(url);
    const path = countedPath(page.pathname, doc);
    let from = '$direct';
    try {
        if (referrer) from = new URL(cleanReferrer(referrer)).hostname;
    } catch {
        // An unreadable referrer counts as a direct visit.
    }
    return {
        site: SITE,
        $cookieless_mode: true,
        $process_person_profile: false,
        // PostHog needs this for the daily code and deletes it before storing the event.
        $raw_user_agent: userAgent.slice(0, 1000),
        $host: page.host,
        $pathname: path,
        $current_url: page.origin + path,
        $referring_domain: from,
        $device_type: deviceType(userAgent),
    };
}

function trimSlash(path: string): string {
    return path.length > 1 ? path.replace(/\/+$/, '') : path;
}

/** The address a heatmap is filed under, or null when this page has none. */
export function heatmapUrl(url: string): string | null {
    const page = new URL(url);
    const path = trimSlash(page.pathname);
    return HEATMAP_PAGES.includes(path) ? page.origin + path : null;
}

export function isPrivatePage(path: string, doc?: PageMarkers | null): boolean {
    return PRIVATE_PAGE.test(countedPath(path, doc));
}

/** What was clicked, never its words: the kind of thing, where on the page, and where a link leads. */
export function clickProps(target: Element, origin: string): Props | null {
    const hit = target.closest('a[href], button, summary, [role="button"]');
    if (!hit) return null;
    const props: Props = {
        click_on: hit.tagName.toLowerCase(),
        click_area: hit.closest('header, nav, main, footer, aside, dialog')?.tagName.toLowerCase() ?? 'page',
    };
    const href = hit.getAttribute('href');
    if (href) {
        try {
            const to = new URL(href, origin);
            if (to.origin === origin) props.click_to = cleanText(to.pathname);
            else props.click_to = /^https?:$/.test(to.protocol) ? to.hostname : to.protocol;
        } catch {
            // A broken link still counts as a click.
        }
    }
    return props;
}

export function errorProps(error: unknown): Props {
    const isError = error instanceof Error;
    const stack = (isError && error.stack) || '';
    const frames = stack
        .split('\n')
        .map((line) => /^\s*(?:at )?(.*?)[ @(]*(https?:\/\/[^\s?#)]+?)(?:[?#][^\s:)]*)?:(\d+):(\d+)\)?$/.exec(line))
        .filter((match) => match !== null)
        .slice(0, 20)
        .map(([, name, file, line, column]) => ({
            platform: 'custom',
            lang: 'javascript',
            function: name || '?',
            filename: safePath(file),
            lineno: Number(line),
            colno: Number(column),
            in_app: true,
        }))
        // PostHog reads the newest call last.
        .reverse();
    return {
        $exception_list: [
            {
                type: isError ? error.name : 'Error',
                mechanism: { handled: false, synthetic: !isError },
                ...(frames.length > 0 && { stacktrace: { type: 'raw', frames } }),
            },
        ],
    };
}

/** One page load in how many sends the extras. Not set means every one; a value we can't read means few. */
export function extrasOneIn(setting: string | undefined): number {
    if (!setting) return 1;
    return /^[1-9]\d{0,3}$/.test(setting) ? Number(setting) : 30;
}

export function startVisits(key: string | undefined, extrasSetting?: string): void {
    if (!key || !/(^|\.)whyknot\.live$/.test(location.hostname)) return;
    let store: Storage | null = null;
    try {
        store = localStorage;
    } catch {
        // Storage is blocked; the other signals still decide.
    }
    const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
    const allowed = () =>
        mayCount(
            {
                timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                doNotTrack: nav.doNotTrack,
                globalPrivacyControl: nav.globalPrivacyControl,
            },
            store,
        );
    const send = (event: string, extra: Props = {}) => {
        if (!allowed()) return;
        void fetch(ENDPOINT, {
            method: 'POST',
            keepalive: true,
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                api_key: key,
                event,
                distinct_id: '$posthog_cookieless',
                timestamp: new Date().toISOString(),
                properties: { ...pageProps(location.href, document.referrer, nav.userAgent, document), ...extra },
            }),
        }).catch(() => {
            // Counting a visit must never disturb it.
        });
    };

    const path = countedPath(location.pathname, document);
    const oneIn = extrasOneIn(extrasSetting);
    const detailed = !isPrivatePage(path) && Math.random() * oneIn < 1;
    const openedAt = Date.now();
    const screen = () => ({ $viewport_height: innerHeight, $viewport_width: innerWidth });
    const speed = detailed ? watchSpeed() : null;
    const mapUrl = heatmapUrl(location.href);
    let points: Props[] = [];
    let clicks = 0;
    let extras = 0;
    const sendExtra = (event: string, props: Props) => {
        if (extras++ < MAX_EXTRAS_PER_PAGE) send(event, { ...props, extras_one_in: oneIn });
    };
    let deepest = 0;

    const measureScroll = () => {
        deepest = Math.max(deepest, scrollY);
    };
    if (detailed || mapUrl) addEventListener('scroll', measureScroll, { passive: true });
    if (detailed || mapUrl) {
        addEventListener(
            'click',
            (event) => {
                // While counting is off, nothing is even noted down.
                if (!allowed() || !(event.target instanceof Element)) return;
                if (mapUrl && points.length < MAX_HEATMAP_POINTS) {
                    points.push({
                        x: Math.round(event.clientX + scrollX),
                        y: Math.round(event.clientY + scrollY),
                        target_fixed: false,
                        type: 'click',
                    });
                }
                const props = detailed && clicks < MAX_CLICKS_PER_PAGE ? clickProps(event.target, location.origin) : null;
                if (!props) return;
                clicks++;
                sendExtra('click', props);
            },
            { capture: true },
        );
    }

    let left = false;
    addEventListener('pagehide', () => {
        if (mapUrl && points.length > 0) {
            send('$$heatmap', { ...screen(), $heatmap_data: { [mapUrl]: points } });
            points = [];
        }
        // A page kept for the back button can hide twice.
        if (left || !detailed) return;
        left = true;
        const room = document.documentElement.scrollHeight - innerHeight;
        sendExtra('$pageleave', {
            ...screen(),
            // Exactly as the page view named it, so PostHog can pair the two.
            $prev_pageview_pathname: safePath(path),
            $prev_pageview_duration: Math.round((Date.now() - openedAt) / 1000),
            $prev_pageview_max_scroll: Math.round(deepest),
            $prev_pageview_max_scroll_percentage: room <= 1 ? 1 : Math.min(1, deepest / room),
        });
        const values = speed?.() ?? {};
        if (Object.keys(values).length > 0) sendExtra('$web_vitals', values);
    });

    let sent = 0;
    const seen = new Set<string>();
    const report = (error: unknown) => {
        // Browser extensions and cross-site scripts are not our crashes.
        if (error == null || (error instanceof Error && /-extension:\/\//.test(error.stack ?? ''))) return;
        // The same crash again on the same page tells us nothing new.
        const name = String(error);
        if (seen.has(name) || sent >= MAX_ERRORS_PER_PAGE) return;
        seen.add(name);
        sent++;
        send('$exception', errorProps(error));
    };
    addEventListener('error', (event) => report(event.error));
    addEventListener('unhandledrejection', (event) => report(event.reason));
    send('$pageview');
}

/**
 * Google's four page-speed measures, read from the browser itself. Returns a function that gives
 * the final values. `INP` is the slowest reaction seen, which matches the official number for
 * visits with fewer than 50 taps or key presses.
 */
function watchSpeed(): () => Props {
    const values: Record<string, number> = {};
    let shift = 0;
    let shiftStart = 0;
    let lastShift = 0;
    const watch = (type: string, use: (entry: PerformanceEntry) => void, extra: object = {}) => {
        try {
            if (!PerformanceObserver.supportedEntryTypes.includes(type)) return;
            new PerformanceObserver((list) => list.getEntries().forEach(use)).observe({ type, buffered: true, ...extra });
        } catch {
            // An older browser simply reports fewer measures.
        }
    };
    watch('paint', (entry) => {
        if (entry.name === 'first-contentful-paint') values.FCP = entry.startTime;
    });
    watch('largest-contentful-paint', (entry) => {
        values.LCP = entry.startTime;
    });
    watch('layout-shift', (entry) => {
        const move = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
        if (move.hadRecentInput) return;
        // Shifts count together while under 1 second apart, for at most 5 seconds.
        if (entry.startTime - lastShift > 1000 || entry.startTime - shiftStart > 5000) {
            shift = 0;
            shiftStart = entry.startTime;
        }
        lastShift = entry.startTime;
        shift += move.value;
        values.CLS = Math.max(values.CLS ?? 0, shift);
    });
    watch(
        'event',
        (entry) => {
            if ((entry as PerformanceEntry & { interactionId?: number }).interactionId) {
                values.INP = Math.max(values.INP ?? 0, entry.duration);
            }
        },
        { durationThreshold: 40 },
    );
    return () => {
        // A page that painted and never moved scored a perfect 0.
        if (values.FCP !== undefined) values.CLS ??= 0;
        return Object.fromEntries(
            Object.entries(values).map(([name, value]) => [`$web_vitals_${name}_value`, Math.round(value * 1000) / 1000]),
        );
    };
}
