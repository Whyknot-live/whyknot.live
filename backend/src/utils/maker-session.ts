import { sign, verify } from 'hono/jwt'

// Two credentials, told apart by their audience claim:
// - the listing key, minted at submit, edits exactly one submission (slug + maker handle);
// - the maker sign-in, minted after an email link, is who votes, reviews and comments.
// Neither is accepted where the other belongs, and an admin token is neither.
export const MAKER_SESSION_AUDIENCE = 'whyknot-maker'

// 30 days: long enough to fix a listing after its launch, short enough that a
// leaked token stops being useful quickly.
export const MAKER_SESSION_TTL_SECONDS = 60 * 60 * 24 * 30

export type MakerSession = {
    slug: string
    makerHandle: string
}

export async function signMakerSession(session: MakerSession, secret: string): Promise<string> {
    return sign(
        {
            aud: MAKER_SESSION_AUDIENCE,
            slug: session.slug,
            makerHandle: session.makerHandle,
            exp: Math.floor(Date.now() / 1000) + MAKER_SESSION_TTL_SECONDS,
        },
        secret
    )
}

export async function verifyMakerSession(
    token: string,
    secret: string,
    options: { exp?: boolean } = {}
): Promise<MakerSession | null> {
    try {
        // The audience is checked by the verifier itself: a token minted for
        // another audience (the admin cookie, for one) is rejected here.
        const payload = await verify(token, secret, { alg: 'HS256', aud: MAKER_SESSION_AUDIENCE, ...options })
        const slug = typeof payload.slug === 'string' ? payload.slug : ''
        const makerHandle = typeof payload.makerHandle === 'string' ? payload.makerHandle : ''
        if (!slug || !makerHandle) return null
        return { slug, makerHandle }
    } catch {
        return null
    }
}

export const MAKER_AUTH_AUDIENCE = 'whyknot-maker-auth'

export type MakerAuthSession = {
    makerId: string
    makerHandle: string
    email: string
    /** Bumped to sign a maker out everywhere; absent on an account never signed out. */
    version?: number
}

/** A first-listing key as proof of who submitted it. Its expiry is ignored, its signature is not. */
export async function verifyMakerProof(token: string, secret: string): Promise<MakerSession | null> {
    return verifyMakerSession(token, secret, { exp: false })
}

export async function signMakerAuthSession(session: MakerAuthSession, secret: string): Promise<string> {
    return sign(
        {
            aud: MAKER_AUTH_AUDIENCE,
            makerId: session.makerId,
            makerHandle: session.makerHandle,
            email: session.email,
            ...(session.version ? { v: session.version } : {}),
            exp: Math.floor(Date.now() / 1000) + MAKER_SESSION_TTL_SECONDS,
        },
        secret
    )
}

export async function verifyMakerAuthSession(token: string, secret: string): Promise<MakerAuthSession | null> {
    try {
        const payload = await verify(token, secret, { alg: 'HS256', aud: MAKER_AUTH_AUDIENCE })
        const makerId = typeof payload.makerId === 'string' ? payload.makerId : ''
        const makerHandle = typeof payload.makerHandle === 'string' ? payload.makerHandle : ''
        const email = typeof payload.email === 'string' ? payload.email : ''
        if (!makerId || !makerHandle || !email) return null
        const version = typeof payload.v === 'number' ? payload.v : 0
        return { makerId, makerHandle, email, ...(version ? { version } : {}) }
    } catch {
        return null
    }
}
