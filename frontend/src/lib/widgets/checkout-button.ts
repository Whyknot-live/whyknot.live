import { getApiBaseUrl } from '../api-base';
import { setButtonLoading } from '../form-async-state';

export interface RazorpayInstance {
    open: () => void;
}

export interface WhyKnotModalApi {
    open: (panelId: string, trigger?: Element | null) => void;
    close: (panelId: string) => void;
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
        s.onerror = () => reject(new Error('Failed to load Razorpay SDK'));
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
    const navigate = options.navigate ?? ((url: string) => {
        window.location.href = url;
    });

    document.querySelectorAll('[id^="rzp-btn-"]:not([data-rzp-bound])').forEach((button) => {
        button.setAttribute('data-rzp-bound', 'true');
        const btn = button as HTMLButtonElement;
        const plan = btn.getAttribute('data-plan') || 'verified';
        const modalId = btn.id.replace('rzp-btn-', 'rzp-modal-');
        const dialog = document.getElementById(modalId) as HTMLElement | null;
        const form = document.getElementById(`${modalId}-form`) as HTMLFormElement | null;
        const modalSubmitBtn = document.getElementById(`${modalId}-submit`) as HTMLButtonElement | null;
        const emailInput = document.getElementById(
            modalId.replace('rzp-modal-', 'rzp-email-')
        ) as HTMLInputElement | null;
        const errorDiv = document.getElementById(`${modalId}-error`);
        const root = dialog?.closest('[data-modal-root]') as HTMLElement | null;

        function setCheckoutLoading(loading: boolean): void {
            setButtonLoading(btn, loading, 'Initializing checkout…');
            setButtonLoading(modalSubmitBtn, loading, 'Initializing checkout…');
        }

        function openCheckoutModal(): void {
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
            (emailInput ?? dialog)?.focus({ preventScroll: true });
        }

        function closeCheckoutModal(): void {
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

        /* Fallback wiring only when the shared controller is absent; the
           shared data-wired guard keeps Modal.astro from double-wiring. */
        if (!window.WhyKnotModal && root && !root.hasAttribute('data-wired')) {
            root.setAttribute('data-wired', 'true');
            root.querySelector('[data-modal-overlay]')?.addEventListener('click', closeCheckoutModal);
            root.querySelectorAll('[data-modal-close], [data-dialog-cancel]').forEach((el) => {
                el.addEventListener('click', closeCheckoutModal);
            });
            root.addEventListener('keydown', (event) => {
                const keyEvent = event as KeyboardEvent;
                if (keyEvent.key === 'Escape') {
                    closeCheckoutModal();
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

        async function startCheckout(targetEmail: string): Promise<void> {
            setCheckoutLoading(true);

            try {
                const apiBase = getApiBaseUrl();
                await loadRazorpay();

                if (plan === 'verified') {
                    const res = await fetch(`${apiBase}/api/payments/create-order`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ email: targetEmail, plan: 'verified' }),
                    });
                    const data = (await res.json()) as Record<string, unknown>;
                    if (!res.ok) throw new Error(String(data.error ?? 'Order initiation failed'));

                    if (!window.Razorpay) throw new Error('Payment gateway unavailable');
                    const rzp = new window.Razorpay({
                        key: data.keyId,
                        amount: data.amount,
                        currency: data.currency,
                        order_id: data.orderId,
                        name: 'WhyKnot',
                        description: 'Verified Domain Registry (one-time)',
                        prefill: { email: targetEmail },
                        theme: { color: '#20c5b5' },
                        handler: async (resp: Record<string, string>) => {
                            try {
                                const v = await fetch(`${apiBase}/api/payments/verify`, {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({
                                        email: targetEmail,
                                        plan: 'verified',
                                        razorpay_order_id: resp.razorpay_order_id,
                                        razorpay_payment_id: resp.razorpay_payment_id,
                                        razorpay_signature: resp.razorpay_signature,
                                    }),
                                });
                                if (v.ok) navigate('/payment/success?plan=verified');
                                else navigate('/payment/failure?reason=verify');
                            } catch (verifyErr) {
                                console.error('Payment verification error:', verifyErr);
                                const verifyMessage = 'Payment verification could not reach the server. Check your connection or contact support with your receipt email.';
                                if (errorDiv) {
                                    errorDiv.textContent = verifyMessage;
                                    errorDiv.style.display = 'block';
                                }
                                notify(verifyMessage, 'danger');
                                setCheckoutLoading(false);
                                openCheckoutModal();
                            }
                        },
                        modal: {
                            ondismiss: () => {
                                setCheckoutLoading(false);
                            },
                        },
                    });
                    closeCheckoutModal();
                    rzp.open();
                } else {
                    const res = await fetch(`${apiBase}/api/payments/create-subscription`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ email: targetEmail, plan }),
                    });
                    const data = (await res.json()) as Record<string, unknown>;
                    if (!res.ok) {
                        if (data.error === 'subscription_plan_not_configured') {
                            throw new Error('Subscriptions open soon. Join the loop for priority access.');
                        }
                        throw new Error(String(data.error ?? 'Subscription initiation failed'));
                    }

                    if (!window.Razorpay) throw new Error('Payment gateway unavailable');
                    const rzp = new window.Razorpay({
                        key: data.keyId,
                        subscription_id: data.subscriptionId,
                        name: 'WhyKnot',
                        description: plan === 'pro' ? 'Pro Tier (Monthly)' : 'Team Tier (Monthly)',
                        prefill: { email: targetEmail },
                        theme: { color: '#20c5b5' },
                        handler: () => {
                            navigate(`/payment/success?plan=${plan}`);
                        },
                        modal: {
                            ondismiss: () => {
                                setCheckoutLoading(false);
                            },
                        },
                    });
                    closeCheckoutModal();
                    rzp.open();
                }
            } catch (err: unknown) {
                const message = err instanceof Error ? err.message : 'Checkout failed';
                if (errorDiv) {
                    errorDiv.textContent = message;
                    errorDiv.style.display = 'block';
                }
                notify(message, 'danger');
                setCheckoutLoading(false);
            }
        }

        btn.addEventListener('click', () => {
            const currentEmail = emailInput?.value.trim() ?? '';
            if (currentEmail && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(currentEmail)) {
                void startCheckout(currentEmail);
            } else {
                openCheckoutModal();
            }
        });

        form?.addEventListener('submit', (e) => {
            e.preventDefault();
            const val = emailInput?.value.trim() ?? '';
            if (!val || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(val)) {
                if (errorDiv) {
                    errorDiv.textContent = 'Please provide a valid receipt email.';
                    errorDiv.style.display = 'block';
                }
                return;
            }
            if (errorDiv) errorDiv.style.display = 'none';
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
