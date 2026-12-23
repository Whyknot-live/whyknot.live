import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { Hono } from 'hono'
import { getClientAddress } from '../utils/request'

type RequestWithSocket = Request & {
   remoteAddr?: { hostname?: string }
   clientAddress?: { hostname?: string }
}

function createProbeApp() {
   const app = new Hono()
   app.get('/probe', (c) => c.json({ ip: getClientAddress(c) }))
   return app
}

async function probeIp(
   headers?: Record<string, string>,
   socket?: { remoteAddr?: { hostname?: string }; clientAddress?: { hostname?: string } }
): Promise<string> {
   const app = createProbeApp()
   const req: RequestWithSocket = new Request('http://localhost/probe', { headers })
   if (socket?.remoteAddr) {
      req.remoteAddr = socket.remoteAddr
   }
   if (socket?.clientAddress) {
      req.clientAddress = socket.clientAddress
   }
   const res = await app.fetch(req)
   assert.equal(res.status, 200)
   const body = (await res.json()) as { ip: string }
   return body.ip
}

describe('getClientAddress', () => {
   let savedTrustProxy: string | undefined
   let savedTrustCloudflare: string | undefined
   let savedTrustHops: string | undefined

   beforeEach(() => {
      savedTrustProxy = process.env.TRUST_PROXY_FORWARDED
      savedTrustCloudflare = process.env.TRUST_CLOUDFLARE_HEADER
      savedTrustHops = process.env.TRUST_PROXY_HOPS
      delete process.env.TRUST_PROXY_FORWARDED
      delete process.env.TRUST_CLOUDFLARE_HEADER
      delete process.env.TRUST_PROXY_HOPS
   })

   afterEach(() => {
      if (savedTrustProxy === undefined) {
         delete process.env.TRUST_PROXY_FORWARDED
      } else {
         process.env.TRUST_PROXY_FORWARDED = savedTrustProxy
      }
      if (savedTrustCloudflare === undefined) {
         delete process.env.TRUST_CLOUDFLARE_HEADER
      } else {
         process.env.TRUST_CLOUDFLARE_HEADER = savedTrustCloudflare
      }
      if (savedTrustHops === undefined) {
         delete process.env.TRUST_PROXY_HOPS
      } else {
         process.env.TRUST_PROXY_HOPS = savedTrustHops
      }
   })

   it('respects trusted proxy header precedence: cf-connecting-ip (when opted in) > x-forwarded-for > x-real-ip', async () => {
      process.env.TRUST_PROXY_FORWARDED = '1'
      process.env.TRUST_CLOUDFLARE_HEADER = '1'

      const fromCf = await probeIp({
         'cf-connecting-ip': ' 203.0.113.10 ',
         'x-forwarded-for': '198.51.100.2, 10.0.0.1',
         'x-real-ip': '192.0.2.5'
      })
      assert.equal(fromCf, '203.0.113.10')

      delete process.env.TRUST_CLOUDFLARE_HEADER
      const fromXff = await probeIp({
         'x-forwarded-for': ' 198.51.100.2 , 10.0.0.1, 10.0.0.2',
         'x-real-ip': '192.0.2.5'
      })
      assert.equal(fromXff, '10.0.0.2')

      const fromRealIp = await probeIp({
         'x-real-ip': '192.0.2.5'
      })
      assert.equal(fromRealIp, '192.0.2.5')
   })

   it('skips "unknown" and blank forwarded values without falling through x-forwarded-for to x-real-ip', async () => {
      process.env.TRUST_PROXY_FORWARDED = '1'
      process.env.TRUST_CLOUDFLARE_HEADER = '1'

      const skipCfUnknown = await probeIp({
         'cf-connecting-ip': 'unknown',
         'x-forwarded-for': '198.51.100.22, 10.0.0.1',
         'x-real-ip': '192.0.2.9'
      })
      assert.equal(skipCfUnknown, '10.0.0.1')

      const rightmostValidXff = await probeIp({
         'cf-connecting-ip': 'unknown',
         'x-forwarded-for': 'unknown, 198.51.100.22',
         'x-real-ip': '192.0.2.9'
      })
      assert.equal(rightmostValidXff, '198.51.100.22')

      const skipInvalidRightmostXff = await probeIp(
         {
            'cf-connecting-ip': 'unknown',
            'x-forwarded-for': '198.51.100.22, unknown',
            'x-real-ip': '192.0.2.9'
         },
         { remoteAddr: { hostname: '198.51.100.88' } }
      )
      assert.equal(skipInvalidRightmostXff, '198.51.100.88')

      const skipBlankXff = await probeIp({
         'x-forwarded-for': '   , 198.51.100.22',
         'x-real-ip': '192.0.2.15'
      })
      assert.equal(skipBlankXff, '198.51.100.22')

      const allUnknownFallsBackToSocket = await probeIp(
         {
            'cf-connecting-ip': 'unknown',
            'x-forwarded-for': 'unknown',
            'x-real-ip': 'unknown'
         },
         { remoteAddr: { hostname: '198.51.100.99' } }
      )
      assert.equal(allUnknownFallsBackToSocket, '198.51.100.99')
   })

   it('falls back to socket remoteAddr and clientAddress when no trusted forwarded header exists', async () => {
      const fromRemoteAddr = await probeIp(undefined, {
         remoteAddr: { hostname: '203.0.113.44' },
         clientAddress: { hostname: '203.0.113.55' }
      })
      assert.equal(fromRemoteAddr, '203.0.113.44')

      const fromClientAddress = await probeIp(undefined, {
         clientAddress: { hostname: '203.0.113.55' }
      })
      assert.equal(fromClientAddress, '203.0.113.55')
   })

   it('falls back to "shared" when neither forwarded headers nor socket address are available', async () => {
      assert.equal(await probeIp(), 'shared')

      process.env.TRUST_PROXY_FORWARDED = '1'
      assert.equal(await probeIp(), 'shared')
   })

   it('negative control: ignores spoofed proxy headers when TRUST_PROXY_FORWARDED is not "1"', async () => {
      const spoofedHeaders = {
         'cf-connecting-ip': '203.0.113.200',
         'x-forwarded-for': '198.51.100.200, 10.0.0.1',
         'x-real-ip': '192.0.2.200'
      }

      for (const trustValue of [undefined, '0', 'true']) {
         if (trustValue === undefined) {
            delete process.env.TRUST_PROXY_FORWARDED
         } else {
            process.env.TRUST_PROXY_FORWARDED = trustValue
         }

         assert.equal(
            await probeIp(spoofedHeaders),
            'shared',
            `spoofed headers must be ignored when TRUST_PROXY_FORWARDED=${String(trustValue)}`
         )

         assert.equal(
            await probeIp(spoofedHeaders, { remoteAddr: { hostname: '198.51.100.7' } }),
            '198.51.100.7',
            `socket address must win over spoofed headers when TRUST_PROXY_FORWARDED=${String(trustValue)}`
         )
      }
   })
})
