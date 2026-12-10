export type NewsletterConfirmState =
    | 'verifying'
    | 'confirmed'
    | 'already-confirmed'
    | 'missing-token'
    | 'invalid-token'
    | 'server-error'
    | 'network-error';

export interface NewsletterConfirmResponse {
    ok?: boolean;
    already?: boolean;
    error?: string;
}

export interface ConfirmStateCopy {
    state: NewsletterConfirmState;
    heading: string;
    body: string;
    note?: string;
    showSuccessActions: boolean;
    showRecoveryForm: boolean;
    showRetry: boolean;
}

export function extractConfirmToken(search: string): string {
    const params = new URLSearchParams(search);
    return (params.get('token') ?? '').trim();
}

export function buildConfirmEndpointUrl(apiBaseUrl: string, token: string): string {
    const normalizedBase = apiBaseUrl.replace(/\/+$/, '');
    return `${normalizedBase}/api/newsletter/confirm?token=${encodeURIComponent(token)}`;
}

export function classifyConfirmResponse(
    status: number,
    payload: NewsletterConfirmResponse | null,
): NewsletterConfirmState {
    if (status >= 200 && status < 300 && payload?.ok === true) {
        return payload.already === true ? 'already-confirmed' : 'confirmed';
    }
    if (status === 400 && payload?.error === 'missing_token') {
        return 'missing-token';
    }
    if (status === 400 || status === 404) {
        return 'invalid-token';
    }
    return 'server-error';
}

export function getConfirmStateCopy(state: NewsletterConfirmState): ConfirmStateCopy {
    switch (state) {
        case 'verifying':
            return {
                state,
                heading: 'Verifying subscription',
                body: 'Checking your confirmation link for the Sunday 5-3-1 roundup.',
                showSuccessActions: false,
                showRecoveryForm: false,
                showRetry: false,
            };
        case 'confirmed':
            return {
                state,
                heading: 'Subscription confirmed',
                body: 'Your email is verified for the Sunday 5-3-1 roundup. Five rising sites, three editor deals, and one underdog arrive every week.',
                note: 'See you Sunday.',
                showSuccessActions: true,
                showRecoveryForm: false,
                showRetry: false,
            };
        case 'already-confirmed':
            return {
                state,
                heading: 'Already confirmed',
                body: 'This email is already verified for the Sunday 5-3-1 roundup. Five rising sites, three editor deals, and one underdog arrive every week.',
                note: 'See you Sunday.',
                showSuccessActions: true,
                showRecoveryForm: false,
                showRetry: false,
            };
        case 'missing-token':
            return {
                state,
                heading: 'Link could not be verified',
                body: 'This confirmation link is missing its verification token. Enter your email below to request a new confirmation email.',
                showSuccessActions: false,
                showRecoveryForm: true,
                showRetry: false,
            };
        case 'invalid-token':
            return {
                state,
                heading: 'Link could not be verified',
                body: 'This confirmation link is invalid or has expired. Enter your email below to request a new confirmation email.',
                showSuccessActions: false,
                showRecoveryForm: true,
                showRetry: false,
            };
        case 'server-error':
            return {
                state,
                heading: 'Confirmation unavailable',
                body: 'The confirmation server returned an error. Wait a moment and try again.',
                showSuccessActions: false,
                showRecoveryForm: false,
                showRetry: true,
            };
        case 'network-error':
            return {
                state,
                heading: 'Confirmation unavailable',
                body: 'Could not reach the confirmation server. Check your connection and try again.',
                showSuccessActions: false,
                showRecoveryForm: false,
                showRetry: true,
            };
    }
}
