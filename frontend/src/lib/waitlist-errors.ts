const WAITLIST_ERROR_MESSAGES: Record<string, string> = {
    invalid_email: 'Please enter a valid email address.',
    rate_limited: 'Too many requests right now. Please wait a minute and try again.',
    invalid_timestamp: 'Your request could not be verified. Refresh the page and try again.',
    already_exists: 'You are already on the waitlist.',
    server_error: 'Something went wrong on our side. Please try again in a moment.',
};

export function mapWaitlistError(code?: string | null, status?: number): string {
    const normalized = typeof code === 'string' ? code.trim().toLowerCase() : '';
    if (normalized && normalized in WAITLIST_ERROR_MESSAGES) {
        return WAITLIST_ERROR_MESSAGES[normalized];
    }

    if (status === 429) {
        return WAITLIST_ERROR_MESSAGES.rate_limited;
    }
    if (status === 400) {
        return WAITLIST_ERROR_MESSAGES.invalid_email;
    }
    if (typeof status === 'number' && status >= 500) {
        return WAITLIST_ERROR_MESSAGES.server_error;
    }

    return 'Could not save your spot. Please try again.';
}
