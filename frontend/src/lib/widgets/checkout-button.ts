import { getApiBaseUrl } from '../api-base';
import {
    closeModalById,
    initModalController,
    onPageReady,
    openModalById,
    type WhyKnotModalApi,
} from '../overlay-lifecycle';

export type { WhyKnotModalApi };

export interface RazorpayInstance {
    open: () => void;
}

declare global {
    interface Window {
        Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
        WhyKnotToast?: { show: (message: string, tone?: string) => void };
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

    initModalController();

    document.querySelectorAll('[id^="rzp-btn-"]:not([data-rzp-bound])').forEach((button) => {
        button.setAttribute('data-rzp-bound', 'true');
        const btn = button as HTMLButtonElement;
        const plan = btn.getAttribute('data-plan') || 'verified';
        const modalId = btn.id.replace('rzp-btn-', 'rzp-modal-');
        const dialog = document.getElementById(modalId) as HTMLElement | null;
        const form = document.getElementById(`${modalId}-form`) as HTMLFormElement | null;
        const emailInput = document.getElementById(
            modalId.replace('rzp-modal-', 'rzp-email-')
        ) as HTMLInputElement | null;
        const errorDiv = document.getElementById(`${modalId}-error`);
        const root = dialog?.closest('[data-modal-root]') as HTMLElement | null;

        /* Custom-dialog open/close through the shared modal controller so
           trigger, focus, Escape, overlay, and scroll-lock stay in one
           contract. The plan button keeps its prefill branch (valid email
           goes straight to checkout), so it must not use data-modal-open. */
        function openCheckoutModal(): void {
            if (window.WhyKnotModal) {
                window.WhyKnotModal.open(modalId, btn);
            } else {
                openModalById(modalId, btn);
            }
            if (
                emailInput &&
                document.activeElement !== emailInput &&
                root?.getAttribute('data-modal-state') === 'open'
            ) {
                emailInput.focus({ preventScroll: true });
            }
        }

        function closeCheckoutModal(): void {
            if (window.WhyKnotModal) {
                window.WhyKnotModal.close(modalId);
            } else {
                closeModalById(modalId);
            }
        }

        async function startCheckout(targetEmail: string): Promise<void> {
            btn.disabled = true;
            const orig = btn.textContent;
            btn.textContent = 'Initializing checkout…';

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
                        },
                        modal: {
                            ondismiss: () => {
                                btn.disabled = false;
                                btn.textContent = orig;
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
                                btn.disabled = false;
                                btn.textContent = orig;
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
                btn.disabled = false;
                btn.textContent = orig;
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
    onPageReady(() => initCheckoutButtons());
}
