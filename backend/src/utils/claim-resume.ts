import { sign, verify } from 'hono/jwt'

// A claim resume token lets a maker restore their pending domain-ownership
// claim across browser reloads or devices without creating a full account.
// Scoped to a single claimId with its own audience claim so it can never be
// replayed as an admin or maker-session token.
export const CLAIM_RESUME_AUDIENCE = 'whyknot-claim-resume'

// 7 days: long enough for DNS propagation and returning from another device,
// short enough that a forwarded link expires promptly.
export const CLAIM_RESUME_TTL_SECONDS = 60 * 60 * 24 * 7

const CLAIM_ID_RE = /^[0-9a-f]{24}$/

export type ClaimResumePayload = {
  claimId: string
}

export function claimResumeSecret(env: {
  MAKER_SESSION_SECRET?: string
  ADMIN_JWT_SECRET: string
}): string {
  return env.MAKER_SESSION_SECRET ?? env.ADMIN_JWT_SECRET
}

export async function signClaimResumeToken(
  claimId: string,
  secret: string
): Promise<string> {
  return sign(
    {
      aud: CLAIM_RESUME_AUDIENCE,
      claimId,
      exp: Math.floor(Date.now() / 1000) + CLAIM_RESUME_TTL_SECONDS,
    },
    secret,
    'HS256'
  )
}

export async function verifyClaimResumeToken(
  token: string,
  secret: string
): Promise<ClaimResumePayload | null> {
  try {
    const payload = await verify(token, secret, {
      alg: 'HS256',
      aud: CLAIM_RESUME_AUDIENCE,
    })
    const claimId = typeof payload.claimId === 'string' ? payload.claimId : ''
    if (!claimId || !CLAIM_ID_RE.test(claimId)) return null
    return { claimId }
  } catch {
    return null
  }
}
