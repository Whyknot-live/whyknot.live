/**
 * Whether new orders and subscriptions may be created. Closed unless the service
 * sets CHECKOUT_OPEN=true. Verify and webhooks do not read this, so payments made
 * earlier still settle and refunds still arrive.
 */
export function isCheckoutOpen(env: Record<string, string | undefined> = process.env): boolean {
    return (env.CHECKOUT_OPEN ?? '').trim().toLowerCase() === 'true'
}
