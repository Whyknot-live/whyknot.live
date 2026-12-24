import Razorpay from 'razorpay'
import { validateEnv } from './env'
import { DEFAULT_CURRENCY, PRICES, pricedCurrency } from './prices'
import { PLAN_MONTHS } from './sale-words'

// P1 payments-india.md: Razorpay-first, INR-only at launch (C1).
// One-time Verified + Pro/Team subscriptions. Backend is source of truth.

export const PLANS = {
    // One-time claim. Price and name are Jay's (4 Dec 2026): Rs 2,999, "Claim your site".
    // The plan id stays `verified` - a rename would orphan every order already stored under it.
    verified: { kind: 'one_time' as const, amountPaise: PRICES.INR.verified, currency: 'INR', label: 'Claim your site' },
    // Razorpay needs an end. Monthly plans run for twelve charges, then finish; nothing renews.
    pro: { kind: 'subscription' as const, label: 'Pro', totalCount: PLAN_MONTHS },
    team: { kind: 'subscription' as const, label: 'Team', totalCount: PLAN_MONTHS }
} as const

export type PlanId = keyof typeof PLANS

export function isPaymentsConfigured(): boolean {
    const env = validateEnv()
    return Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET)
}

export function getPaymentsPublicConfig() {
    const env = validateEnv()
    return {
        configured: isPaymentsConfigured(),
        keyId: env.RAZORPAY_KEY_ID ?? '',
        currency: pricedCurrency(env.RAZORPAY_CURRENCY) ?? DEFAULT_CURRENCY,
        plans: {
            verified: { amountPaise: PLANS.verified.amountPaise, currency: pricedCurrency(env.RAZORPAY_CURRENCY) ?? DEFAULT_CURRENCY },
            pro: { planIdConfigured: Boolean(env.RAZORPAY_PLAN_PRO_ID) },
            team: { planIdConfigured: Boolean(env.RAZORPAY_PLAN_TEAM_ID) }
        }
    }
}

let singleton: Razorpay | null = null

export function resetRazorpayForTests(): void {
    singleton = null
}

export function getRazorpay(): Razorpay {
    const env = validateEnv()
    if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
        throw new Error('Payments not configured (RAZORPAY_KEY_ID/SECRET missing)')
    }
    if (!singleton) {
        singleton = new Razorpay({
            key_id: env.RAZORPAY_KEY_ID,
            key_secret: env.RAZORPAY_KEY_SECRET
        })
    }
    return singleton
}

export function getSubscriptionPlanId(plan: 'pro' | 'team'): string | null {
    const env = validateEnv()
    if (plan === 'pro') return env.RAZORPAY_PLAN_PRO_ID ?? null
    return env.RAZORPAY_PLAN_TEAM_ID ?? null
}

/** The buyer agreed to our price each month, so the payment company's plan must charge exactly that. */
export function planChargesOurPrice(plan: unknown, product: 'pro' | 'team'): boolean {
    const { period, interval, item } = (plan ?? {}) as {
        period?: string
        interval?: number
        item?: { amount?: number; currency?: string }
    }
    return period === 'monthly' && interval === 1 && item?.currency === 'INR' && Number(item.amount) === PRICES.INR[product]
}
