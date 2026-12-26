import { createClient, RedisClientType, type RedisModules } from 'redis'
import { redisLogger } from './logger'

// The client is pinned to RESP2 (see RESP: 2 below), but the bare
// RedisClientType defaults its RESP parameter to 3, so spell the pinned
// type exactly: modules/functions/scripts/type-mapping as inferred.
type PinnedRedisClient = RedisClientType<RedisModules, {}, {}, 2, {}>
type PinnedRedisClientOptions = Parameters<typeof createClient<RedisModules, {}, {}, 2, {}>>[0]
export type RedisClientFactory = (options: PinnedRedisClientOptions) => PinnedRedisClient

const defaultRedisClientFactory: RedisClientFactory = (options) => createClient(options)

// Redis only keeps rate-limit counts, so nothing here may stop the server or hold a request.
// There is one connection. When it fails in any way it is dropped, counting moves to memory
// (utils/rate-limit.ts), and a timer tries again with growing pauses until Redis is back.
const CONNECT_TIMEOUT_MS = 5000
const ANSWER_TIMEOUT_MS = 400 // Redis may sit in another region
const FIRST_PAUSE_MS = 1000
const LONGEST_PAUSE_MS = 5 * 60 * 1000
// A connection must last this long before the pauses start small again, or a Redis that
// accepts and drops us would be retried, and logged, every second.
const STEADY_MS = 60 * 1000

let redisUrl: string | null = null
let redisClient: PinnedRedisClient | null = null // set only while Redis answers
let connectingClient: PinnedRedisClient | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null
let pauseMs = FIRST_PAUSE_MS
let connectedAt = 0
let reportedDown = false
let redisClientFactory: RedisClientFactory = defaultRedisClientFactory

export function setRedisClientFactoryForTests(factory: RedisClientFactory | null): void {
  redisClientFactory = factory ?? defaultRedisClientFactory
}

export function resetRedisStateForTests(): void {
  redisUrl = null
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null

  const connected = redisClient
  const connecting = connectingClient
  redisClient = null
  connectingClient = null
  close(connected)
  if (connecting !== connected) close(connecting)

  pauseMs = FIRST_PAUSE_MS
  connectedAt = 0
  reportedDown = false
  redisClientFactory = defaultRedisClientFactory
}

/** Starts using Redis in the background. Returns at once and never throws. */
export function startRedis(url: string): void {
  if (redisUrl) return
  redisUrl = url
  void connect()
}

export function redisStatus(): 'up' | 'down' | 'off' {
  if (!redisUrl) return 'off'
  return redisClient ? 'up' : 'down'
}

async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms)
  })
  try {
    return await Promise.race([work, limit])
  } finally {
    clearTimeout(timer)
  }
}

async function connect(): Promise<void> {
  retryTimer = null
  const url = redisUrl
  if (!url) return

  let client: PinnedRedisClient | null = null
  try {
    client = redisClientFactory({
      url,
      // redis 6 defaults to RESP3; pin RESP2 to preserve v5 reply shapes
      // (migration guide sanctions this while migrating; RESP3 needs server verification).
      RESP: 2,
      // Fail a command straight away when disconnected, instead of queueing it.
      disableOfflineQueue: true,
      socket: { connectTimeout: CONNECT_TIMEOUT_MS, reconnectStrategy: false }
    })
    const opened = client
    connectingClient = opened

    // Without a listener an error on the client would end the process.
    opened.on('error', (err: Error) => drop(opened, err))
    opened.on('end', () => drop(opened, new Error('connection closed')))

    await within(opened.connect(), CONNECT_TIMEOUT_MS)
    if (connectingClient === opened) connectingClient = null

    if (redisUrl !== url) { // shut down while connecting
      close(opened)
      return
    }

    redisClient = opened
    connectedAt = Date.now()
    reportedDown = false
    redisLogger.info('Redis is up, rate limits are counted there')
  } catch (err) {
    if (connectingClient === client) connectingClient = null
    close(client)
    retryLater(err)
  }
}

function close(client: PinnedRedisClient | null): void {
  try {
    client?.destroy()
  } catch {
    // Already closed.
  }
}

/** Stops using a connection that failed. Late events from an older one are ignored. */
function drop(client: PinnedRedisClient, err: unknown): void {
  if (client !== redisClient) return
  redisClient = null
  if (Date.now() - connectedAt >= STEADY_MS) pauseMs = FIRST_PAUSE_MS
  close(client)
  retryLater(err)
}

function retryLater(err: unknown): void {
  if (!redisUrl) return
  if (retryTimer) clearTimeout(retryTimer)

  const error = err instanceof Error ? err.message || err.name : 'Unknown error'
  if (reportedDown) {
    redisLogger.debug('Redis still down', { error })
  } else {
    reportedDown = true
    redisLogger.warn('Redis is down, rate limits are counted in memory until it returns', { error })
  }

  retryTimer = setTimeout(() => void connect(), pauseMs)
  retryTimer.unref?.()
  pauseMs = Math.min(pauseMs * 2, LONGEST_PAUSE_MS)
}

export function getRedisClient(): PinnedRedisClient {
  if (!redisClient || !redisClient.isOpen) {
    throw new Error('Redis is not connected')
  }
  return redisClient
}

export async function disconnectRedis(): Promise<void> {
  redisUrl = null
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null

  const connected = redisClient
  const connecting = connectingClient
  redisClient = null
  connectingClient = null
  close(connected)
  if (connecting !== connected) close(connecting)

  pauseMs = FIRST_PAUSE_MS
  connectedAt = 0
  reportedDown = false
}

/**
 * Counts one request in Redis. Null means Redis could not say, quickly enough or at all.
 */
export async function countInRedis(
  key: string,
  windowSeconds: number,
  nowFn: () => number = Date.now
): Promise<{ count: number; resetAt: number } | null> {
  const client = redisClient
  if (!client) return null
  if (!client.isOpen) {
    drop(client, new Error('connection closed'))
    return null
  }

  const redisKey = `rl:${key}` // Shorter key to save memory
  try {
    const results = await within(client.multi().incr(redisKey).ttl(redisKey).exec(), ANSWER_TIMEOUT_MS)
    const count = Number(results[0])
    let ttl = Number(results[1])
    if (ttl < 0) {
      ttl = windowSeconds
      await within(client.expire(redisKey, windowSeconds), ANSWER_TIMEOUT_MS)
    }
    return { count, resetAt: nowFn() + ttl * 1000 }
  } catch (err) {
    drop(client, err)
    return null
  }
}

/**
 * Cache helper for storing data with TTL
 * Optimized for free tier with shorter default TTLs
 */
export async function cacheSet(
  key: string,
  value: string,
  ttlSeconds: number = 300 // Default 5 minutes (reduced from no limit)
): Promise<void> {
  const client = getRedisClient()
  const redisKey = `c:${key}` // Shorter prefix

  await client.setEx(redisKey, ttlSeconds, value)
}

/**
 * Cache helper for retrieving data
 */
export async function cacheGet(key: string): Promise<string | null> {
  const client = getRedisClient()
  const redisKey = `c:${key}`
  return await client.get(redisKey)
}

/**
 * Delete cached data
 */
export async function cacheDelete(key: string): Promise<void> {
  const client = getRedisClient()
  const redisKey = `c:${key}`
  await client.del(redisKey)
}

/**
 * Check if key exists in cache
 */
export async function cacheExists(key: string): Promise<boolean> {
  const client = getRedisClient()
  const redisKey = `c:${key}`
  const exists = await client.exists(redisKey)
  return exists === 1
}

/**
 * Session storage helper
 * Optimized for free tier with shorter TTL and keys
 */
export async function sessionSet(
  sessionId: string,
  data: Record<string, unknown>,
  ttlSeconds: number = 3600 // Default 1 hour (reduced from 24h)
): Promise<void> {
  const client = getRedisClient()
  const key = `s:${sessionId}` // Shorter prefix
  await client.setEx(key, ttlSeconds, JSON.stringify(data))
}

/**
 * Session retrieval helper
 */
export async function sessionGet(sessionId: string): Promise<Record<string, unknown> | null> {
  const client = getRedisClient()
  const key = `s:${sessionId}`
  const data = await client.get(key)

  if (!data) return null

  try {
    return JSON.parse(data)
  } catch {
    return null
  }
}

/**
 * Delete session
 */
export async function sessionDelete(sessionId: string): Promise<void> {
  const client = getRedisClient()
  const key = `s:${sessionId}`
  await client.del(key)
}

/** Asks Redis whether it still answers, so a hung one is noticed without waiting for traffic. */
export async function checkRedisHealth(): Promise<boolean> {
  const client = redisClient
  if (!client) return false
  if (!client.isOpen) {
    drop(client, new Error('connection closed'))
    return false
  }

  try {
    await within(client.ping(), ANSWER_TIMEOUT_MS)
    return true
  } catch (err) {
    drop(client, err)
    return false
  }
}
