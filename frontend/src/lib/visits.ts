/**
 * Anonymous visitor numbers and crash reports, sent to PostHog (US servers).
 *
 * A small sender instead of posthog-js: the library is 60 to 120 KB compressed, and this
 * posts only the fields listed here, so the privacy page can name every one of them.
 *
 * No cookie, no browser storage, no recording. PostHog's cookieless mode turns the IP address,
 * browser name and site into a code that changes daily, then deletes the first two:
 * https://posthog.com/docs/privacy/cookieless-tracking
 *
 * If you add a field, change /privacy-policy in the same commit.
 */

const ENDPOINT = 'https://us.i.posthog.com/i/v0/e/';
const MAX_ERRORS_PER_PAGE = 5;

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
        .replace(/[^\s@"'<>()]+@[^\s@"'<>()]+/g, '[email]')
        .replace(/(https?:\/\/[^\s?#"')]+)[?#][^\s"')]*/g, '$1')
        .replace(/\b(?=\w*\d)[\w-]{20,}\b/g, '[code]')
        .replace(/\+?\d[\d\s-]{6,}\d/g, '[number]')
        .slice(0, 300);
}

function deviceType(userAgent: string): string {
    if (/iPad|Tablet|Android(?!.*Mobile)/i.test(userAgent)) return 'Tablet';
    return /Mobi/i.test(userAgent) ? 'Mobile' : 'Desktop';
}

export function pageProps(url: string, referrer: string, userAgent: string): Props {
    const page = new URL(url);
    let from = '$direct';
    try {
        if (referrer) from = new URL(referrer).hostname;
    } catch {
        // An unreadable referrer counts as a direct visit.
    }
    return {
        $cookieless_mode: true,
        $process_person_profile: false,
        // PostHog needs this for the daily code and deletes it before storing the event.
        $raw_user_agent: userAgent.slice(0, 1000),
        $host: page.host,
        $pathname: page.pathname,
        $current_url: page.origin + page.pathname,
        $referring_domain: from,
        $device_type: deviceType(userAgent),
    };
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
            filename: file,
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
                value: cleanText(isError ? error.message : String(error)),
                mechanism: { handled: false, synthetic: !isError },
                ...(frames.length > 0 && { stacktrace: { type: 'raw', frames } }),
            },
        ],
    };
}

export function startVisits(key: string | undefined): void {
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
                properties: { ...pageProps(location.href, document.referrer, nav.userAgent), ...extra },
            }),
        }).catch(() => {
            // Counting a visit must never disturb it.
        });
    };

    let sent = 0;
    const report = (error: unknown) => {
        // Browser extensions and cross-site scripts are not our crashes.
        if (error == null || (error instanceof Error && /-extension:\/\//.test(error.stack ?? ''))) return;
        if (sent++ < MAX_ERRORS_PER_PAGE) send('$exception', errorProps(error));
    };
    addEventListener('error', (event) => report(event.error));
    addEventListener('unhandledrejection', (event) => report(event.reason));
    send('$pageview');
}
