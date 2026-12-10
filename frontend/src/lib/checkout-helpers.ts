export type CheckoutState = 'idle' | 'creating_order' | 'gateway_open' | 'verifying' | 'error';

export type CheckoutPlan = 'verified' | 'pro' | 'team';

export type PaymentResultPlan = 'verified' | 'pro' | 'team' | 'sponsor';

export type PaymentFailureReason = 'cancelled' | 'verify' | 'network';

export interface ParsedJsonResult {
    ok: boolean;
    data: Record<string, unknown> | null;
}

export interface SupportLinkParams {
    topic?: string;
    paymentId?: string;
    plan?: string;
    slot?: string;
}

export interface ContactContext {
    topic: string;
    paymentId: string;
    plan: string;
    slot: string;
    hasContext: boolean;
    contextBadge: string;
    contextSummary: string;
    subject: string;
    body: string;
    mailtoHref: string;
}

export interface NextStepCard {
    title: string;
    description: string;
    href: string;
}

export interface SuccessPageContent {
    planKey: PaymentResultPlan | null;
    planLabel: string;
    eyebrow: string;
    title: string;
    description: string;
    nextSteps: NextStepCard[];
}

export interface FailurePageContent {
    reason: PaymentFailureReason;
    eyebrow: string;
    title: string;
    description: string;
    paymentId: string;
    supportHref: string;
    showPaymentId: boolean;
}

const KNOWN_ERROR_COPY: Record<string, string> = {
    payments_not_configured: 'Checkout is not active yet. Join the loop for launch access.',
    subscription_plan_not_configured: 'Monthly subscriptions are not open yet. Join the loop for priority access.',
    invalid_request: 'Check your details and try again.',
    invalid_signature: 'We could not verify the payment signature. Keep your payment ID and retry or contact support.',
    amount_mismatch: 'The payment amount did not match the plan total. Contact support with your payment ID.',
    server_error: 'Our payment service hit a temporary error. Wait a moment and try again.',
    slot_taken: 'That date is already booked. Pick another available day.',
    slot_pending: 'That date is currently held by another checkout. Try again in a few minutes.',
    invalid_date: 'That date is outside the 30-day booking window. Pick an available day.',
};

export function isCheckoutInFlight(state: CheckoutState): boolean {
    return state === 'creating_order' || state === 'gateway_open' || state === 'verifying';
}

export async function safeParseJson(res: Response): Promise<ParsedJsonResult> {
    try {
        const text = await res.text();
        if (!text.trim()) {
            return { ok: false, data: null };
        }
        const parsed: unknown = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return { ok: true, data: parsed as Record<string, unknown> };
        }
        return { ok: false, data: null };
    } catch {
        return { ok: false, data: null };
    }
}

export function mapCheckoutError(code?: string | null, status?: number): string {
    const normalized = typeof code === 'string' ? code.trim() : '';
    if (normalized && KNOWN_ERROR_COPY[normalized]) {
        return KNOWN_ERROR_COPY[normalized];
    }
    if (typeof status === 'number' && status >= 500) {
        return 'Our payment service did not respond as expected. Wait a moment and try again.';
    }
    return 'Checkout could not be completed. Try again or contact support.';
}

export function extractErrorCode(data: Record<string, unknown> | null): string | null {
    if (!data) return null;
    return typeof data.error === 'string' ? data.error : null;
}

export function buildSupportContactUrl(params: SupportLinkParams): string {
    const search = new URLSearchParams();
    if (params.topic) search.set('topic', params.topic);
    if (params.paymentId) search.set('payment_id', params.paymentId);
    if (params.plan) search.set('plan', params.plan);
    if (params.slot) search.set('slot', params.slot);
    const qs = search.toString();
    return qs ? `/contact?${qs}` : '/contact';
}

export function resolveContactContext(searchParams: URLSearchParams): ContactContext {
    const topic = (searchParams.get('topic') ?? '').trim().toLowerCase();
    const paymentId = (searchParams.get('payment_id') ?? '').trim();
    const plan = (searchParams.get('plan') ?? '').trim().toLowerCase();
    const slot = (searchParams.get('slot') ?? '').trim().toLowerCase();

    let contextBadge = 'General support';
    let contextSummary = 'Reach the WhyKnot team directly by email for account, listing, or billing questions.';
    let subject = 'WhyKnot support inquiry';
    let bodyLines = ['Hi WhyKnot team,', '', 'Details:'];

    if (topic === 'payment-verify') {
        contextBadge = 'Payment verification';
        contextSummary = paymentId
            ? `Include payment ID ${paymentId} so we can verify your charge and activate your entitlement.`
            : 'Share your Razorpay payment ID and receipt email so we can verify your charge and activate your entitlement.';
        subject = paymentId
            ? `WhyKnot payment verification (${paymentId})`
            : 'WhyKnot payment verification support';
        bodyLines = [
            'Hi WhyKnot team,',
            '',
            'I completed checkout and need help verifying my payment.',
            `Payment ID: ${paymentId || '[paste your Razorpay payment ID]'}`,
            ...(plan ? [`Plan: ${plan}`] : []),
            'Receipt email: [your receipt email]',
        ];
    } else if (topic === 'pinned-week') {
        contextBadge = 'Sponsored placement';
        contextSummary = 'Ask about a 7-day Pinned Week slot. Include your listed launch URL and preferred start date.';
        subject = 'WhyKnot Pinned Week sponsorship inquiry';
        bodyLines = [
            'Hi WhyKnot team,',
            '',
            'I would like to book a Pinned Week sponsored slot.',
            'Launch URL: [your WhyKnot launch URL]',
            'Preferred week starting: [YYYY-MM-DD]',
            'Receipt email: [your email]',
        ];
    } else if (topic === 'payment-help') {
        contextBadge = 'Checkout help';
        contextSummary = 'Tell us which plan you tried to purchase and what happened during checkout.';
        subject = plan ? `WhyKnot checkout help (${plan})` : 'WhyKnot checkout help';
        bodyLines = [
            'Hi WhyKnot team,',
            '',
            'I need help with WhyKnot checkout.',
            ...(plan ? [`Plan: ${plan}`] : []),
            ...(paymentId ? [`Payment ID: ${paymentId}`] : []),
            'Details:',
        ];
    }

    const body = bodyLines.join('\n');
    const mailtoHref = `mailto:hello@whyknot.live?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    const hasContext = Boolean(topic || paymentId || plan || slot);

    return {
        topic,
        paymentId,
        plan,
        slot,
        hasContext,
        contextBadge,
        contextSummary,
        subject,
        body,
        mailtoHref,
    };
}

export function resolveSuccessContent(planParam: string | null): SuccessPageContent {
    const normalized = (planParam ?? '').trim().toLowerCase();

    if (normalized === 'verified') {
        return {
            planKey: 'verified',
            planLabel: 'Verified (one-time)',
            eyebrow: 'Payment confirmed',
            title: 'Verified entitlement active.',
            description: 'Plan: Verified (one-time). Your GST receipt has been sent by email. Claim your domain profile or submit your next launch.',
            nextSteps: [
                {
                    title: 'Claim your profile',
                    description: 'Verify domain ownership with DNS, file, or meta tag.',
                    href: '/maker/claim',
                },
                {
                    title: 'Submit a launch',
                    description: 'Pick a launch slot and publish your maker record.',
                    href: '/submit',
                },
            ],
        };
    }

    if (normalized === 'pro') {
        return {
            planKey: 'pro',
            planLabel: 'Pro (monthly)',
            eyebrow: 'Subscription confirmed',
            title: 'Pro tier active.',
            description: 'Plan: Pro (monthly). Your receipt has been sent by email. Your maker analytics, alerts, and priority review queue are ready.',
            nextSteps: [
                {
                    title: 'Claim your profile',
                    description: 'Connect your domain to unlock full maker analytics.',
                    href: '/maker/claim',
                },
                {
                    title: 'Submit a launch',
                    description: 'Enter the priority review queue for your next release.',
                    href: '/submit',
                },
                {
                    title: 'Run a site scan',
                    description: 'Inspect live performance and technical signals in the screener.',
                    href: '/screener',
                },
            ],
        };
    }

    if (normalized === 'team') {
        return {
            planKey: 'team',
            planLabel: 'Team (monthly)',
            eyebrow: 'Subscription confirmed',
            title: 'Team tier active.',
            description: 'Plan: Team (monthly). Your receipt has been sent by email. Portfolio seats, priority review, and API access are ready.',
            nextSteps: [
                {
                    title: 'Claim your domains',
                    description: 'Verify each product domain across your portfolio.',
                    href: '/maker/claim',
                },
                {
                    title: 'Submit a launch',
                    description: 'Queue your next release with priority screening.',
                    href: '/submit',
                },
                {
                    title: 'Review methodology',
                    description: 'Read how scoring, provenance, and data exports work.',
                    href: '/legal/methodology',
                },
            ],
        };
    }

    if (normalized === 'sponsor') {
        return {
            planKey: 'sponsor',
            planLabel: 'Sponsored slot',
            eyebrow: 'Booking confirmed',
            title: 'Sponsored slot reserved.',
            description: 'Plan: Sponsored slot. Your Razorpay GST receipt has been sent by email. Placement runs on your booked date, clearly labeled Sponsored.',
            nextSteps: [
                {
                    title: 'Sponsored rules and metrics',
                    description: 'See how sponsored slots stay separate from ranking inputs.',
                    href: '/legal/methodology#sponsored-metrics',
                },
                {
                    title: 'Book another slot',
                    description: 'Check open Launch Boost and Newsletter dates.',
                    href: '/sponsor#book',
                },
            ],
        };
    }

    return {
        planKey: null,
        planLabel: 'WhyKnot plan',
        eyebrow: 'Payment confirmed',
        title: 'Payment recorded.',
        description: 'Your receipt has been sent by email. Continue to your maker profile or submit a launch.',
        nextSteps: [
            {
                title: 'Claim your profile',
                description: 'Verify domain ownership with DNS, file, or meta tag.',
                href: '/maker/claim',
            },
            {
                title: 'Submit a launch',
                description: 'Pick a slot and add your maker story.',
                href: '/submit',
            },
        ],
    };
}

export function resolveFailureContent(
    reasonParam: string | null,
    paymentIdParam: string | null,
    planParam: string | null
): FailurePageContent {
    const normalizedReason = (reasonParam ?? '').trim().toLowerCase();
    const paymentId = (paymentIdParam ?? '').trim();
    const plan = (planParam ?? '').trim().toLowerCase();

    if (normalizedReason === 'verify') {
        return {
            reason: 'verify',
            eyebrow: 'Verification pending',
            title: 'Payment received. Verification pending.',
            description: 'We could not confirm the payment signature yet. Do not pay a second time. Contact support with your payment ID so we can verify and activate your entitlement.',
            paymentId,
            supportHref: buildSupportContactUrl({ topic: 'payment-verify', paymentId, plan }),
            showPaymentId: Boolean(paymentId),
        };
    }

    if (normalizedReason === 'network') {
        return {
            reason: 'network',
            eyebrow: 'Connection interrupted',
            title: 'Verification interrupted by a network error.',
            description: 'Your payment may have succeeded, but the connection dropped before confirmation finished. Share your payment ID with support if your entitlement is not active.',
            paymentId,
            supportHref: buildSupportContactUrl({ topic: 'payment-verify', paymentId, plan }),
            showPaymentId: Boolean(paymentId),
        };
    }

    return {
        reason: 'cancelled',
        eyebrow: 'Payment not completed',
        title: 'No charge made.',
        description: 'Checkout was closed before completion. No charge was made to your account.',
        paymentId: '',
        supportHref: buildSupportContactUrl({ topic: 'payment-help', plan }),
        showPaymentId: false,
    };
}
