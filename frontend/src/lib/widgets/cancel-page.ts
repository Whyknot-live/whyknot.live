/** /cancel-or-refund/: ask, then confirm from the emailed link (`#token=`). Every line shown comes from the server's answer. */
import { getApiBaseUrl } from '../api-base';

export type Want = 'stop' | 'refund' | 'problem';

export type Sale = {
    order: string;
    name: string;
    price: string;
    /** Missing for an old sale whose date nobody kept. */
    paidAt?: string;
    verdict: 'ok' | 'refunded' | 'late' | 'slot_started' | 'stopped' | 'ended' | 'person';
    refundEnds?: string;
    endsOn?: string;
};

export const day = (at: string): string =>
    new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
export const moment = (at: string): string => `${day(at)}, ${new Date(at).toISOString().slice(11, 16)} UTC`;

/** What pressing confirm would do to this sale, or why it cannot be done. */
export function saleText(want: Want, sale: Sale): string {
    switch (sale.verdict) {
        case 'ok':
            return want === 'stop'
                ? `You are cancelling ${sale.name}. It stays on until ${day(sale.endsOn ?? '')} and you won't be charged again.`
                : `You are asking for a full refund of ${sale.price} for ${sale.name}. Your paid features will stop.`;
        case 'person':
            return `We can see your payment for ${sale.name}, but not its date. Press the button and a person will look at it.`;
        case 'stopped':
            return `${sale.name} is already cancelled. It stays on until ${day(sale.endsOn ?? '')}.`;
        case 'ended':
            return `${sale.name} has already ended. You won't be charged again.`;
        case 'refunded':
            return `Your payment for ${sale.name} was already refunded.`;
        case 'late':
            return `The 14 days for ${sale.name} ended on ${day(sale.refundEnds ?? '')}. If something is wrong with it, go back and report a problem: we will fix it or refund you.`;
        case 'slot_started':
            return `Your ${sale.name} had already started when you asked. If something went wrong with it, go back and report a problem: we will fix it or refund you.`;
    }
}

type Answer = { status: number; data: Record<string, unknown> };

export function initCancelPage(): void {
    const form = document.querySelector<HTMLFormElement>('[data-cancel-form]');
    const panel = document.querySelector<HTMLElement>('[data-cancel-panel]');
    if (!form || !panel || form.dataset.bound) return;
    form.dataset.bound = 'true';
    const support = document.querySelector('[data-cancel-support]')?.textContent ?? '';

    const post = async (path: string, body: unknown): Promise<Answer> => {
        try {
            const res = await fetch(`${getApiBaseUrl()}/api/refunds/${path}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });
            return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
        } catch {
            return { status: 0, data: {} };
        }
    };

    const line = (text: string): HTMLElement => {
        const p = document.createElement('p');
        p.className = 'confirm-body';
        p.textContent = text;
        return p;
    };
    const show = (state: string, title: string, ...content: Array<string | HTMLElement>) => {
        const heading = document.createElement('h2');
        heading.className = 'confirm-title';
        heading.textContent = title;
        panel.dataset.state = state;
        panel.replaceChildren(heading, ...content.map((part) => (typeof part === 'string' ? line(part) : part)));
        panel.hidden = false;
        panel.focus({ preventScroll: true });
        panel.scrollIntoView?.({ block: 'center' });
    };
    const goBack = (): HTMLElement => {
        const link = document.createElement('a');
        link.className = 'btn btn-ghost';
        link.href = '/cancel-or-refund/';
        link.textContent = 'Go back';
        // The same page with another #fragment does not reload by itself.
        link.addEventListener('click', (event) => {
            event.preventDefault();
            history.replaceState(null, '', window.location.pathname);
            panel.hidden = true;
            form.hidden = false;
        });
        return link;
    };
    const failed = (status: number) =>
        status === 429
            ? show('server_error', 'Too many requests today', `The link in an earlier email still works. Or write to ${support}: your time counts from that email.`)
            : show('server_error', 'That did not go through', `Try again in a moment, or write to ${support}.`);

    const ask = async (button: HTMLButtonElement) => {
        const want = button.dataset.want as Want;
        const typed = (name: string) => form.querySelector<HTMLInputElement>(`[name="${name}"]`)?.value.trim() ?? '';
        const email = typed('email');
        const message = form.querySelector<HTMLTextAreaElement>('textarea');
        // Only a report needs words, so the box is required for that button alone.
        if (message) message.required = want === 'problem';
        if (!form.reportValidity()) return;
        const buttons = form.querySelectorAll<HTMLButtonElement>('[data-want]');
        buttons.forEach((one) => { one.disabled = true; });
        const { status, data } = await post('ask', {
            email,
            want,
            order: typed('order'),
            message: want === 'problem' ? typed('message') : '',
        });
        buttons.forEach((one) => { one.disabled = false; });
        if (status === 400) return show('invalid', 'Check the form', 'We need a valid email address.');
        if (data.ok !== true) return failed(status);
        const when = moment(String(data.askedAt));
        const reference = `Reference: ${String(data.reference)}.`;
        form.hidden = true;
        if (data.mailed !== true) {
            return show('server_error', 'We have your request, but our email did not leave', `It counts from ${when}. Write to ${support} and give this reference, and a person will finish it.`, reference, goBack());
        }
        if (want === 'problem') {
            return show('confirmed', 'We got your report', `Your ticket number is ${String(data.reference)}. We confirm it within 48 hours and settle it within one month. A link to your copy is in your email.`, goBack());
        }
        return show('confirmed', 'Now open the email we sent', `Press the link in it to confirm. It went to ${email} and works for 7 days.`, `Your request counts from ${when}.`, reference, goBack());
    };
    form.addEventListener('submit', (event) => event.preventDefault());
    form.querySelectorAll<HTMLButtonElement>('[data-want]').forEach((button) => {
        button.addEventListener('click', () => void ask(button));
    });

    const confirm = async (token: string, want: Want, sale: Sale, button: HTMLButtonElement) => {
        panel.querySelectorAll('button').forEach((one) => { one.disabled = true; });
        button.textContent = 'One moment…';
        const { status, data } = await post('confirm', { token, order: sale.order });
        const reference = `Reference: ${String(data.reference)}.`;
        if (data.state === 'done') return show('confirmed', 'Done', 'We emailed you a receipt with the date and time.', reference);
        if (data.state === 'sent') return show('confirmed', 'Your refund is on its way', 'The payment company is sending it. We will email you when it is finished, usually within 7 working days.', reference);
        if (data.state === 'waiting') return show('already', 'We have your request', 'It is recorded with the time you asked. We will email you when it is finished; a refund is sent within 7 working days.', reference);
        if (status === 409 || status === 401) return look(token);
        return show('server_error', 'That did not go through', `Open the link in the email again in a few minutes. Your request keeps its time. Or write to ${support}.`);
    };

    const look = async (token: string): Promise<void> => {
        form.hidden = true;
        const { status, data } = await post('look', { token });
        if (status === 401) return show('invalid', 'This link no longer works', 'Links work for 7 days. Go back and ask again.', goBack());
        if (status !== 200) return show('server_error', 'We could not open your request', `Open the link again in a moment, or write to ${support}.`);
        const want = data.want as Want;
        const asked = `You asked on ${moment(String(data.askedAt))}. That is the time that counts.`;
        if (want === 'problem') return show('confirmed', `Your report ${String(data.reference)}`, `Sent on ${moment(String(data.askedAt))}.`, String(data.message), goBack());
        const sales = data.purchases as Sale[];
        if (!sales.length) {
            return show('missing', want === 'stop' ? 'No plan found' : 'No payment found', 'Nothing was paid with this email address. If you used another one, go back and enter that.', goBack());
        }
        return show('confirm', want === 'stop' ? 'Cancel your plan' : 'Get your refund', asked, ...sales.map((sale) => {
            const item = document.createElement('div');
            item.className = 'cancel-sale';
            item.append(line(saleText(want, sale)));
            const facts = document.createElement('p');
            facts.className = 'field-hint';
            facts.textContent = `${sale.paidAt ? `Paid on ${day(sale.paidAt)}. ` : ''}Order ${sale.order}.`;
            item.append(facts);
            if (sale.verdict === 'ok' || sale.verdict === 'person') {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'btn';
                button.textContent = want === 'stop' ? 'Confirm cancellation' : 'Confirm withdrawal';
                button.addEventListener('click', () => void confirm(token, want, sale, button));
                item.append(button);
            }
            return item;
        }), goBack());
    };

    const open = () => {
        const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
        if (token) void look(token);
    };
    window.addEventListener('hashchange', open);
    open();
}
