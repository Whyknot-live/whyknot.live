/**
 * Shared SSRF guard with canonical binary IP parsing and DNS-pinned outbound fetch.
 *
 * Pure helpers (stripIpv6Brackets, parseIpv4, parseIpv6, isPrivateIpv4, isPrivateIpv6,
 * isPrivateIp, isBlockedHostname) are completely network-free so unit tests remain fast
 * and deterministic.
 *
 * Effectful helpers (resolvePublicHost, safeFetch) resolve DNS once per hop, validate
 * every returned IP against non-global IPv4/IPv6 ranges, fail closed on DNS errors or
 * empty results, pin the TCP/TLS connection to a validated IP (preserving Host header
 * and TLS SNI), and manually re-validate every redirect hop.
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP, isIPv4, isIPv6 } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import type { Readable } from 'node:stream';

// --- Pure IP parsing & CIDR classification ---

type Ipv4Cidr = readonly [network: number, mask: number];
type Ipv6Cidr = readonly [network: bigint, mask: bigint];

function ipv4ToUint32(a: number, b: number, c: number, d: number): number {
    return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
}

function makeIpv4Cidr(a: number, b: number, c: number, d: number, prefixLen: number): Ipv4Cidr {
    const mask = prefixLen === 0 ? 0 : (0xffffffff << (32 - prefixLen)) >>> 0;
    return [(ipv4ToUint32(a, b, c, d) & mask) >>> 0, mask];
}

const IPV4_NON_GLOBAL_CIDRS: readonly Ipv4Cidr[] = [
    makeIpv4Cidr(0, 0, 0, 0, 8), // 0.0.0.0/8 ("This" network)
    makeIpv4Cidr(10, 0, 0, 0, 8), // 10.0.0.0/8 (RFC 1918 private)
    makeIpv4Cidr(100, 64, 0, 0, 10), // 100.64.0.0/10 (CGNAT / Shared Address Space)
    makeIpv4Cidr(127, 0, 0, 0, 8), // 127.0.0.0/8 (Loopback)
    makeIpv4Cidr(169, 254, 0, 0, 16), // 169.254.0.0/16 (Link-local / cloud metadata)
    makeIpv4Cidr(172, 16, 0, 0, 12), // 172.16.0.0/12 (RFC 1918 private)
    makeIpv4Cidr(192, 0, 0, 0, 24), // 192.0.0.0/24 (IETF protocol assignments)
    makeIpv4Cidr(192, 0, 2, 0, 24), // 192.0.2.0/24 (TEST-NET-1 documentation)
    makeIpv4Cidr(192, 168, 0, 0, 16), // 192.168.0.0/16 (RFC 1918 private)
    makeIpv4Cidr(198, 18, 0, 0, 15), // 198.18.0.0/15 (Benchmarking)
    makeIpv4Cidr(198, 51, 100, 0, 24), // 198.51.100.0/24 (TEST-NET-2 documentation)
    makeIpv4Cidr(203, 0, 113, 0, 24), // 203.0.113.0/24 (TEST-NET-3 documentation)
    makeIpv4Cidr(224, 0, 0, 0, 4), // 224.0.0.0/4 (Multicast)
    makeIpv4Cidr(240, 0, 0, 0, 4), // 240.0.0.0/4 (Reserved + 255.255.255.255 broadcast)
];

const ALL_128_BITS = (1n << 128n) - 1n;

function makeIpv6Cidr(network: bigint, prefixLen: number): Ipv6Cidr {
    const shift = BigInt(128 - prefixLen);
    const mask = prefixLen === 0 ? 0n : (ALL_128_BITS << shift) & ALL_128_BITS;
    return [network & mask, mask];
}

// Non-global IPv6 CIDRs checked directly on canonical 128-bit numeric form.
// Note: ::ffff:0:0/96 (IPv4-mapped) is handled separately by validating its embedded IPv4.
const IPV6_NON_GLOBAL_CIDRS: readonly Ipv6Cidr[] = [
    makeIpv6Cidr(0n, 128), // ::/128 (Unspecified)
    makeIpv6Cidr(1n, 128), // ::1/128 (Loopback)
    makeIpv6Cidr(0n, 96), // ::/96 (IPv4-compatible, deprecated)
    makeIpv6Cidr(0x0064_ff9b_0000_0000_0000_0000_0000_0000n, 96), // 64:ff9b::/96 (NAT64 well-known)
    makeIpv6Cidr(0x0064_ff9b_0001_0000_0000_0000_0000_0000n, 48), // 64:ff9b:1::/48 (NAT64 local-use)
    makeIpv6Cidr(0x0100_0000_0000_0000_0000_0000_0000_0000n, 64), // 100::/64 (Discard-only)
    makeIpv6Cidr(0x2001_0db8_0000_0000_0000_0000_0000_0000n, 32), // 2001:db8::/32 (Documentation)
    makeIpv6Cidr(0xfc00_0000_0000_0000_0000_0000_0000_0000n, 7), // fc00::/7 (Unique local)
    makeIpv6Cidr(0xfe80_0000_0000_0000_0000_0000_0000_0000n, 10), // fe80::/10 (Link-local)
    makeIpv6Cidr(0xfec0_0000_0000_0000_0000_0000_0000_0000n, 10), // fec0::/10 (Deprecated site-local)
    makeIpv6Cidr(0xff00_0000_0000_0000_0000_0000_0000_0000n, 8), // ff00::/8 (Multicast)
];

const IPV4_MAPPED_PREFIX = 0xffffn;
const STRICT_OCTET_RE = /^(0|[1-9]\d{0,2})$/;
const HEX_GROUP_RE = /^[0-9a-f]{1,4}$/;

/** Strip surrounding IPv6 brackets `[...]` and any trailing zone index `%...`. */
export function stripIpv6Brackets(value: string): string {
    let clean = value.trim();
    if (clean.startsWith('[') && clean.endsWith(']')) {
        clean = clean.slice(1, -1);
    }
    const zoneIdx = clean.indexOf('%');
    if (zoneIdx !== -1) {
        clean = clean.slice(0, zoneIdx);
    }
    return clean;
}

/** Parse a strict dotted-decimal IPv4 string into an unsigned 32-bit integer, or null if invalid. */
export function parseIpv4(ip: string): number | null {
    const clean = ip.trim();
    if (!isIPv4(clean)) return null;
    const parts = clean.split('.');
    if (parts.length !== 4) return null;
    const octets: number[] = [];
    for (const part of parts) {
        if (!STRICT_OCTET_RE.test(part)) return null;
        const num = Number(part);
        if (num < 0 || num > 255) return null;
        octets.push(num);
    }
    return ipv4ToUint32(octets[0]!, octets[1]!, octets[2]!, octets[3]!);
}

/** Parse an IPv6 string (bracketed or bare, compressed or expanded, with optional embedded IPv4) into 128-bit bigint. */
export function parseIpv6(ip: string): bigint | null {
    const clean = stripIpv6Brackets(ip).toLowerCase();
    if (!clean || !isIPv6(clean)) return null;

    let normalized = clean;
    const lastColon = normalized.lastIndexOf(':');
    if (lastColon !== -1 && normalized.slice(lastColon + 1).includes('.')) {
        const v4Part = normalized.slice(lastColon + 1);
        const v4Int = parseIpv4(v4Part);
        if (v4Int === null) return null;
        const hi = ((v4Int >>> 16) & 0xffff).toString(16);
        const lo = (v4Int & 0xffff).toString(16);
        normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
    }

    const halves = normalized.split('::');
    if (halves.length > 2) return null;

    let groups: string[];
    if (halves.length === 2) {
        const left = halves[0] ? halves[0].split(':') : [];
        const right = halves[1] ? halves[1].split(':') : [];
        const missing = 8 - (left.length + right.length);
        if (missing < 1) return null;
        groups = [...left, ...Array<string>(missing).fill('0'), ...right];
    } else {
        groups = normalized.split(':');
        if (groups.length !== 8) return null;
    }

    let value = 0n;
    for (const group of groups) {
        if (!HEX_GROUP_RE.test(group)) return null;
        value = (value << 16n) | BigInt(parseInt(group, 16));
    }
    return value;
}

function isPrivateIpv4Int(addr: number): boolean {
    for (const [network, mask] of IPV4_NON_GLOBAL_CIDRS) {
        if ((addr & mask) >>> 0 === network) {
            return true;
        }
    }
    return false;
}

/** True for IPv4 addresses in non-global (private, loopback, CGNAT, link-local, reserved) ranges. */
export function isPrivateIpv4(ip: string): boolean {
    const parsed = parseIpv4(ip);
    if (parsed === null) return false;
    return isPrivateIpv4Int(parsed);
}

/** True for IPv6 addresses in non-global ranges (including IPv4-mapped private/reserved IPv4s). */
export function isPrivateIpv6(ip: string): boolean {
    const parsed = parseIpv6(ip);
    if (parsed === null) return false;

    // ::ffff:0:0/96 — IPv4-mapped IPv6: validate the embedded IPv4 address.
    if (parsed >> 32n === IPV4_MAPPED_PREFIX) {
        const embeddedV4 = Number(parsed & 0xffffffffn) >>> 0;
        return isPrivateIpv4Int(embeddedV4);
    }

    for (const [network, mask] of IPV6_NON_GLOBAL_CIDRS) {
        if ((parsed & mask) === network) {
            return true;
        }
    }
    return false;
}

/** True for any non-global IPv4 or IPv6 literal. */
export function isPrivateIp(ip: string): boolean {
    return isPrivateIpv4(ip) || isPrivateIpv6(ip);
}

const BLOCKED_HOSTNAME_EXACT = new Set(['localhost', 'metadata.google.internal', 'metadata.goog']);

const BLOCKED_HOSTNAME_SUFFIXES = ['.localhost', '.local', '.internal', '.invalid', '.test'];

/**
 * Hostname SSRF guard: blocks localhost, internal/metadata zones, and non-global IP literals
 * (including bracketed IPv6 and alternative numeric/hex/octal IPv4 encodings).
 */
export function isBlockedHostname(hostname: string): boolean {
    const host = stripIpv6Brackets(hostname).toLowerCase().replace(/\.+$/, '');
    if (!host) return true;

    if (BLOCKED_HOSTNAME_EXACT.has(host)) return true;
    for (const suffix of BLOCKED_HOSTNAME_SUFFIXES) {
        if (host.endsWith(suffix)) return true;
    }

    const ipVersion = isIP(host);
    if (ipVersion === 4) return isPrivateIpv4(host);
    if (ipVersion === 6) return isPrivateIpv6(host);

    // Any remaining colon-containing host is a malformed IPv6 literal — fail closed.
    if (host.includes(':')) return true;

    // Catch non-canonical IPv4 encodings (integer e.g. 2130706433, hex 0x7f000001, octal 0177.0.0.1, short 127.1).
    if (
        /^[0-9.xabcdef]+$/i.test(host) &&
        (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host) || /^\d+(\.\d+){1,3}$/.test(host))
    ) {
        try {
            const normalizedHost = stripIpv6Brackets(new URL(`http://${host}`).hostname);
            if (isIP(normalizedHost) !== 0) {
                return isPrivateIp(normalizedHost);
            }
        } catch {
            return true;
        }
    }

    return false;
}

// --- DNS resolution & DNS-pinned safeFetch ---

export type SsrfErrorCode =
    'blocked_host' | 'dns_unreachable' | 'invalid_url' | 'too_many_redirects' | 'timeout' | 'fetch_failed';

export class SsrfError extends Error {
    readonly code: SsrfErrorCode;

    constructor(code: SsrfErrorCode, message?: string, options?: { cause?: unknown }) {
        super(message ?? code, options);
        this.name = 'SsrfError';
        this.code = code;
    }
}

export type LookupAllFn = (hostname: string) => Promise<LookupAddress[]>;

const defaultLookupAll: LookupAllFn = (hostname) => dnsLookup(hostname, { all: true, verbatim: true });

function raceWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    if (timeoutMs <= 0) {
        return Promise.reject(new SsrfError('timeout', 'Request timed out'));
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new SsrfError('timeout', 'Request timed out')), timeoutMs);
    });
    return Promise.race([promise, timeout]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

/**
 * Validate a hostname and resolve it via DNS once, failing closed if DNS fails,
 * returns no records, or returns ANY non-global IP address.
 */
export async function resolvePublicHost(
    hostname: string,
    options?: { lookupFn?: LookupAllFn; timeoutMs?: number },
): Promise<LookupAddress[]> {
    const cleanHost = stripIpv6Brackets(hostname).toLowerCase().replace(/\.+$/, '');
    if (isBlockedHostname(cleanHost)) {
        throw new SsrfError('blocked_host', `Blocked hostname: ${cleanHost}`);
    }

    const ipVersion = isIP(cleanHost);
    if (ipVersion === 4 || ipVersion === 6) {
        if (isPrivateIp(cleanHost)) {
            throw new SsrfError('blocked_host', `Blocked IP literal: ${cleanHost}`);
        }
        return [{ address: cleanHost, family: ipVersion }];
    }

    const lookupFn = options?.lookupFn ?? defaultLookupAll;
    let records: LookupAddress[];
    try {
        const lookupPromise = lookupFn(cleanHost);
        records =
            options?.timeoutMs !== undefined
                ? await raceWithTimeout(lookupPromise, options.timeoutMs)
                : await lookupPromise;
    } catch (err) {
        if (err instanceof SsrfError) throw err;
        throw new SsrfError('dns_unreachable', `DNS lookup failed for ${cleanHost}`, { cause: err });
    }

    if (!records.length) {
        throw new SsrfError('dns_unreachable', `DNS lookup returned no records for ${cleanHost}`);
    }

    for (const record of records) {
        if (!record.address || isPrivateIp(record.address)) {
            throw new SsrfError('blocked_host', `Resolved private/reserved IP for ${cleanHost}`);
        }
    }

    return records;
}

export interface SafeFetchOptions {
    method?: string;
    headers?: Record<string, string>;
    timeoutMs?: number;
    maxBytes?: number;
    followRedirects?: boolean;
    maxRedirects?: number;
    lookupFn?: LookupAllFn;
}

export interface SafeFetchResponse {
    status: number;
    ok: boolean;
    headers: Headers;
    body: string;
    finalUrl: string;
    ttfbMs: number;
}

const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_MAX_BYTES = 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function toWebHeaders(rawHeaders: http.IncomingHttpHeaders): Headers {
    const headers = new Headers();
    for (const [key, value] of Object.entries(rawHeaders)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) {
            for (const v of value) {
                headers.append(key, v);
            }
        } else {
            headers.set(key, value);
        }
    }
    return headers;
}

async function readStreamCapped(
    stream: Readable,
    contentEncoding: string | undefined,
    maxBytes: number,
    deadline: number,
): Promise<string> {
    const encoding = (contentEncoding ?? '').toLowerCase().trim();
    let source: Readable = stream;
    if (encoding === 'gzip' || encoding === 'x-gzip') {
        source = stream.pipe(createGunzip());
    } else if (encoding === 'deflate') {
        source = stream.pipe(createInflate());
    } else if (encoding === 'br') {
        source = stream.pipe(createBrotliDecompress());
    }

    return new Promise<string>((resolve, reject) => {
        const chunks: Buffer[] = [];
        let total = 0;
        let settled = false;

        const remaining = deadline - Date.now();
        if (remaining <= 0) {
            source.destroy();
            stream.destroy();
            reject(new SsrfError('timeout', 'Request timed out while reading body'));
            return;
        }

        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            source.destroy();
            stream.destroy();
            reject(new SsrfError('timeout', 'Request timed out while reading body'));
        }, remaining);

        const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            const merged = Buffer.concat(chunks);
            resolve(new TextDecoder('utf-8', { fatal: false }).decode(merged));
        };

        source.on('data', (chunk: Buffer | Uint8Array) => {
            if (settled) return;
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            if (total + buf.byteLength > maxBytes) {
                const sliceLen = Math.max(0, maxBytes - total);
                if (sliceLen > 0) {
                    chunks.push(buf.subarray(0, sliceLen));
                    total += sliceLen;
                }
                source.destroy();
                stream.destroy();
                finish();
                return;
            }
            chunks.push(buf);
            total += buf.byteLength;
        });

        source.on('end', finish);
        source.on('close', finish);
        source.on('error', (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(new SsrfError('fetch_failed', 'Error reading response body', { cause: err }));
        });
    });
}

interface RawPinnedResult {
    status: number;
    headers: Headers;
    res: http.IncomingMessage;
    ttfbMs: number;
}

/**
 * Low-level HTTP/HTTPS request pinned to a pre-validated IP address.
 * Preserves the original Host header and TLS SNI (for non-IP hostnames).
 */
export function requestWithPinnedIp(
    parsedUrl: URL,
    pinned: LookupAddress,
    options: {
        method: string;
        headers: Record<string, string>;
        deadline: number;
    },
): Promise<RawPinnedResult> {
    return new Promise<RawPinnedResult>((resolve, reject) => {
        const remaining = options.deadline - Date.now();
        if (remaining <= 0) {
            reject(new SsrfError('timeout', 'Request timed out'));
            return;
        }

        const isHttps = parsedUrl.protocol === 'https:';
        const rawHost = stripIpv6Brackets(parsedUrl.hostname);
        const port = parsedUrl.port ? Number(parsedUrl.port) : isHttps ? 443 : 80;
        const path = `${parsedUrl.pathname || '/'}${parsedUrl.search}`;
        const fetchStart = Date.now();

        const customLookup: http.RequestOptions['lookup'] = (_hostname, lookupOpts, callback) => {
            if (lookupOpts && typeof lookupOpts === 'object' && lookupOpts.all) {
                (callback as (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void)(null, [
                    { address: pinned.address, family: pinned.family },
                ]);
            } else {
                (callback as (err: NodeJS.ErrnoException | null, address: string, family: number) => void)(
                    null,
                    pinned.address,
                    pinned.family,
                );
            }
        };

        const requestHeaders: Record<string, string> = {
            ...options.headers,
        };
        // Preserve explicit Host header matching original hostname (and non-default port)
        const hasHostHeader = Object.keys(requestHeaders).some((k) => k.toLowerCase() === 'host');
        if (!hasHostHeader) {
            requestHeaders.Host = parsedUrl.host;
        }

        let settled = false;
        let req: http.ClientRequest;

        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            req.destroy();
            reject(new SsrfError('timeout', 'Request timed out'));
        }, remaining);

        const onResponse = (res: http.IncomingMessage) => {
            if (settled) {
                res.destroy();
                return;
            }
            settled = true;
            clearTimeout(timer);
            const ttfbMs = Date.now() - fetchStart;
            resolve({
                status: res.statusCode ?? 0,
                headers: toWebHeaders(res.headers),
                res,
                ttfbMs,
            });
        };

        if (isHttps) {
            const tlsOptions: https.RequestOptions = {
                protocol: 'https:',
                hostname: rawHost,
                port,
                path,
                method: options.method,
                headers: requestHeaders,
                agent: false,
                lookup: customLookup,
                // RFC 6066: SNI must only be set for DNS hostnames, not raw IP literals.
                servername: isIP(rawHost) === 0 ? rawHost : undefined,
                rejectUnauthorized: true,
            };
            req = https.request(tlsOptions, onResponse);
        } else {
            const httpOptions: http.RequestOptions = {
                protocol: 'http:',
                hostname: rawHost,
                port,
                path,
                method: options.method,
                headers: requestHeaders,
                agent: false,
                lookup: customLookup,
            };
            req = http.request(httpOptions, onResponse);
        }

        req.on('error', (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(new SsrfError('fetch_failed', err.message, { cause: err }));
        });

        req.end();
    });
}

/**
 * SSRF-safe outbound HTTP(S) fetch:
 * - Validates URL protocol (http/https only) and hostname
 * - Resolves DNS once per hop and validates EVERY returned IP
 * - Pins the TCP/TLS socket to a validated IP (preserving Host header & TLS SNI)
 * - Manually re-validates every redirect hop when followRedirects is enabled
 */
export async function safeFetch(url: string, options: SafeFetchOptions = {}): Promise<SafeFetchResponse> {
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    const followRedirects = options.followRedirects ?? true;
    const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
    const method = options.method ?? 'GET';
    const headers = options.headers ?? {};
    const deadline = Date.now() + timeoutMs;

    let currentUrl = url;
    let redirects = 0;

    for (;;) {
        let parsed: URL;
        try {
            parsed = new URL(currentUrl);
        } catch (err) {
            throw new SsrfError('invalid_url', `Invalid URL: ${currentUrl}`, { cause: err });
        }

        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            throw new SsrfError('blocked_host', `Disallowed protocol: ${parsed.protocol}`);
        }

        const records = await resolvePublicHost(parsed.hostname, {
            lookupFn: options.lookupFn,
            timeoutMs: deadline - Date.now(),
        });

        const pinned = records[0]!;
        const {
            status,
            headers: resHeaders,
            res,
            ttfbMs,
        } = await requestWithPinnedIp(parsed, pinned, {
            method,
            headers,
            deadline,
        });

        const location = resHeaders.get('location');
        if (followRedirects && REDIRECT_STATUSES.has(status) && location) {
            res.destroy();
            redirects += 1;
            if (redirects > maxRedirects) {
                throw new SsrfError('too_many_redirects', `Exceeded maximum redirects (${maxRedirects})`);
            }
            try {
                currentUrl = new URL(location, parsed).toString();
            } catch (err) {
                throw new SsrfError('blocked_host', `Invalid redirect target: ${location}`, { cause: err });
            }
            continue;
        }

        const body = await readStreamCapped(res, resHeaders.get('content-encoding') ?? undefined, maxBytes, deadline);

        return {
            status,
            ok: status >= 200 && status < 300,
            headers: resHeaders,
            body,
            finalUrl: parsed.toString(),
            ttfbMs,
        };
    }
}
