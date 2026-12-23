import { getApiBaseUrl } from '../api-base';
import {
    buildSupportContactUrl,
    extractErrorCode,
    isCheckoutInFlight,
    mapCheckoutError,
    safeParseJson,
    type CheckoutState,
} from '../checkout-helpers';

export interface RazorpayInstance {
    open: () => void;
}

export interface WhyKnotModalApi {
    open: (panelId: string, trigger?: Element | null) => void;
    close: (panelId: string) => void;
}

interface RazorpayHandlerResponse {
    razorpay_order_id?: string;
    razorpay_subscription_id?: string;
    razorpay_payment_id?: string;
    razorpay_signature?: string;
}

interface PendingVerification {
    paymentId: string;
    payload: {
        email: string;
        plan: string;
        razorpay_payment_id: string;
        razorpay_signature: string;
        razorpay_order_id?: string;
        razorpay_subscription_id?: string;
    };
}

declare global {
    interface Window {
        Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
        WhyKnotToast?: { show: (message: string, tone?: string) => void };
        WhyKnotModal?: WhyKnotModalApi;
    }
}

export interface CheckoutInitOptions {
    navigate?: (url: string) => void;
}

function loadRazorpay(): Promise<boolean> {
    return new Promise((resolve, reject) => {
        if (window.Razorpay) return resolve(true);
        const s = document.createElement('script');
        s.src = 'https://checkout.razorpay.com/v1/checkout.js';
        s.onload = () => resolve(true);
        s.onerror = () =>
            reject(new Error('Payment gateway could not be loaded. Check your connection and try again.'));
        document.head.appendChild(s);
    });
}

/* Fallback scroll lock mirrors Modal.astro: reference-counted in a shared
   attribute so stacked modals restore scrolling only after the last close. */
function lockCheckoutScroll(): void {
    const count = Number(document.documentElement.getAttribute('data-wk-locks') ?? '0');
    document.documentElement.setAttribute('data-wk-locks', String(count + 1));
    document.documentElement.style.overflow = 'hidden';
}

function unlockCheckoutScroll(): void {
    const count = Number(document.documentElement.getAttribute('data-wk-locks') ?? '0');
    if (count <= 1) {
        document.documentElement.removeAttribute('data-wk-locks');
        document.documentElement.style.overflow = '';
    } else {
        document.documentElement.setAttribute('data-wk-locks', String(count - 1));
    }
}

function checkoutPrefersReducedMotion(): boolean {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function setCheckoutBackgroundInert(on: boolean): void {
    document.querySelectorAll('main, footer.site-footer').forEach((el) => {
        if (on) el.setAttribute('inert', '');
        else if (!document.documentElement.hasAttribute('data-wk-locks')) el.removeAttribute('inert');
    });
}

function notify(message: string, tone: 'success' | 'danger' | 'info' = 'danger'): void {
    if (window.WhyKnotToast) {
        window.WhyKnotToast.show(message, tone);
    } else {
        console.warn(`[WhyKnot Checkout] ${message}`);
    }
}

export function initCheckoutButtons(options: CheckoutInitOptions = {}): void {
    const navigate =
        options.navigate ??
        ((url: string) => {
            window.location.href = url;
        });

    document.querySelectorAll('[id^="rzp-btn-"]:not([data-rzp-bound])').forEach((button) => {
        button.setAttribute('data-rzp-bound', 'true');
        const btn = button as HTMLButtonElement;
        const plan = btn.getAttribute('data-plan') || 'verified';
        const planTitle = btn.getAttribute('data-plan-title') || 'Verified';
        const origTriggerLabel = btn.textContent?.trim() || 'Pay now';
        const modalId = btn.id.replace('rzp-btn-', 'rzp-modal-');
        const dialog = document.getElementById(modalId) as HTMLElement | null;
        const form = document.getElementById(`${modalId}-form`) as HTMLFormElement | null;
        const emailInput = document.getElementById(
            modalId.replace('rzp-modal-', 'rzp-email-')
        ) as HTMLInputElement | null;
        const submitBtn = document.getElementById(`${modalId}-submit`) as HTMLButtonElement | null;
        const submitLabel = submitBtn?.querySelector('[data-submit-label]') as HTMLElement | null;
        const submitSpinner = submitBtn?.querySelector('[data-submit-spinner]') as HTMLElement | null;
        const submitArrow = submitBtn?.querySelector('[data-submit-arrow]') as HTMLElement | null;
        const lockIcon = dialog?.querySelector('[data-checkout-lock]') as HTMLElement | null;
        const statusBox = document.getElementById(`${modalId}-status`) as HTMLElement | null;
        const statusText = statusBox?.querySelector('[data-checkout-status-text]') as HTMLElement | null;
        const recoveryBox = document.getElementById(`${modalId}-recovery`) as HTMLElement | null;
        const recoveryMessage = recoveryBox?.querySelector('[data-recovery-message]') as HTMLElement | null;
        const recoveryPaymentRow = recoveryBox?.querySelector('[data-recovery-payment-row]') as HTMLElement | null;
        const recoveryPaymentId = recoveryBox?.querySelector('[data-recovery-payment-id]') as HTMLElement | null;
        const recoveryCopyBtn = recoveryBox?.querySelector('[data-recovery-copy]') as HTMLButtonElement | null;
        const recoveryCopyLabel = recoveryBox?.querySelector('[data-recovery-copy-label]') as HTMLElement | null;
        const recoveryRetryBtn = recoveryBox?.querySelector('[data-recovery-retry]') as HTMLButtonElement | null;
        const recoverySupportLink = recoveryBox?.querySelector('[data-recovery-support]') as HTMLAnchorElement | null;
        const errorDiv = document.getElementById(`${modalId}-error`) as HTMLElement | null;
        const closeBtn = dialog?.querySelector('[data-modal-close]') as HTMLButtonElement | null;
        const cancelBtn = dialog?.querySelector('[data-dialog-cancel]') as HTMLButtonElement | null;
        const root = dialog?.closest('[data-modal-root]') as HTMLElement | null;

        let state: CheckoutState = 'idle';
        let pendingVerification: PendingVerification | null = null;

        function setModalLocked(locked: boolean): void {
            if (!root) return;
            if (locked) root.setAttribute('data-modal-locked', 'true');
            else root.removeAttribute('data-modal-locked');
        }

        function openCheckoutModal(): void {
            if (root && root.parentElement !== document.body) {
                document.body.appendChild(root);
            }
            if (window.WhyKnotModal) {
                window.WhyKnotModal.open(modalId, btn);
                return;
            }
            if (!root || root.getAttribute('data-modal-state') === 'open') return;
            root.setAttribute('data-modal-state', 'open');
            root.hidden = false;
            lockCheckoutScroll();
            setCheckoutBackgroundInert(true);
            if (checkoutPrefersReducedMotion()) root.classList.add('open');
            else requestAnimationFrame(() => root.classList.add('open'));
            if (emailInput && !emailInput.disabled) {
                emailInput.focus({ preventScroll: true });
            } else {
                dialog?.focus({ preventScroll: true });
            }
        }

        function closeCheckoutModal(): void {
            setModalLocked(false);
            if (window.WhyKnotModal) {
                window.WhyKnotModal.close(modalId);
                return;
            }
            if (!root || root.getAttribute('data-modal-state') !== 'open') return;
            root.removeAttribute('data-modal-state');
            root.classList.remove('open');
            if (checkoutPrefersReducedMotion()) root.hidden = true;
            else {
                window.setTimeout(() => {
                    if (root.getAttribute('data-modal-state') !== 'open') root.hidden = true;
                }, 180);
            }
            unlockCheckoutScroll();
            setCheckoutBackgroundInert(false);
            btn.focus({ preventScroll: true });
        }

        function transition(nextState: CheckoutState, opts?: { errorMessage?: string }): void {
            state = nextState;
            dialog?.setAttribute('data-checkout-state', nextState);

            const locked = nextState === 'creating_order' || nextState === 'verifying';
            const busy = isCheckoutInFlight(nextState);

            setModalLocked(locked);

            btn.disabled = busy;
            if (nextState === 'creating_order' || nextState === 'gateway_open') {
                btn.textContent = 'Initializing checkout…';
            } else if (nextState === 'verifying') {
                btn.textContent = 'Verifying payment…';
            } else {
                btn.textContent = origTriggerLabel;
            }

            if (emailInput) {
                emailInput.readOnly = locked;
                emailInput.disabled = locked;
            }
            if (lockIcon) lockIcon.hidden = !locked;

            if (closeBtn) closeBtn.disabled = locked;
            if (cancelBtn) cancelBtn.disabled = locked;

            if (submitBtn) {
                submitBtn.disabled = busy || (nextState === 'error' && pendingVerification !== null);
            }
            if (submitSpinner) submitSpinner.hidden = !busy;
            if (submitArrow) submitArrow.hidden = busy;
            if (submitLabel) {
                if (nextState === 'creating_order') submitLabel.textContent = 'Creating order...';
                else if (nextState === 'gateway_open') submitLabel.textContent = 'Checkout open...';
                else if (nextState === 'verifying') submitLabel.textContent = 'Verifying payment...';
                else submitLabel.textContent = 'Proceed to Payment';
            }

            if (statusBox && statusText) {
                if (nextState === 'creating_order') {
                    statusText.textContent = `Creating your Razorpay ${plan === 'verified' ? 'order' : 'subscription'}. Keep this window open.`;
                    statusBox.hidden = false;
                } else if (nextState === 'verifying') {
                    statusText.textContent = `Verifying payment signature. Keep this window open while we confirm your ${planTitle} entitlement.`;
                    statusBox.hidden = false;
                } else {
                    statusBox.hidden = true;
                    statusText.textContent = '';
                }
            }

            const showRecovery = nextState === 'error' && pendingVerification !== null;
            if (recoveryBox) {
                recoveryBox.hidden = !showRecovery;
            }
            if (showRecovery && pendingVerification) {
                if (recoveryMessage) {
                    recoveryMessage.textContent =
                        opts?.errorMessage ??
                        'We could not verify your payment right now. Retry verification or contact support with your payment ID.';
                }
                const pid = pendingVerification.paymentId;
                if (recoveryPaymentRow) recoveryPaymentRow.hidden = !pid;
                if (recoveryPaymentId) recoveryPaymentId.textContent = pid;
                if (recoverySupportLink) {
                    recoverySupportLink.href = buildSupportContactUrl({
                        topic: 'payment-verify',
                        paymentId: pid,
                        plan,
                    });
                }
                if (recoveryRetryBtn) recoveryRetryBtn.disabled = false;
            }

            if (errorDiv) {
                if (nextState === 'error' && !showRecovery && opts?.errorMessage) {
                    errorDiv.textContent = opts.errorMessage;
                    errorDiv.hidden = false;
                    errorDiv.style.display = 'block';
                } else {
                    errorDiv.textContent = '';
                    errorDiv.hidden = true;
                    errorDiv.style.display = 'none';
                }
            }
        }

        /* Fallback wiring only when the shared controller is absent; the
           shared data-wired guard keeps Modal.astro from double-wiring. */
        if (!window.WhyKnotModal && root && !root.hasAttribute('data-wired')) {
            root.setAttribute('data-wired', 'true');
            const isLocked = () => root.hasAttribute('data-modal-locked');
            root.querySelector('[data-modal-overlay]')?.addEventListener('click', () => {
                if (!isLocked()) closeCheckoutModal();
            });
            root.querySelectorAll('[data-modal-close], [data-dialog-cancel]').forEach((el) => {
                el.addEventListener('click', () => {
                    if (!isLocked()) closeCheckoutModal();
                });
            });
            root.addEventListener('keydown', (event) => {
                const keyEvent = event as KeyboardEvent;
                if (keyEvent.key === 'Escape') {
                    if (!isLocked()) closeCheckoutModal();
                    return;
                }
                if (keyEvent.key !== 'Tab' || !dialog) return;
                const items = Array.from(
                    dialog.querySelectorAll(
                        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
                    )
                ).filter((el) => el instanceof HTMLElement && !el.hidden && el.getClientRects().length > 0);
                if (items.length === 0) {
                    keyEvent.preventDefault();
                    dialog.focus({ preventScroll: true });
                    return;
                }
                const first = items[0] as HTMLElement;
                const last = items[items.length - 1] as HTMLElement;
                if (keyEvent.shiftKey && document.activeElement === first) {
                    keyEvent.preventDefault();
                    last.focus();
                } else if (!keyEvent.shiftKey && document.activeElement === last) {
                    keyEvent.preventDefault();
                    first.focus();
                }
            });
        }

        async function runVerification(): Promise<void> {
            if (!pendingVerification || state === 'verifying') return;
            openCheckoutModal();
            transition('verifying');

            try {
                const apiBase = getApiBaseUrl();
                const res = await fetch(`${apiBase}/api/payments/verify`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(pendingVerification.payload),
                });
                const parsed = await safeParseJson(res);
                if (res.ok) {
                    pendingVerification = null;
                    navigate(`/payment/success?plan=${encodeURIComponent(plan)}`);
                    return;
                }

                const code = extractErrorCode(parsed.data);
                const message = code
                    ? mapCheckoutError(code, res.status)
                    : 'We could not verify your payment right now. Your charge may have succeeded. Retry verification or contact support with your payment ID.';
                transition('error', { errorMessage: message });
                notify(message, 'danger');
            } catch {
                const message =
                    'Connection dropped while verifying your payment. Your charge may have succeeded. Retry verification or contact support with your payment ID.';
                transition('error', { errorMessage: message });
                notify(message, 'danger');
            }
        }

        async function startCheckout(targetEmail: string): Promise<void> {
            if (isCheckoutInFlight(state)) return;

            pendingVerification = null;
            openCheckoutModal();
            transition('creating_order');

            try {
                const apiBase = getApiBaseUrl();
                await loadRazorpay();

                if (plan === 'verified') {
                    const res = await fetch(`${apiBase}/api/payments/create-order`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ email: targetEmail, plan: 'verified' }),
                    });
                    const parsed = await safeParseJson(res);
                    const data = parsed.data;
                    if (!res.ok || !parsed.ok || !data) {
                        throw new Error(mapCheckoutError(extractErrorCode(data), res.status));
                    }

                    if (!window.Razorpay) {
                        throw new Error('Payment gateway unavailable. Refresh and try again.');
                    }

                    const orderId = typeof data.orderId === 'string' ? data.orderId : '';
                    const rzp = new window.Razorpay({
                        key: data.keyId,
                        amount: data.amount,
                        currency: data.currency,
                        order_id: orderId,
                        name: 'WhyKnot',
                        description: 'Verified Domain Registry (one-time)',
                        prefill: { email: targetEmail },
                        theme: { color: '#20c5b5' },
                        handler: async (resp: RazorpayHandlerResponse) => {
                            const paymentId = resp.razorpay_payment_id ?? '';
                            pendingVerification = {
                                paymentId,
                                payload: {
                                    email: targetEmail,
                                    plan: 'verified',
                                    razorpay_order_id: resp.razorpay_order_id || orderId,
                                    razorpay_payment_id: paymentId,
                                    razorpay_signature: resp.razorpay_signature ?? '',
                                },
                            };
                            await runVerification();
                        },
                        modal: {
                            ondismiss: () => {
                                if (state === 'gateway_open') {
                                    transition('idle');
                                }
                            },
                        },
                    });
                    closeCheckoutModal();
                    transition('gateway_open');
                    rzp.open();
                } else {
                    const res = await fetch(`${apiBase}/api/payments/create-subscription`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ email: targetEmail, plan }),
                    });
                    const parsed = await safeParseJson(res);
                    const data = parsed.data;
                    if (!res.ok || !parsed.ok || !data) {
                        throw new Error(mapCheckoutError(extractErrorCode(data), res.status));
                    }

                    if (!window.Razorpay) {
                        throw new Error('Payment gateway unavailable. Refresh and try again.');
                    }

                    const subscriptionId = typeof data.subscriptionId === 'string' ? data.subscriptionId : '';
                    const rzp = new window.Razorpay({
                        key: data.keyId,
                        subscription_id: subscriptionId,
                        name: 'WhyKnot',
                        description: plan === 'pro' ? 'Pro Tier (Monthly)' : 'Team Tier (Monthly)',
                        prefill: { email: targetEmail },
                        theme: { color: '#20c5b5' },
                        handler: async (resp: RazorpayHandlerResponse) => {
                            const paymentId = resp.razorpay_payment_id ?? '';
                            pendingVerification = {
                                paymentId,
                                payload: {
                                    email: targetEmail,
                                    plan,
                                    razorpay_subscription_id: resp.razorpay_subscription_id || subscriptionId,
                                    razorpay_payment_id: paymentId,
                                    razorpay_signature: resp.razorpay_signature ?? '',
                                },
                            };
                            await runVerification();
                        },
                        modal: {
                            ondismiss: () => {
                                if (state === 'gateway_open') {
                                    transition('idle');
                                }
                            },
                        },
                    });
                    closeCheckoutModal();
                    transition('gateway_open');
                    rzp.open();
                }
            } catch (err: unknown) {
                const message =
                    err instanceof Error && err.message
                        ? err.message
                        : 'Checkout could not be started. Try again or contact support.';
                transition('error', { errorMessage: message });
                notify(message, 'danger');
            }
        }

        recoveryRetryBtn?.addEventListener('click', () => {
            if (isCheckoutInFlight(state) || !pendingVerification) return;
            void runVerification();
        });

        recoveryCopyBtn?.addEventListener('click', async () => {
            const pid = pendingVerification?.paymentId ?? '';
            if (!pid) return;
            try {
                await navigator.clipboard.writeText(pid);
                if (recoveryCopyLabel) {
                    recoveryCopyLabel.textContent = 'Copied';
                    window.setTimeout(() => {
                        if (recoveryCopyLabel) recoveryCopyLabel.textContent = 'Copy ID';
                    }, 1800);
                }
            } catch {
                notify('Copy failed. Select the payment ID manually.', 'info');
            }
        });

        btn.addEventListener('click', () => {
            if (isCheckoutInFlight(state)) return;
            if (state === 'error' && !pendingVerification) {
                transition('idle');
            }
            const currentEmail = emailInput?.value.trim() ?? '';
            if (!pendingVerification && currentEmail && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(currentEmail)) {
                void startCheckout(currentEmail);
            } else {
                openCheckoutModal();
            }
        });

        form?.addEventListener('submit', (e) => {
            e.preventDefault();
            if (isCheckoutInFlight(state)) return;
            const val = emailInput?.value.trim() ?? '';
            if (!val || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(val)) {
                pendingVerification = null;
                transition('error', { errorMessage: 'Please provide a valid receipt email.' });
                return;
            }
            void startCheckout(val);
        });
    });
}

export function bootCheckoutButtons(): void {
    const run = () => initCheckoutButtons();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', run);
    } else {
        run();
    }
    document.addEventListener('astro:page-load', run);
}
