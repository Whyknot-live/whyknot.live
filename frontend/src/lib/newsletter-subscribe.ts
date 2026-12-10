/**
 * The words the signup form shows once the API accepts an address.
 *
 * The route now reports whether the confirmation email actually left (`emailSent`), because the
 * form used to promise "check your inbox" even when email was disabled or the provider refused — a
 * delivery the reader would wait for and never get. Two honest answers, nothing in between.
 *
 * The unsent case says the list entry is not active, not "try again": the first mail did not leave,
 * so promising an inbox would promise a mail that cannot arrive. (A second submit for a still-pending
 * row now resends it; a 409 means the row is already confirmed or unsubscribed.)
 */
export function subscribeSuccessMessage(emailSent: boolean): string {
    return emailSent
        ? 'Check your inbox to confirm. See you Sunday.'
        : 'You are on the list. The confirmation email did not send, so the subscription is not active yet.';
}
