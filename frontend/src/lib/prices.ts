/**
 * What things cost, per currency, in the currency's smallest unit. A currency
 * with no row here has no price: the server refuses to start with it, so the
 * rupee number can never be charged as anything else.
 */
export const PRICES = {
    INR: {
        verified: 299900,
        /** Per month. The payment company's plan must charge exactly this, or no subscription is made. */
        pro: 149900,
        team: 399900,
        'launch-boost': 250000,
        newsletter: 1500000,
    },
} as const

export type Currency = keyof typeof PRICES

export const DEFAULT_CURRENCY: Currency = 'INR'

/** The currency a setting names, or null when it has no price. Unset means rupees. */
export function pricedCurrency(setting: string | undefined): Currency | null {
    const code = (setting ?? '').trim().toUpperCase() || DEFAULT_CURRENCY
    return Object.hasOwn(PRICES, code) ? (code as Currency) : null
}

/** WhyKnot sells in rupees only. A request that names anything else is refused, never charged in rupees. */
export function asksForOtherCurrency(body: unknown): boolean {
    const asked = (body as { currency?: unknown } | null)?.currency
    return asked !== undefined && asked !== 'INR'
}
