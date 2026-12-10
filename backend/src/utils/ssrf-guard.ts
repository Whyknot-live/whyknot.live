/**
 * Shared SSRF guard helpers for all outbound backend flows.
 *
 * Pure functions only — no DB, no network — so they stay unit-testable
 * with node:test and enforce a single consistent blocklist across
 * scrape, screener, submit, and maker-claim verification.
 */

/** True for IPv4 addresses in private / loopback / link-local / CGNAT / reserved ranges. */
export function isPrivateIpv4(ip: string): boolean {
  const trimmed = ip.trim()
  const match = trimmed.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (!match) {
    return false
  }
  const parts = match.slice(1).map(Number)
  // Fail closed on 4-octet numeric strings with out-of-range octets (> 255).
  if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true
  }
  const [a, b] = parts as [number, number, number, number]
  if (a === 10 || a === 127 || a === 0) {
    return true
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true
  }
  if (a === 192 && b === 168) {
    return true
  }
  if (a === 169 && b === 254) {
    return true
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return true
  }
  if (a === 192 && (b === 0 || b === 18 || b === 19)) {
    return true
  }
  if (a === 198 && (b === 18 || b === 19 || b === 51 || b === 52)) {
    return true
  }
  if (a === 203 && b === 0) {
    return true
  }
  if (a >= 224) {
    return true
  }
  return false
}

/** True for IPv6 loopback / private / link-local / site-local / multicast / unique-local / unspecified / IPv4-mapped private. */
export function isPrivateIpv6(ip: string): boolean {
  const v = ip.trim().toLowerCase().replace(/^\[|\]$/g, '')
  if (!v.includes(':')) {
    return false
  }
  if (v === '::1' || v === '::') {
    return true
  }
  if (v.startsWith('fe80:') || v.startsWith('fec0:') || v.startsWith('ff')) {
    return true
  }
  if (v.startsWith('fc') || v.startsWith('fd')) {
    return true
  }
  if (v === '::ffff:127.0.0.1') {
    return true
  }
  const embedded = v.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (embedded?.[1]) {
    return isPrivateIpv4(embedded[1])
  }
  return false
}

/** True for any loopback / private / link-local / CGNAT / reserved IP literal (v4 or v6). */
export function isPrivateIp(ip: string): boolean {
  const trimmed = ip.trim()
  return isPrivateIpv4(trimmed) || isPrivateIpv6(trimmed)
}

/**
 * SSRF guard on a hostname: blocks empty strings, localhost variants, internal
 * suffixes, cloud metadata hosts, decimal loopback, and private IP literals.
 * Returns true when the target must NOT be fetched.
 */
export function isBlockedHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.+$/, '').replace(/^\[|\]$/g, '')
  if (!host) {
    return true
  }
  if (host === 'localhost' || host === '::1' || host === '::') {
    return true
  }
  if (
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.invalid') ||
    host.endsWith('.test')
  ) {
    return true
  }
  // Decimal-encoded loopback (127.0.0.1) and cloud metadata endpoints
  if (host === '2130706433' || host === 'metadata.google.internal') {
    return true
  }
  // Bare IPv4 literal in the hostname position
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    return isPrivateIpv4(host)
  }
  // Bare IPv6 literal in the hostname position
  if (host.includes(':')) {
    return isPrivateIpv6(host)
  }
  return false
}
