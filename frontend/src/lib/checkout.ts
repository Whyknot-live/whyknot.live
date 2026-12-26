/**
 * Whether paid checkout is open, and the call to action each paid plan renders.
 *
 * Jay's pick, 5 Dec 2026: *"Yes, at deploy: on deploy day the plans point at checkout and link the
 * sponsor page; build it now behind the deploy, tests first."*
 *
 * One switch decides, and it is closed unless the deploy says otherwise: a build that forgets the
 * variable sells nothing, which is the safe direction for money (`backend/src/routes/payments.ts`
 * is where an order is actually created; this module only decides what the page offers).
 *
 * Both pages that can offer a paid CTA read this module, so `/pricing` and `/sponsor` cannot
 * disagree on deploy day: `pages/pricing/index.astro` renders `planCta`, and
 * `pages/sponsor/index.astro` renders the same `isCheckoutOpen` as its `data-checkout-available`.
 */

import { SELLER, isSellerComplete, type Seller } from './seller'

export type PaidPlan = 'verified' | 'pro' | 'team'

/** The deploy's one lever. `render.yaml` sets it; nothing else should. */
export const CHECKOUT_OPEN_ENV = 'PUBLIC_CHECKOUT_OPEN'

/** The label each paid tier uses, kept here so the page and the button cannot drift apart. */
export const PLAN_CTA: Record<PaidPlan, string> = {
    verified: 'Claim your site',
    pro: 'Start Pro',
    team: 'Start Team',
}

/** Where a sponsor buys a slot, once money is for sale. */
export const SPONSOR_LINK = { href: '/sponsor/', label: 'Sponsor a launch' } as const

/** What a paid card offers: a checkout button, or the launch-update link while money is closed. */
export type PlanCta =
    | { kind: 'checkout'; plan: PaidPlan; label: string; href: undefined }
    | { kind: 'updates'; label: string; href: string; plan: undefined }

/**
 * True only on an explicit `true`. Anything else — unset, empty, `false`, `0`, `yes` — is closed,
 * so a typo in a deploy variable can never open checkout by accident. It also stays closed while
 * any seller detail the law asks for is missing (`seller.ts`), whatever the variable says.
 */
export function isCheckoutOpen(env: Record<string, unknown> | undefined, seller: Seller = SELLER): boolean {
    const raw = env?.[CHECKOUT_OPEN_ENV]
    return String(raw ?? '').trim().toLowerCase() === 'true' && isSellerComplete(seller)
}

/** The CTA for one paid tier, in the state money is actually in. */
export function planCta(plan: PaidPlan, open: boolean): PlanCta {
    if (open) return { kind: 'checkout', plan, label: PLAN_CTA[plan], href: undefined }
    return { kind: 'updates', label: 'Follow launch updates', href: '/newsletter/#subscribe', plan: undefined }
}

/**
 * The availability line above the cards, or `null` when there is nothing to explain.
 * While closed it is the sentence on the page today (`pages/pricing/index.astro:83`).
 */
export function checkoutNote(open: boolean): string | null {
    if (open) return null
    return 'Checkout opens at launch. Plans below describe the intended offering. Paid features are not available to purchase yet.'
}

/** Shown wherever a buyer can press pay. The server refuses any other currency too. */
export const WHO_CAN_BUY = 'For now we sell only in India, and every price is in Indian rupees. If you are outside India, you cannot buy yet.'
