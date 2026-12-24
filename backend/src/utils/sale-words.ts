/**
 * The words a buyer reads and ticks before paying. The page shows them, the server saves them
 * with the order, and both take the price from prices.ts.
 *
 * frontend and backend each hold this file; sale-files.test.ts keeps them equal.
 */
import { PRICES } from './prices'

export const SELLER_NAME = 'Resquest'
export const REFUND_DAYS = 14
/** Razorpay needs an end, so a monthly plan makes at most this many charges and then stops. */
export const PLAN_MONTHS = 12

export type Product = keyof typeof PRICES.INR

export const PRODUCT_NAMES: Record<Product, string> = {
    verified: 'Claim your site',
    pro: 'Pro',
    team: 'Team',
    'launch-boost': 'Launch boost',
    newsletter: 'Newsletter slot',
}

/** How a sentence names it: "WhyKnot Pro", or the plain name in quotes. */
export const productLabel = (product: Product): string =>
    isMonthly(product) ? `WhyKnot ${PRODUCT_NAMES[product]}` : `"${PRODUCT_NAMES[product]}"`

export const isMonthly = (product: Product): product is 'pro' | 'team' => product === 'pro' || product === 'team'
const isSlot = (product: Product) => product === 'launch-boost' || product === 'newsletter'

export const rupees = (paise: number): string => `\u20b9${(paise / 100).toLocaleString('en-IN')}`

export const priceOf = (product: Product): string => rupees(PRICES.INR[product])

export type SaleWords = { lead: string; detail: string; boxes: string[]; button: string }

export function saleWords(product: Product): SaleWords {
    const price = priceOf(product)
    const name = PRODUCT_NAMES[product]
    if (isMonthly(product)) {
        return {
            lead: `${name}: ${price} every month until you cancel, for up to ${PLAN_MONTHS} months.`,
            detail: `Total price. Sold by ${SELLER_NAME}. Your first charge is today, then on this date each month. Cancel online any time before the next date. Full refund within ${REFUND_DAYS} days of your first payment.`,
            boxes: [
                'I agree to the Terms and Refund Policy, and I ask WhyKnot to start my service now.',
                `I agree to be charged ${price} every month until I cancel, for up to ${PLAN_MONTHS} months.`,
            ],
            button: `Pay ${price} a month`,
        }
    }
    if (isSlot(product)) {
        return {
            lead: `${name}: ${price}, one time.`,
            detail: `Total price, nothing more to pay. Sold by ${SELLER_NAME}. Your slot runs on the day you pick. Full refund within ${REFUND_DAYS} days if your slot has not started.`,
            boxes: ['I agree to the Terms and Refund Policy, and I ask WhyKnot to run my slot on the day I picked.'],
            button: `Pay ${price}`,
        }
    }
    return {
        lead: `${name}: ${price}, one time.`,
        detail: `Total price, nothing more to pay. Sold by ${SELLER_NAME}. Your access starts as soon as you pay. Full refund within ${REFUND_DAYS} days.`,
        boxes: ['I agree to the Terms and Refund Policy, and I ask WhyKnot to start my service now.'],
        button: `Pay ${price}`,
    }
}

/** True only when every box was ticked, on exactly the words sold today. */
export function agreedTo(product: Product, agreed: unknown): boolean {
    const { boxes } = saleWords(product)
    return Array.isArray(agreed) && agreed.length === boxes.length && boxes.every((box, i) => agreed[i] === box)
}
