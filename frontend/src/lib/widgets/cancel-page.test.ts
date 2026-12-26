import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { flushMicrotasks, setupDom, type DomTestEnv } from './dom-test-helper'
import { initCancelPage, saleText, type Sale } from './cancel-page'

const HTML = `
<form data-cancel-form>
  <input type="email" id="cancel-email" name="email" required /><input id="cancel-order" name="order" />
  <button type="button" data-want="stop"></button><button type="button" data-want="refund"></button>
  <textarea id="cancel-message" name="message"></textarea><button type="button" data-want="problem"></button>
</form>
<div data-cancel-panel hidden></div><a data-cancel-support>help@example.com</a>`

const SALE: Sale = { order: 'sub_1', name: 'WhyKnot Pro', price: '₹1,499', paidAt: '2026-12-01T10:00:00Z', verdict: 'ok', refundEnds: '2026-12-15T23:59:59Z', endsOn: '2027-01-01T10:00:00Z' }

describe('cancel or refund page', () => {
    let env: DomTestEnv | null = null
    afterEach(async () => { await env?.cleanup(); env = null })

    const open = (answers: Record<string, { status?: number; body: unknown }>, token = '') => {
        env = setupDom({ html: HTML, url: `https://www.whyknot.live/cancel-or-refund/${token && `#token=${token}`}` })
        const sent: Array<{ path: string; body: Record<string, unknown> }> = []
        env.stubFetch((async (input: RequestInfo | URL, init?: RequestInit) => {
            const path = String(input).split('/').at(-1)!
            sent.push({ path, body: JSON.parse(String(init?.body)) as Record<string, unknown> })
            const { status = 200, body } = answers[path]
            return new Response(JSON.stringify(body), { status })
        }) as unknown as typeof fetch)
        initCancelPage()
        const panel = document.querySelector<HTMLElement>('[data-cancel-panel]')!
        const press = async (want: string) => {
            document.querySelector<HTMLButtonElement>(`[data-want="${want}"]`)!.click()
            await flushMicrotasks()
        }
        return { sent, panel, press }
    }

    it('asks without saying whether the address ever paid', async () => {
        const { sent, panel, press } = open({ ask: { body: { ok: true, mailed: true, reference: 'WK-1', askedAt: '2026-12-24T10:12:00Z' } } })
        ;(document.getElementById('cancel-email') as HTMLInputElement).value = 'a@example.com'
        await press('refund')
        assert.deepEqual(sent[0].body, { email: 'a@example.com', want: 'refund', order: '', message: '' })
        assert.match(panel.textContent!, /open the email we sent.*24 December 2026, 10:12 UTC.*WK-1/s)
        assert.equal(document.querySelector<HTMLFormElement>('[data-cancel-form]')!.hidden, true)
    })

    it('says so when the email did not leave', async () => {
        const { panel, press } = open({ ask: { body: { ok: true, mailed: false, reference: 'WK-1', askedAt: '2026-12-24T10:12:00Z' } } })
        ;(document.getElementById('cancel-email') as HTMLInputElement).value = 'a@example.com'
        await press('stop')
        assert.match(panel.textContent!, /email did not leave.*help@example\.com/s)
    })

    it('opening the link moves nothing; one more press does', async () => {
        const { sent, panel } = open({
            look: { body: { want: 'refund', askedAt: '2026-12-10T10:00:00Z', reference: 'WK-1', purchases: [SALE] } },
            confirm: { body: { state: 'done', reference: 'WK-1' } },
        }, 'f'.repeat(64))
        await flushMicrotasks()
        assert.deepEqual(sent.map((s) => s.path), ['look'])
        assert.match(panel.textContent!, /full refund of ₹1,499 for WhyKnot Pro.*Confirm withdrawal.*Go back/s)
        panel.querySelector('button')!.click()
        await flushMicrotasks()
        assert.deepEqual(sent[1], { path: 'confirm', body: { token: 'f'.repeat(64), order: 'sub_1' } })
        assert.match(panel.textContent!, /Done.*WK-1/s)
    })

    it('offers no button for a sale it cannot refund, and says why', async () => {
        const { panel } = open({ look: { body: { want: 'refund', askedAt: '2026-12-30T10:00:00Z', reference: 'WK-1', purchases: [{ ...SALE, verdict: 'late' }] } } }, 'f'.repeat(64))
        await flushMicrotasks()
        assert.equal(panel.querySelector('button'), null)
        assert.match(panel.textContent!, /ended on 15 December 2026/)
    })

    it('has words for every verdict', () => {
        for (const verdict of ['ok', 'refunded', 'late', 'slot_started', 'stopped', 'ended', 'person'] as const)
            assert.ok(saleText('stop', { ...SALE, verdict }).length > 20)
    })

    it('a pending provider refund is on its way, never already done', async () => {
        const { panel } = open({
            look: { body: { want: 'refund', askedAt: '2026-12-10T10:00:00Z', reference: 'WK-1', purchases: [SALE] } },
            confirm: { body: { state: 'sent', reference: 'WK-1' } },
        }, 'f'.repeat(64))
        await flushMicrotasks()
        panel.querySelector('button')!.click()
        await flushMicrotasks()
        assert.match(panel.textContent!, /Your refund is on its way/)
        assert.match(panel.textContent!, /payment company is sending it.*usually within 7 working days/s)
        assert.doesNotMatch(panel.textContent!, />Done</)
    })

    it('an entitlement-only payment gets a person button and no invented date line', async () => {
        const undated = { ...SALE, paidAt: undefined, verdict: 'person' as const }
        const { panel } = open({
            look: { body: { want: 'refund', askedAt: '2026-12-10T10:00:00Z', reference: 'WK-1', purchases: [undated] } },
            confirm: { body: { state: 'waiting', reference: 'WK-1' } },
        }, 'f'.repeat(64))
        await flushMicrotasks()
        assert.match(panel.textContent!, /We can see your payment for WhyKnot Pro, but not its date/)
        assert.doesNotMatch(panel.textContent!, /Paid on/)
        assert.ok(panel.querySelector('button'))
        assert.match(panel.textContent!, /Order sub_1/)
    })
})
