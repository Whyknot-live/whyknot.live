import { isIP } from 'node:net'
import type { Context } from 'hono'

function shouldTrustForwardedHeaders(): boolean {
 return process.env.TRUST_PROXY_FORWARDED === '1'
}

function shouldTrustCloudflareHeader(): boolean {
 return process.env.TRUST_CLOUDFLARE_HEADER === '1'
}

function getTrustedProxyHops(): number {
 const raw = process.env.TRUST_PROXY_HOPS?.trim()
 if (!raw || !/^[1-9]\d*$/.test(raw)) {
  return 1
 }
 return Number.parseInt(raw, 10)
}

function parseValidIp(value?: string | null): string | null {
 if (!value) {
  return null
 }
 const candidate = value.trim()
 if (!candidate || isIP(candidate) === 0) {
  return null
 }
 return candidate
}

function extractForwardedIp(forwarded?: string | null, trustedHops = 1): string | null {
 if (!forwarded) {
  return null
 }
 const parts = forwarded
  .split(',')
  .map((part) => part.trim())
  .filter(Boolean)
 const index = parts.length - trustedHops
 if (index < 0) {
  return null
 }
 return parseValidIp(parts[index])
}

function extractBunRemoteAddress(request: Request): string | null {
 const raw = request as unknown as {
  remoteAddr?: { hostname?: string }
  clientAddress?: { hostname?: string }
 }
 const addr = raw.remoteAddr?.hostname ?? raw.clientAddress?.hostname
 if (!addr) {
  return null
 }
 return addr
}

export function getClientAddress(c: Context): string {
 if (shouldTrustForwardedHeaders()) {
  if (shouldTrustCloudflareHeader()) {
   const cfIp = parseValidIp(c.req.header('cf-connecting-ip'))
   if (cfIp) {
    return cfIp
   }
  }
  const xffHeader = c.req.header('x-forwarded-for')
  if (xffHeader !== undefined) {
   const xffIp = extractForwardedIp(xffHeader, getTrustedProxyHops())
   if (xffIp) {
    return xffIp
   }
  } else {
   const realIp = parseValidIp(c.req.header('x-real-ip'))
   if (realIp) {
    return realIp
   }
  }
 }
 const remote = extractBunRemoteAddress(c.req.raw)
 if (remote) {
  return remote
 }
 // Last resort: bind all callers together. This prevents spoofed header bypasses at the cost of tighter limits.
 return 'shared'
}

