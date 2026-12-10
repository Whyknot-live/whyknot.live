import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
  isBlockedHostname,
  isPrivateIp,
  isPrivateIpv4,
  isPrivateIpv6,
} from '../utils/ssrf-guard'

describe('ssrf-guard: isBlockedHostname', () => {
  it('blocks empty, whitespace-only, and degenerate hostnames', () => {
    assert.strictEqual(isBlockedHostname(''), true)
    assert.strictEqual(isBlockedHostname('   '), true)
    assert.strictEqual(isBlockedHostname('...'), true)
    assert.strictEqual(isBlockedHostname('[]'), true)
  })

  it('blocks localhost and internal suffixes with normalization', () => {
    assert.strictEqual(isBlockedHostname('localhost'), true)
    assert.strictEqual(isBlockedHostname('LOCALHOST...'), true)
    assert.strictEqual(isBlockedHostname('  app.localhost. '), true)
    assert.strictEqual(isBlockedHostname('printer.local'), true)
    assert.strictEqual(isBlockedHostname('service.internal'), true)
    assert.strictEqual(isBlockedHostname('broken.invalid'), true)
    assert.strictEqual(isBlockedHostname('staging.test'), true)
  })

  it('blocks cloud metadata hosts and decimal-encoded loopback', () => {
    assert.strictEqual(isBlockedHostname('metadata.google.internal'), true)
    assert.strictEqual(isBlockedHostname('METADATA.GOOGLE.INTERNAL.'), true)
    assert.strictEqual(isBlockedHostname('169.254.169.254'), true)
    assert.strictEqual(isBlockedHostname('2130706433'), true)
  })

  it('blocks bare private, CGNAT, reserved, and malformed IPv4 literals', () => {
    assert.strictEqual(isBlockedHostname('127.0.0.1'), true)
    assert.strictEqual(isBlockedHostname('0.0.0.0'), true)
    assert.strictEqual(isBlockedHostname('10.0.0.1'), true)
    assert.strictEqual(isBlockedHostname('172.16.0.1'), true)
    assert.strictEqual(isBlockedHostname('192.168.1.1'), true)
    assert.strictEqual(isBlockedHostname('100.64.0.1'), true)
    assert.strictEqual(isBlockedHostname('198.18.0.1'), true)
    assert.strictEqual(isBlockedHostname('203.0.113.1'), true)
    assert.strictEqual(isBlockedHostname('224.0.0.1'), true)
    assert.strictEqual(isBlockedHostname('256.0.0.1'), true)
    assert.strictEqual(isBlockedHostname('999.1.1.1'), true)
  })

  it('blocks private, site-local, multicast, and IPv4-mapped IPv6 literals', () => {
    assert.strictEqual(isBlockedHostname('::1'), true)
    assert.strictEqual(isBlockedHostname('[::1]'), true)
    assert.strictEqual(isBlockedHostname('[::1].'), true)
    assert.strictEqual(isBlockedHostname('::'), true)
    assert.strictEqual(isBlockedHostname('fe80::1'), true)
    assert.strictEqual(isBlockedHostname('fec0::1'), true)
    assert.strictEqual(isBlockedHostname('[fec0::1]'), true)
    assert.strictEqual(isBlockedHostname('ff02::1'), true)
    assert.strictEqual(isBlockedHostname('fc00::1'), true)
    assert.strictEqual(isBlockedHostname('fd12:3456::1'), true)
    assert.strictEqual(isBlockedHostname('::ffff:10.0.0.1'), true)
    assert.strictEqual(isBlockedHostname('[::ffff:127.0.0.1]'), true)
    assert.strictEqual(isBlockedHostname('::ffff:100.64.0.1'), true)
  })

  it('allows public domains and public IP literals', () => {
    assert.strictEqual(isBlockedHostname('example.com'), false)
    assert.strictEqual(isBlockedHostname('app.example.co.uk'), false)
    assert.strictEqual(isBlockedHostname('ff.example.com'), false)
    assert.strictEqual(isBlockedHostname('8.8.8.8'), false)
    assert.strictEqual(isBlockedHostname('1.1.1.1'), false)
    assert.strictEqual(isBlockedHostname('93.184.216.34'), false)
    assert.strictEqual(isBlockedHostname('100.128.0.1'), false)
    assert.strictEqual(isBlockedHostname('::ffff:8.8.8.8'), false)
    assert.strictEqual(isBlockedHostname('2606:4700:4700::1111'), false)
  })
})

describe('ssrf-guard: isPrivateIpv4 / isPrivateIpv6 / isPrivateIp', () => {
  it('blocks private, CGNAT, reserved, and out-of-range IPv4 addresses', () => {
    assert.strictEqual(isPrivateIpv4('10.0.0.1'), true)
    assert.strictEqual(isPrivateIpv4('127.0.0.1'), true)
    assert.strictEqual(isPrivateIpv4('0.0.0.0'), true)
    assert.strictEqual(isPrivateIpv4('172.16.0.1'), true)
    assert.strictEqual(isPrivateIpv4('172.31.255.255'), true)
    assert.strictEqual(isPrivateIpv4('192.168.1.1'), true)
    assert.strictEqual(isPrivateIpv4('169.254.169.254'), true)
    assert.strictEqual(isPrivateIpv4('100.64.0.1'), true)
    assert.strictEqual(isPrivateIpv4('100.127.255.255'), true)
    assert.strictEqual(isPrivateIpv4('192.0.2.1'), true)
    assert.strictEqual(isPrivateIpv4('198.18.0.1'), true)
    assert.strictEqual(isPrivateIpv4('203.0.113.1'), true)
    assert.strictEqual(isPrivateIpv4('224.0.0.1'), true)
    assert.strictEqual(isPrivateIpv4('256.0.0.1'), true)
    assert.strictEqual(isPrivateIpv4('300.168.1.1'), true)
  })

  it('allows public IPv4 addresses and returns false for non-IPv4 strings', () => {
    assert.strictEqual(isPrivateIpv4('8.8.8.8'), false)
    assert.strictEqual(isPrivateIpv4('1.1.1.1'), false)
    assert.strictEqual(isPrivateIpv4('93.184.216.34'), false)
    assert.strictEqual(isPrivateIpv4('100.128.0.1'), false)
    assert.strictEqual(isPrivateIpv4('172.32.0.1'), false)
    assert.strictEqual(isPrivateIpv4('example.com'), false)
  })

  it('blocks private, site-local, multicast, and IPv4-mapped private IPv6 addresses', () => {
    assert.strictEqual(isPrivateIpv6('::1'), true)
    assert.strictEqual(isPrivateIpv6('[::1]'), true)
    assert.strictEqual(isPrivateIpv6('::'), true)
    assert.strictEqual(isPrivateIpv6('fe80::1'), true)
    assert.strictEqual(isPrivateIpv6('fec0::1'), true)
    assert.strictEqual(isPrivateIpv6('ff02::1'), true)
    assert.strictEqual(isPrivateIpv6('fc00::1'), true)
    assert.strictEqual(isPrivateIpv6('fd00::1'), true)
    assert.strictEqual(isPrivateIpv6('::ffff:10.0.0.1'), true)
    assert.strictEqual(isPrivateIpv6('::ffff:127.0.0.1'), true)
    assert.strictEqual(isPrivateIpv6('::ffff:100.64.0.1'), true)
  })

  it('allows public IPv6 addresses and ignores non-IPv6 hostnames', () => {
    assert.strictEqual(isPrivateIpv6('2606:4700:4700::1111'), false)
    assert.strictEqual(isPrivateIpv6('::ffff:8.8.8.8'), false)
    assert.strictEqual(isPrivateIpv6('ff.example.com'), false)
    assert.strictEqual(isPrivateIpv6('fc.example.com'), false)
  })

  it('checks both IPv4 and IPv6 via isPrivateIp', () => {
    assert.strictEqual(isPrivateIp('100.64.0.1'), true)
    assert.strictEqual(isPrivateIp('fec0::1'), true)
    assert.strictEqual(isPrivateIp('ff02::1'), true)
    assert.strictEqual(isPrivateIp('::ffff:10.0.0.1'), true)
    assert.strictEqual(isPrivateIp('  10.0.0.1  '), true)
    assert.strictEqual(isPrivateIp('8.8.8.8'), false)
    assert.strictEqual(isPrivateIp('2606:4700:4700::1111'), false)
  })
})
