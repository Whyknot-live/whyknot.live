import { describe, it } from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import {
    SsrfError,
    isBlockedHostname,
    isPrivateIp,
    isPrivateIpv4,
    isPrivateIpv6,
    requestWithPinnedIp,
    resolvePublicHost,
    safeFetch,
    stripIpv6Brackets,
} from '../utils/ssrf';
import * as submit from '../utils/submit';
import * as verifyChecks from '../utils/verify-checks';
import { runScreenerAudit } from '../utils/screener';
import scrapeRouter from '../routes/scrape';

describe('Shared SSRF canonical IP classification', () => {
    it('blocks all required non-global IPv4 ranges', () => {
        const blockedV4 = [
            '0.0.0.0',
            '0.255.255.255',
            '10.0.0.1',
            '100.64.0.1',
            '100.127.255.254',
            '127.0.0.1',
            '127.255.255.254',
            '169.254.169.254',
            '172.16.0.1',
            '172.31.255.254',
            '192.0.0.1',
            '192.168.0.1',
            '198.18.0.1',
            '198.19.255.254',
            '224.0.0.1',
            '240.0.0.1',
            '255.255.255.255',
        ];
        for (const ip of blockedV4) {
            assert.strictEqual(isPrivateIpv4(ip), true, `Expected isPrivateIpv4(${ip}) === true`);
            assert.strictEqual(isPrivateIp(ip), true, `Expected isPrivateIp(${ip}) === true`);
            assert.strictEqual(isBlockedHostname(ip), true, `Expected isBlockedHostname(${ip}) === true`);
        }
    });

    it('blocks all required non-global IPv6 ranges and encodings', () => {
        const blockedV6 = [
            '::',
            '::1',
            '0:0:0:0:0:0:0:1',
            '0000:0000:0000:0000:0000:0000:0000:0001',
            '::ffff:127.0.0.1',
            '::ffff:7f00:1',
            '::ffff:a9fe:a9fe',
            '[::ffff:7f00:1]',
            '::127.0.0.1',
            '::7f00:1',
            '64:ff9b::7f00:1',
            '64:ff9b::127.0.0.1',
            '100::1',
            'fc00::1',
            'fd12:3456:789a::1',
            'fe80::1',
            'fe81::1',
            'febf::1',
            'fe80::1%eth0',
            'fec0::1',
            'ff02::1',
        ];
        for (const ip of blockedV6) {
            assert.strictEqual(isPrivateIpv6(ip), true, `Expected isPrivateIpv6(${ip}) === true`);
            assert.strictEqual(isPrivateIp(ip), true, `Expected isPrivateIp(${ip}) === true`);
            assert.strictEqual(isBlockedHostname(ip), true, `Expected isBlockedHostname(${ip}) === true`);
            assert.strictEqual(submit.isPrivateIp(ip), true, `Expected submit.isPrivateIp(${ip}) === true`);
            assert.strictEqual(verifyChecks.isPrivateIp(ip), true, `Expected verifyChecks.isPrivateIp(${ip}) === true`);
        }
    });

    it('allows public IPv4, public IPv6, and public IPv4-mapped IPv6', () => {
        const publicIps = [
            '93.184.216.34',
            '1.1.1.1',
            '8.8.8.8',
            '100.128.0.1',
            '172.32.0.1',
            '2606:2800:220:1:248:1893:25c8:1946',
            '::ffff:93.184.216.34',
        ];
        for (const ip of publicIps) {
            assert.strictEqual(isPrivateIp(ip), false, `Expected isPrivateIp(${ip}) === false`);
            assert.strictEqual(isBlockedHostname(ip), false, `Expected isBlockedHostname(${ip}) === false`);
        }
    });

    it('strips IPv6 brackets and zone indices cleanly', () => {
        assert.strictEqual(stripIpv6Brackets('[::ffff:7f00:1]'), '::ffff:7f00:1');
        assert.strictEqual(stripIpv6Brackets('[fe80::1%lo0]'), 'fe80::1');
    });
});

describe('Fail-closed DNS resolution and DNS pinning', () => {
    it('fails closed when DNS lookup throws or returns no records', async () => {
        await assert.rejects(
            () =>
                resolvePublicHost('example.com', {
                    lookupFn: async () => {
                        throw new Error('ENOTFOUND');
                    },
                }),
            (err: unknown) => err instanceof SsrfError && err.code === 'dns_unreachable',
        );

        await assert.rejects(
            () =>
                resolvePublicHost('example.com', {
                    lookupFn: async () => [],
                }),
            (err: unknown) => err instanceof SsrfError && err.code === 'dns_unreachable',
        );
    });

    it('rejects hostnames when ANY resolved IP is private', async () => {
        await assert.rejects(
            () =>
                resolvePublicHost('dual-record.example.com', {
                    lookupFn: async () => [
                        { address: '93.184.216.34', family: 4 },
                        { address: '::ffff:7f00:1', family: 6 },
                    ],
                }),
            (err: unknown) => err instanceof SsrfError && err.code === 'blocked_host',
        );
    });

    it('pins TCP connection to validated IP and preserves Host header', async () => {
        let seenHost = '';
        let seenPath = '';
        const server = http.createServer((req, res) => {
            seenHost = req.headers.host ?? '';
            seenPath = req.url ?? '';
            res.writeHead(200, { 'content-type': 'text/html' });
            res.end('<html><title>Pinned</title></html>');
        });

        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        try {
            const address = server.address();
            assert.ok(address && typeof address === 'object');
            const parsed = new URL(`http://pinned.example.com:${address.port}/verify?x=1`);
            const result = await requestWithPinnedIp(
                parsed,
                { address: '127.0.0.1', family: 4 },
                { method: 'GET', headers: { 'User-Agent': 'test-agent' }, deadline: Date.now() + 3000 },
            );
            result.res.destroy();
            assert.strictEqual(result.status, 200);
            assert.strictEqual(seenHost, `pinned.example.com:${address.port}`);
            assert.strictEqual(seenPath, '/verify?x=1');
        } finally {
            server.close();
        }
    });

    it('safeFetch rejects rebinding / private DNS results without making any socket connection', async () => {
        let lookupCalls = 0;
        await assert.rejects(
            () =>
                safeFetch('http://rebind.example.com/', {
                    lookupFn: async () => {
                        lookupCalls += 1;
                        return [{ address: '127.0.0.1', family: 4 }];
                    },
                }),
            (err: unknown) => err instanceof SsrfError && err.code === 'blocked_host',
        );
        assert.strictEqual(lookupCalls, 1);
    });
});

describe('End-to-end loopback listener SSRF protection', () => {
    it('blocks http://[::ffff:127.0.0.1]:port across checkFile, checkMeta, scrape-preview, and screener with 0 hits', async () => {
        let loopbackHits = 0;
        const server = http.createServer((_req, res) => {
            loopbackHits += 1;
            res.writeHead(200, { 'content-type': 'text/html' });
            res.end('<html><title>Internal Secret</title></html>');
        });

        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        try {
            const address = server.address();
            assert.ok(address && typeof address === 'object');
            const targetUrl = `http://[::ffff:127.0.0.1]:${address.port}`;
            const markerToken = '9f3c1a2b4d5e6f708192a3b4c5d6e7f8';

            const fileResult = await verifyChecks.checkFile(targetUrl, markerToken);
            assert.deepStrictEqual(fileResult, { ok: false, detail: 'blocked_target' });

            const metaResult = await verifyChecks.checkMeta(targetUrl, markerToken);
            assert.deepStrictEqual(metaResult, { ok: false, detail: 'blocked_target' });

            await assert.rejects(() => runScreenerAudit(targetUrl), /blocked_host/);

            const scrapeRes = await scrapeRouter.request('/scrape-preview', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ url: targetUrl }),
            });
            assert.strictEqual(scrapeRes.status, 400);
            assert.deepStrictEqual(await scrapeRes.json(), { error: 'blocked_host' });

            assert.strictEqual(loopbackHits, 0);
        } finally {
            server.close();
        }
    });
});
