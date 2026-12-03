/**
 * whyknot.live inbound mail relay — a Cloudflare Email Worker.
 *
 * Cloudflare Email Routing owns the MX for the domain and hands each received message to this
 * worker. The worker does exactly one thing: it forwards the RAW message to our Bun API, which
 * parses MIME, normalises it, dedupes it and files it in Mongo.
 *
 * It does NOT parse MIME and must never start. A free-plan Worker has 10 ms of CPU per
 * invocation (developers.cloudflare.com/workers/platform/limits/), and Cloudflare's own email
 * documentation warns that complex handlers hit EXCEEDED_CPU. Everything expensive happens on
 * our API, which has no such bar.
 *
 * Contract with the API (backend/src/routes/mail.ts):
 *   POST ${MAIL_API_URL}/internal/mail
 *   x-wyknot-mail-secret: <MAIL_INBOUND_SECRET>   the shared secret, constant-time checked
 *   x-wyknot-from / x-wyknot-to / x-wyknot-size    the SMTP envelope the worker saw
 *   body: the raw RFC822 bytes, exactly as received, read once from message.raw
 *
 * Retries: a non-2xx answer or a network failure throws, which is how Cloudflare is asked to
 * deliver again. The API is idempotent on Message-ID + recipient, so a retry files nothing new.
 * Nothing here uses ctx.waitUntil: the SMTP reply is never held open by background work.
 */

const MAX_MESSAGE_BYTES = 25 * 1024 * 1024
const SECRET_HEADER = 'x-wyknot-mail-secret'

/** One structured line per message: id, from, to, size, outcome. Never a body. */
function logLine(fields) {
  console.log(JSON.stringify({ event: 'mail.relay', ...fields }))
}

export default {
  async email(message, env, _ctx) {
    const from = message.from || ''
    const to = message.to || ''
    const size = typeof message.rawSize === 'number' ? message.rawSize : 0
    const messageId = message.headers.get('message-id') || ''
    const base = { messageId, from, to, size }

    if (!env.MAIL_API_URL) {
      logLine({ ...base, outcome: 'relay-failed', reason: 'MAIL_API_URL is not set' })
      throw new Error('MAIL_API_URL is not set')
    }
    if (!env.MAIL_INBOUND_SECRET) {
      logLine({ ...base, outcome: 'relay-failed', reason: 'MAIL_INBOUND_SECRET is not set' })
      throw new Error('MAIL_INBOUND_SECRET is not set')
    }

    // 25 MiB is Cloudflare's own inbound ceiling. A larger message can never be filed, so
    // dropping it is the only outcome that does not retry forever.
    if (size > MAX_MESSAGE_BYTES) {
      logLine({ ...base, outcome: 'refused-too-large' })
      return
    }

    let raw
    try {
      // message.raw is a single-use stream: read it exactly once, straight into the POST body.
      raw = await new Response(message.raw).arrayBuffer()
    } catch (error) {
      logLine({ ...base, outcome: 'relay-failed', reason: 'raw stream read failed' })
      throw error
    }

    let response
    try {
      response = await fetch(`${env.MAIL_API_URL.replace(/\/+$/, '')}/internal/mail`, {
        method: 'POST',
        headers: {
          [SECRET_HEADER]: env.MAIL_INBOUND_SECRET,
          'content-type': 'application/octet-stream',
          'x-wyknot-from': from,
          'x-wyknot-to': to,
          'x-wyknot-size': String(raw.byteLength),
        },
        body: raw,
      })
    } catch (error) {
      logLine({ ...base, outcome: 'relay-failed', reason: 'fetch failed' })
      throw error
    }

    if (!response.ok) {
      logLine({ ...base, outcome: 'relay-failed', status: response.status })
      throw new Error(`mail api answered ${response.status}`)
    }

    logLine({ ...base, outcome: 'relayed', status: response.status })
  },
}
