/**
 * The structured data and visible questions on a launch page.
 *
 * Mirrors `site-schema.ts` discipline: every field comes from the launch's
 * own row (name, tagline, maker, dates, votes) or the week facts derived
 * from the launch list. No rating, no price, no offer is ever emitted —
 * votes are backing, not a rating, and a launch is not for sale here.
 *
 * The FAQ pairs are the one source for both the visible Questions section
 * and the `FAQPage` node, so schema can never answer a question the page
 * does not ask. A scheduled launch has no week rank to report, so its
 * second answer says when it opens instead of inventing a position.
 *
 * Pure: no Astro, no network.
 */
import { formatDayRange, type LaunchWeekContext } from './launch-events';

export interface SchemaLaunch {
    slug: string;
    name: string;
    tagline?: string | null;
    url?: string | null;
    maker?: string | null;
    votes?: number | null;
    comments?: number | null;
    status?: string | null;
    publishedAt?: Date | string | null;
    scheduledAt?: Date | string | null;
}

export interface FaqPair {
    question: string;
    answer: string;
}

const DEFAULT_ORIGIN = 'https://www.whyknot.live';

function text(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function sentence(value: string): string {
    return /[.!?]$/.test(value) ? value : `${value}.`;
}

function day(value: unknown): string | null {
    if (value instanceof Date) return Number.isNaN(value.valueOf()) ? null : value.toISOString().slice(0, 10);
    const asText = text(value);
    if (!asText) return null;
    const parsed = new Date(asText);
    return Number.isNaN(parsed.valueOf()) ? null : parsed.toISOString().slice(0, 10);
}

/** Same word as the facts row ("Backed N times", launch-facts.ts): one count, one name (m5). */
function backed(count: number | null | undefined): string | null {
    return typeof count === 'number' && Number.isFinite(count)
        ? `backed ${count} ${count === 1 ? 'time' : 'times'}`
        : null;
}

/** The two questions, answered only from fields the row actually carries. */
export function launchFaqPairs<T>(launch: SchemaLaunch, week?: LaunchWeekContext<T>): FaqPair[] {
    const name = text(launch.name) ?? launch.slug;
    const tagline = text(launch.tagline);
    const maker = text(launch.maker);

    const first: FaqPair = {
        question: `What is ${name}?`,
        answer: tagline
            ? `${name} is a launch on WhyKnot${maker ? ` by ${maker}` : ''}: ${sentence(tagline)}`
            : `${name} is a launch on WhyKnot${maker ? ` by ${maker}` : ''}.`,
    };

    let second: FaqPair;
    if (week && week.rank !== undefined && week.total > 0) {
        const range = formatDayRange(week.monday, week.sunday);
        const backing = backed(launch.votes);
        second = {
            question: `When did ${name} launch, and where did it rank?`,
            answer: `${name} launched in week ${week.key} (${range}) and ranked #${week.rank} of ${week.total}${backing ? `, ${backing}` : ''}.`,
        };
    } else if (launch.status === 'scheduled') {
        const opens = day(launch.scheduledAt) ?? day(launch.publishedAt);
        second = {
            question: `When does ${name} launch?`,
            answer: opens
                ? `${name} is scheduled to launch on WhyKnot on ${opens}${week ? `, in week ${week.key}` : ''}.`
                : `${name} is scheduled to launch on WhyKnot.`,
        };
    } else {
        const launched = day(launch.publishedAt);
        second = {
            question: `When did ${name} launch?`,
            answer: launched
                ? `${name} launched on WhyKnot on ${launched}${week ? `, in week ${week.key}` : ''}.`
                : `${name} is listed among the launches on WhyKnot.`,
        };
    }

    return [first, second];
}

/** One launch to its JSON-LD graph: WebApplication, BreadcrumbList and FAQPage. */
export function launchSchemaGraph<T>(
    launch: SchemaLaunch,
    origin: string = DEFAULT_ORIGIN,
    extras: { week?: LaunchWeekContext<T>; category?: string | null } = {},
): Record<string, unknown> {
    const base = origin.replace(/\/+$/, '');
    const pageUrl = `${base}/launches/${launch.slug}`;
    const name = text(launch.name) ?? launch.slug;

    const application: Record<string, unknown> = {
        '@type': 'WebApplication',
        name,
        url: text(launch.url) ?? pageUrl,
        mainEntityOfPage: pageUrl,
    };
    const description = text(launch.tagline);
    if (description) application.description = description;
    const category = text(extras.category);
    if (category) application.applicationCategory = category;
    const maker = text(launch.maker);
    if (maker) application.author = { '@type': 'Person', name: maker };
    // m3: a scheduled launch has not published yet — no future datePublished.
    // (The FAQ still states its planned week/date honestly.)
    const published = launch.status === 'scheduled' ? null : day(launch.publishedAt);
    if (published) application.datePublished = published;

    return {
        '@context': 'https://schema.org',
        '@graph': [
            application,
            {
                '@type': 'BreadcrumbList',
                itemListElement: [
                    { '@type': 'ListItem', position: 1, name: 'Home', item: base },
                    { '@type': 'ListItem', position: 2, name: 'Launches', item: `${base}/launches` },
                    { '@type': 'ListItem', position: 3, name, item: pageUrl },
                ],
            },
            {
                '@type': 'FAQPage',
                mainEntity: launchFaqPairs(launch, extras.week).map((pair) => ({
                    '@type': 'Question',
                    name: pair.question,
                    acceptedAnswer: { '@type': 'Answer', text: pair.answer },
                })),
            },
        ],
    };
}
