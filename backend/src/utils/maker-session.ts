import { sign, verify } from 'hono/jwt'

// Listing edit tokens are minted at `POST /api/submit` for unauthenticated
// callers so they can edit their own queued pitch (`GET/PATCH /api/submissions/:slug`).
// They carry a dedicated audience and scope so they can NEVER be replayed as an
// authenticated maker identity on community routes (reviews, votes, comments) or
// on admin routes.
export const SUBMISSION_EDIT_AUDIENCE = 'whyknot-submission-edit'
export const SUBMISSION_EDIT_SCOPE = 'submission_edit'

// Backwards-compatible alias for the listing edit token audience.
export const MAKER_SESSION_AUDIENCE = SUBMISSION_EDIT_AUDIENCE

// Authenticated maker sessions are minted ONLY after verifying handle ownership
// (e.g. email magic-link verification backed by the unique `makers` collection).
// Community routes (reviews, votes, comments) accept only this audience + scope.
export const MAKER_AUTH_AUDIENCE = 'whyknot-maker-auth'
export const MAKER_AUTH_SCOPE = 'maker_auth'

// 30 days: long enough to fix a listing after its launch, short enough that a
// leaked token stops being useful quickly.
export const MAKER_SESSION_TTL_SECONDS = 60 * 60 * 24 * 30
export const MAKER_AUTH_TTL_SECONDS = 60 * 60 * 24 * 30

export type MakerSession = {
    slug: string
    makerHandle: string
}

export type MakerAuthSession = {
    makerId: string
    makerHandle: string
    email: string
}

export async function signMakerSession(session: MakerSession, secret: string): Promise<string> {
    return sign(
        {
            aud: SUBMISSION_EDIT_AUDIENCE,
            scope: SUBMISSION_EDIT_SCOPE,
            slug: session.slug,
            makerHandle: session.makerHandle,
            exp: Math.floor(Date.now() / 1000) + MAKER_SESSION_TTL_SECONDS,
        },
        secret
    )
}

export async function verifyMakerSession(
    token: string,
    secret: string
): Promise<MakerSession | null> {
    try {
        // The audience is checked by the verifier itself: a token minted for
        // another audience (admin or authenticated maker auth) is rejected here.
        const payload = await verify(token, secret, { alg: 'HS256', aud: SUBMISSION_EDIT_AUDIENCE })
        if (payload.scope !== SUBMISSION_EDIT_SCOPE) return null
        const slug = typeof payload.slug === 'string' ? payload.slug : ''
        const makerHandle = typeof payload.makerHandle === 'string' ? payload.makerHandle : ''
        if (!slug || !makerHandle) return null
        return { slug, makerHandle }
    } catch {
        return null
    }
}

export async function signMakerAuthSession(
    session: MakerAuthSession,
    secret: string
): Promise<string> {
    return sign(
        {
            aud: MAKER_AUTH_AUDIENCE,
            scope: MAKER_AUTH_SCOPE,
            sub: session.makerId,
            makerId: session.makerId,
            makerHandle: session.makerHandle,
            email: session.email,
            exp: Math.floor(Date.now() / 1000) + MAKER_AUTH_TTL_SECONDS,
        },
        secret
    )
}

export async function verifyMakerAuthSession(
    token: string,
    secret: string
): Promise<MakerAuthSession | null> {
    try {
        // Fail closed: require both the authenticated maker audience and explicit scope.
        // Any listing edit token (`whyknot-submission-edit`) or admin token is rejected.
        const payload = await verify(token, secret, { alg: 'HS256', aud: MAKER_AUTH_AUDIENCE })
        if (payload.scope !== MAKER_AUTH_SCOPE) return null
        const makerId = typeof payload.makerId === 'string' ? payload.makerId : ''
        const makerHandle = typeof payload.makerHandle === 'string' ? payload.makerHandle : ''
        const email = typeof payload.email === 'string' ? payload.email : ''
        if (!makerId || !makerHandle || !email) return null
        return { makerId, makerHandle, email }
    } catch {
        return null
    }
}
