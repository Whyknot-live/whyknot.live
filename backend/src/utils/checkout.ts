import { SELLER, isSellerComplete, type Seller } from './seller'

/**
 * Whether new orders and subscriptions may be created. Closed unless the service
 * sets CHECKOUT_OPEN=true and every seller detail the law asks for is filled in.
 * Verify and webhooks do not read this, so payments made earlier still settle and
 * refunds still arrive.
 */
export function isCheckoutOpen(
    env: Record<string, string | undefined> = process.env,
    seller: Seller = SELLER,
): boolean {
    return (env.CHECKOUT_OPEN ?? '').trim().toLowerCase() === 'true' && isSellerComplete(seller)
}
