/**
 * Every sign-in and claim number, in one place, each a server setting with its default here.
 * Jay has NOT approved the defaults: they are recommendations.
 * A day is a UTC day. A visitor is a network address (an IPv6 /64).
 */
import crypto from 'node:crypto'
import { MAKER_MAIL_SLOTS_COLLECTION } from './maker-handle'

/** A whole number from 1 up, or the default: a typing slip must not remove or zero a limit. */
function setting(name: string, fallback: number): number {
    const value = process.env[name]?.trim() ?? ''
    return /^[1-9]\d{0,5}$/.test(value) ? Number(value) : fallback
}

export const mailCaps = () => ({
    perAddressPerDay: setting('MAKER_MAIL_PER_ADDRESS_PER_DAY', 5),
    /** Below the mail plan's 100 a day, so sign-in cannot use up every other email. */
    overallPerDay: setting('MAKER_MAIL_OVERALL_PER_DAY', 60),
    /** So one visitor cannot use up another maker's five, or everyone's sixty. */
    perVisitorAddressPerDay: setting('MAKER_MAIL_PER_VISITOR_ADDRESS_PER_DAY', 3),
    perVisitorPerDay: setting('MAKER_MAIL_PER_VISITOR_PER_DAY', 10),
})

export const claimStartCaps = () => ({
    perVisitorPerDay: setting('MAKER_CLAIM_PER_VISITOR_PER_DAY', 5),
    /** Each start sends one email, so sign-in (60) and claims (30) stay below the plan's 100. */
    overallPerDay: setting('MAKER_CLAIM_OVERALL_PER_DAY', 30),
})

/** Emails a stranger can cause to one address each day, per kind of email. */
export const inboxMailCap = () => setting('MAIL_PER_INBOX_PER_DAY', 3)

export const DAY_MS = 24 * 60 * 60 * 1000

export interface SlotStore {
    updateOne(
        filter: Record<string, unknown>,
        update: Record<string, unknown>,
        options?: { upsert: boolean }
    ): Promise<unknown>
}

/**
 * Takes one slot, or says there is none. The unique index on `key` makes it atomic: when the
 * row exists and the filter refuses it, the upsert cannot insert a second one.
 */
export async function takeSlot(
    slots: SlotStore,
    filter: Record<string, unknown>,
    update: Record<string, unknown>
): Promise<boolean> {
    try {
        await slots.updateOne(filter, update, { upsert: true })
        return true
    } catch (err) {
        if (typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 11000) return false
        throw err
    }
}

/** Takes a slot under each cap in turn, and stops at the first that is full. */
export async function withinDailyCaps(
    db: { collection(name: string): unknown },
    at: Date,
    caps: Array<[string, number]>
): Promise<boolean> {
    const slots = db.collection(MAKER_MAIL_SLOTS_COLLECTION) as SlotStore
    const expiresAt = new Date(at.getTime() + DAY_MS)
    const day = at.toISOString().slice(0, 10)
    for (const [key, cap] of caps) {
        const taken = await takeSlot(
            slots,
            { key: `day:${day}:${key}`, count: { $lt: cap } },
            { $inc: { count: 1 }, $set: { expiresAt } }
        )
        if (!taken) return false
    }
    return true
}

/** Whether one more email of this kind may go to this address today, whoever asked for it. */
export function mayMailInbox(db: { collection(name: string): unknown }, kind: 'claim' | 'newsletter' | 'watch', email: string): Promise<boolean> {
    return withinDailyCaps(db, new Date(), [[`inbox:${kind}:${email}`, inboxMailCap()]])
}

/** One IPv6 customer holds a whole /64, so the /64 is the visitor. */
function visitorNetwork(ip: string): string {
    if (!ip.includes(':')) return ip
    // An IPv4 address written as IPv6 is still that one address.
    if (ip.includes('.')) return ip.slice(ip.lastIndexOf(':') + 1)
    const [head, tail] = ip.toLowerCase().split('::')
    const front = head ? head.split(':') : []
    const back = tail ? tail.split(':') : []
    const groups = [...front, ...Array(Math.max(0, 8 - front.length - back.length)).fill('0'), ...back]
    return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':')
}

/** The visitor as stored: never the address itself. With no proxy setting every visitor reads as
 *  'shared', and a visitor cap would then be a cap on all, so there is none. */
export function visitorKey(ip: string, secret: string): string | null {
    return ip === 'shared' ? null : crypto.createHmac('sha256', secret).update(visitorNetwork(ip)).digest('hex')
}
