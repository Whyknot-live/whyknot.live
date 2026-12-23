import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(import.meta.dirname, '..')
const HEAD = readFileSync(join(SRC, 'components/Head.astro'), 'utf8')
/** The inline analytics script exactly as the page ships it. */
const SCRIPT = HEAD.match(/<script is:inline define:vars=\{\{ gaId \}\}>([\s\S]*?)<\/script>/)![1]!

type Choice = { analytics: boolean; marketing?: boolean; preferences?: boolean }

/** Runs the shipped script against a stand-in browser and records what it does. */
function visit({ saved, referrer = '', pathname = '/x', search = '' }: { saved?: Choice; referrer?: string; pathname?: string; search?: string } = {}) {
    const added: string[] = []
    const cookieWrites: string[] = []
    const jar = '_ga=1; _ga_ABC=2; theme=dark'
    const listeners: Record<string, Array<(e: any) => void>> = {}
    const emit = (type: string, event: any) => (listeners[type] ?? []).forEach((fn) => fn(event))
    const window: Record<string, any> = {
        addEventListener: (type: string, fn: (e: any) => void) => (listeners[type] ??= []).push(fn),
        dispatchEvent: (e: { detail: Choice }) => emit('cookie-consent-update', e),
    }
    const document = {
        referrer,
        createElement: () => ({ src: '', async: false }),
        head: { appendChild: (el: { src: string }) => added.push(el.src) },
        get cookie() { return jar },
        set cookie(value: string) { cookieWrites.push(value) },
    }
    const location = { origin: 'https://www.whyknot.live', pathname, search, hostname: 'www.whyknot.live' }
    const localStorage = { getItem: () => (saved ? JSON.stringify(saved) : null) }
    class CustomEvent {
        detail: Choice
        constructor(_: string, init: { detail: Choice }) { this.detail = init.detail }
    }
    // The script calls `gtag` and reads `dataLayer` as globals.
    window.dataLayer = []
    new Function('window', 'document', 'location', 'localStorage', 'CustomEvent', 'dataLayer', 'gaId', SCRIPT)(
        window, document, location, localStorage, CustomEvent, window.dataLayer, 'G-TEST',
    )
    const commands = () => window.dataLayer.map((args: IArguments) => Array.from(args))
    return {
        added,
        cookieWrites,
        window,
        configs: () => commands().filter((c: unknown[]) => c[0] === 'config'),
        choose: (choice: Choice) => window.dispatchEvent({ detail: choice }),
        chooseInAnotherTab: (choice: Choice) => emit('storage', { key: 'whyknot_cookie_consent', newValue: JSON.stringify(choice) }),
    }
}

describe('Google Analytics waits for a yes', () => {
    it('is not requested before a choice, or after no', () => {
        const page = visit()
        assert.deepEqual(page.added, [])
        page.choose({ analytics: false, marketing: true })
        assert.deepEqual(page.added, [])
        assert.deepEqual(page.configs(), [])
        assert.equal(page.window['ga-disable-G-TEST'], true)
    })

    it('is requested once after yes, with nothing after a question mark', () => {
        const page = visit({ referrer: 'https://other.example/a/b?code=secret#part' })
        page.choose({ analytics: true })
        page.choose({ analytics: true })
        assert.deepEqual(page.added, ['https://www.googletagmanager.com/gtag/js?id=G-TEST'])
        assert.equal(page.configs().length, 1)
        const settings = page.configs()[0][2]
        assert.equal(settings.page_location, 'https://www.whyknot.live/x')
        assert.equal(settings.page_referrer, 'https://other.example/a/b')
    })

    it('leaves the code of a report out of both addresses', () => {
        const page = visit({
            saved: { analytics: true },
            pathname: '/screener/report/scan_abc123',
            referrer: 'https://www.whyknot.live/screener/report/scan_xyz789?x=1',
        })
        const settings = page.configs()[0][2]
        assert.equal(settings.page_location, 'https://www.whyknot.live/screener/report')
        assert.equal(settings.page_referrer, 'https://www.whyknot.live/screener/report')
    })

    it('is not loaded on an address that carries a search, which Google would read itself', () => {
        for (const key of ['q', 's', 'search', 'query', 'keyword']) {
            assert.deepEqual(visit({ saved: { analytics: true }, search: `?${key}=private` }).added, [], key)
        }
        assert.equal(visit({ saved: { analytics: true }, search: '?utm_source=embed' }).added.length, 1)
    })

    it('sends an empty referrer when there is none', () => {
        const page = visit({ saved: { analytics: true } })
        assert.equal(page.added.length, 1)
        assert.equal(page.configs()[0][2].page_referrer, '')
    })

    it('stops and removes its cookies when yes turns into no', () => {
        const page = visit({ saved: { analytics: true } })
        page.choose({ analytics: false })
        assert.equal(page.window['ga-disable-G-TEST'], true)
        for (const name of ['_ga', '_ga_ABC']) {
            assert.ok(page.cookieWrites.includes(`${name}=; max-age=0; path=/; domain=.whyknot.live`), name)
        }
        assert.ok(!page.cookieWrites.some((c) => c.startsWith('theme=')))
    })

    it('stops when the no is said in another tab', () => {
        const page = visit({ saved: { analytics: true } })
        page.chooseInAnotherTab({ analytics: false })
        assert.equal(page.window['ga-disable-G-TEST'], true)
        assert.ok(page.cookieWrites.length > 0)
    })

    it('has no other way onto the page', () => {
        const hits = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
            .filter((file) => /\.(astro|ts|tsx|js|mjs)$/.test(file) && !file.endsWith('.test.ts'))
            .flatMap((file) => readFileSync(join(SRC, file), 'utf8').split('\n')
                .filter((line) => /googletagmanager\.com|google-analytics\.com/.test(line))
                .map((line) => `${file}: ${line.trim()}`))
        assert.deepEqual(hits, ["components/Head.astro: script.src = 'https://www.googletagmanager.com/gtag/js?id=' + gaId;"])
    })
})
