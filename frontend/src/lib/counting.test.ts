import { describe, it } from 'node:test'
import assert from 'node:assert'
import { countingOn } from './counting'
import { resumeGoogle } from './google-analytics'
import { takeFirstNoticeShow } from './storage-notice'

describe('counting switched off and on', () => {
    it('is on only with a key', () => {
        assert.strictEqual(countingOn({ PUBLIC_POSTHOG_KEY: 'phc_x' }), true)
        for (const env of [undefined, {}, { PUBLIC_POSTHOG_KEY: '' }, { PUBLIC_POSTHOG_KEY: '  ' }])
            assert.strictEqual(countingOn(env), false)
    })

    it('asks once, and with counting off an old yes loads nothing and its cookies are cleared', () => {
        // The notice (which asks the Google question) shows on the first visit,
        // then never again without a click.
        const answers = new Map<string, string>()
        const storage = {
            getItem: (key: string) => answers.get(key) ?? null,
            setItem: (key: string, value: string) => void answers.set(key, value),
        }
        assert.strictEqual(takeFirstNoticeShow(storage), true)
        assert.strictEqual(takeFirstNoticeShow(storage), false)

        // The component loads Google on every visit with the expression its
        // script runs: resumeGoogle(countingOn(import.meta.env) ? storage : null).
        // With counting off, an old yes loads nothing and its cookies are cleared.
        for (const env of [undefined, {}, { PUBLIC_POSTHOG_KEY: '' }, { PUBLIC_POSTHOG_KEY: '  ' }]) {
            const world = visit('yes')
            resumeGoogle(countingOn(env) ? world.store : null)
            assert.equal(world.scripts.length, 0, label(env))
            assert.deepEqual(world.queue(), [])
            assert.ok(world.written.some((line) => line.startsWith('_ga=')), label(env))
            world.restore()
        }

        // With counting on, the same remembered yes counts again.
        const on = visit('yes')
        resumeGoogle(countingOn({ PUBLIC_POSTHOG_KEY: 'phc_x' }) ? on.store : null)
        assert.equal(on.scripts.length, 1)
        assert.deepEqual(on.queue()[0], ['consent', 'default', {
            analytics_storage: 'granted',
            ad_storage: 'denied',
            ad_user_data: 'denied',
            ad_personalization: 'denied',
        }])
        on.restore()
    })
})

/** The page-load world the consent script runs in, stubbed the house way. */
function visit(saved?: string) {
    const data = new Map(saved === undefined ? [] : [['whyknot_google_analytics', saved]])
    const store = {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => void data.set(key, value),
    }
    const scripts: { src?: string }[] = []
    const written: string[] = []
    const page: Record<string, unknown> = {}
    const values = {
        window: page,
        location: { hostname: 'www.whyknot.live', origin: 'https://www.whyknot.live', pathname: '/', search: '' },
        document: {
            referrer: '',
            createElement: () => ({}),
            head: { append: (script: object) => void scripts.push(script) },
            get cookie() {
                return '_ga=1; _ga_6YR39XYML4=2; theme=dark'
            },
            set cookie(value: string) {
                written.push(value)
            },
        },
    }
    const names = Object.keys(values) as (keyof typeof values)[]
    const real = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
    for (const name of names)
        Object.defineProperty(globalThis, name, { value: values[name], configurable: true, writable: true })
    const queue = () => ((page.dataLayer ?? []) as IArguments[]).map((entry) => Array.from(entry) as unknown[])
    const restore = () => {
        for (const [name, descriptor] of real) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor)
            else Reflect.deleteProperty(globalThis, name)
        }
    }
    return { store, scripts, written, page, queue, restore }
}

const label = (env: unknown): string => String(JSON.stringify(env) ?? 'unset')
