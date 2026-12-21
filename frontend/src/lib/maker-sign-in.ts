/**
 * /account/signin — ask for a link, then trade the link for a sign-in.
 * Every outcome is read from the API answer, so the page never says "signed in" or "sent" on
 * its own word.
 */
import type { MakerSignIn } from './maker-session';

export interface SignInCopy {
    title: string;
    body: string;
}

export type LinkState = 'sent' | 'not_sent' | 'handle_required' | 'handle_taken' | 'invalid' | 'wait' | 'failed';

export const LINK_COPY: Record<LinkState, SignInCopy> = {
    sent: { title: 'Check your email', body: 'The link works once and lasts 15 minutes.' },
    not_sent: { title: 'The email did not leave', body: 'Sign-in mail is not going out right now. Try again later.' },
    handle_required: { title: 'Name your handle', body: 'A first sign-in needs the handle you submit under.' },
    handle_taken: {
        title: 'That handle is taken',
        body: 'If it is yours, sign in from the browser that submitted your first listing, or write to us.',
    },
    invalid: { title: 'Check the form', body: 'A valid email, and a handle of letters, numbers, - or _.' },
    wait: { title: 'Wait a minute', body: 'One link each minute. Try again shortly.' },
    failed: { title: 'Nothing was sent', body: 'The service did not answer. Try again in a moment.' },
};

export interface SignInDeps {
    apiBase: string;
    fetchImpl?: typeof fetch;
}

async function post(path: string, payload: unknown, deps: SignInDeps) {
    const res = await (deps.fetchImpl ?? fetch)(`${deps.apiBase.replace(/\/+$/, '')}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
        ok?: unknown;
        error?: unknown;
        emailSent?: unknown;
        token?: unknown;
        maker?: { makerHandle?: unknown };
    };
    return { status: res.status, data };
}

export async function requestSignInLink(
    input: { email: string; makerHandle: string; listingKeys: string[] },
    deps: SignInDeps,
): Promise<LinkState> {
    const makerHandle = input.makerHandle.trim().replace(/^@+/, '');
    try {
        const { status, data } = await post(
            '/api/auth/maker/request',
            { email: input.email.trim(), listingKeys: input.listingKeys, ...(makerHandle ? { makerHandle } : {}) },
            deps,
        );
        if (data.ok === true) return data.emailSent === true ? 'sent' : 'not_sent';
        if (data.error === 'handle_required' || data.error === 'handle_taken') return data.error;
        if (status === 429) return 'wait';
        return status === 400 ? 'invalid' : 'failed';
    } catch {
        return 'failed';
    }
}

/** The link's token travels in the fragment, so it is never sent to a server in a URL. */
export function readSignInToken(hash: string): string | null {
    const token = new URLSearchParams(hash.replace(/^#/, '')).get('token')?.trim() ?? '';
    return token.length > 0 ? token : null;
}

export type VerifyOutcome = { kind: 'signed_in'; signIn: MakerSignIn } | { kind: 'refused' | 'failed' };

export async function verifySignInLink(token: string, deps: SignInDeps): Promise<VerifyOutcome> {
    try {
        const { status, data } = await post('/api/auth/maker/verify', { token }, deps);
        if (data.ok === true && typeof data.token === 'string') {
            const handle = typeof data.maker?.makerHandle === 'string' ? data.maker.makerHandle : '';
            return { kind: 'signed_in', signIn: { token: data.token, handle } };
        }
        return { kind: status === 400 || status === 401 || status === 409 ? 'refused' : 'failed' };
    } catch {
        return { kind: 'failed' };
    }
}
