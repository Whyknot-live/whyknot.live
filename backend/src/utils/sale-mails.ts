/** The emails about money. Every one says how to cancel or get a refund. */
import { escapeHtml } from '../templates/newsletter-531'
import { getSiteBase, sendNewsletterEmail, type NewsletterEmailResult } from './email'
import { SELLER_NAME, isMonthly, priceOf, productLabel, rupees } from './sale-words'
import { monthEnd, refundEnds, type Purchase } from './sales'
import { SELLER, sellerForPrint } from './seller'

export type SaleMail = { to: string; subject: string; lines: string[] }
export type SendSaleMail = (mail: SaleMail) => Promise<NewsletterEmailResult>

export const cancelPageUrl = (): string => `${getSiteBase()}/cancel-or-refund/`

export const day = (at: Date): string =>
    at.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
export const moment = (at: Date): string =>
    `${day(at)}, ${at.toISOString().slice(11, 16)} UTC`

const asHtml = (line: string): string =>
    `<p>${escapeHtml(line).replace(/https:\/\/[^\s<]+/g, (url) => `<a href="${url}">${url}</a>`).replaceAll('\n', '<br>')}</p>`

export const sendSaleMail: SendSaleMail = ({ to, subject, lines }) =>
    sendNewsletterEmail({
        to,
        subject,
        html: `<html lang="en"><body>${lines.map(asHtml).join('')}</body></html>`,
        text: lines.join('\n\n'),
        tags: [{ name: 'category', value: 'sale' }],
    })

/** What was really paid; the list price only when no amount was kept. */
export const paidPrice = (sale: Pick<Purchase, 'amount' | 'product'>): string =>
    typeof sale.amount === 'number' ? rupees(sale.amount) : priceOf(sale.product)

const questions = () => `Questions: ${sellerForPrint(SELLER).supportEmail}.`
const said = (...parts: (string | null)[]) => parts.filter(Boolean).join(', ')
const seller = () => said(SELLER_NAME, sellerForPrint(SELLER).address)
/** Who handles a complaint, with only what is really known. */
const officer = () => {
    const { officerName, officerTitle, officerEmail, officerPhone } = sellerForPrint(SELLER)
    const who = said(officerName, officerTitle)
    return `${who ? `${who}: ` : ''}${said(officerEmail, officerPhone)}.`
}

export function paidMail(sale: Purchase): SaleMail {
    const { paidAt } = sale
    if (!paidAt) throw new Error('no payment date on record')
    const name = productLabel(sale.product)
    const price = paidPrice(sale)
    const back = `You can get all of this payment back until the end of ${day(refundEnds(paidAt))} (UTC)`
    const lines = [`You paid ${price} to ${SELLER_NAME} for ${name} on ${day(paidAt)}.`]
    if (isMonthly(sale.product)) {
        lines.push(`Your plan renews on ${day(monthEnd(sale))} for ${price}, and each month after, until you cancel or it has run for 12 months.`)
    }
    if (sale.slotDate) lines.push(`Your slot runs on ${day(new Date(`${sale.slotDate}T00:00:00Z`))} (UTC).`)
    lines.push(
        `Cancel or get a refund: ${cancelPageUrl()}\n${back}${sale.slotDate ? ', as long as your slot has not started' : ''}.`,
        `Order number: ${sale.order}. ${questions()}`,
        seller(),
    )
    return { to: sale.email, subject: isMonthly(sale.product) ? `You're on ${name}` : `You paid for ${name}`, lines }
}

/** A paid sponsor whose day was taken hears what happened and what happens to the money. */
export function slotConflictMail(sale: Purchase, reference: string): SaleMail {
    const name = productLabel(sale.product)
    return {
        to: sale.email,
        subject: `Your ${name} day was already taken`,
        lines: [
            `You paid ${paidPrice(sale)} for ${name}, but that day was taken a moment before your payment arrived.`,
            `The full amount comes back to the way you paid. Questions: ${sellerForPrint(SELLER).supportEmail}.`,
            `Order number: ${sale.order}. Reference: ${reference}.`,
        ],
    }
}

export function reminderMail(sale: Purchase): SaleMail {
    const name = productLabel(sale.product)
    return {
        to: sale.email,
        subject: `Your ${name} plan is still running`,
        lines: [
            `You pay ${paidPrice(sale)} a month. The next charge is on ${day(monthEnd(sale))}. Keep it and do nothing, or cancel here: ${cancelPageUrl()}`,
            `Order number: ${sale.order}. ${questions()}`,
        ],
    }
}

/** Sent to every address that is typed in, whether or not it ever paid: the page behind the link knows. */
export function linkMail(ask: { email: string; want: 'stop' | 'refund'; reference: string; askedAt: Date; pressedAt?: Date }, url: string): SaleMail {
    const what = ask.want === 'stop' ? 'stop a WhyKnot plan' : 'get a refund from WhyKnot'
    return {
        to: ask.email,
        subject: ask.want === 'stop' ? 'Confirm: stop your WhyKnot plan' : 'Confirm: your WhyKnot refund',
        lines: [
            `Someone used this address to ${what}. If it was you, open this link and confirm:\n${url}`,
            `We count your request from ${moment(ask.askedAt)}, when the button was ${ask.pressedAt ? 'first ' : ''}pressed. The link works for 7 days.`,
            `Reference: ${ask.reference}. If it was not you, ignore this email and nothing happens. ${questions()}`,
        ],
    }
}

export function complaintMail(ask: { email: string; reference: string; askedAt: Date }, url: string): SaleMail {
    return {
        to: ask.email,
        subject: `We got your report ${ask.reference}`,
        lines: [
            `Your report reached WhyKnot on ${moment(ask.askedAt)}. Your ticket number is ${ask.reference}.`,
            `We confirm it within 48 hours and settle it within one month.`,
            `Your copy of what was sent: ${url}`,
            officer(),
            'If you did not send this, ignore this email.',
        ],
    }
}

export function refundedMail(sale: Purchase, amount: string, reference: string, askedAt: Date, at: Date): SaleMail {
    return {
        to: sale.email,
        subject: 'Your WhyKnot refund is on its way',
        lines: [
            `We refunded ${amount} for ${productLabel(sale.product)} on ${moment(at)}, to the way you paid. You asked on ${moment(askedAt)}.`,
            'Your bank may take a few more days to show it. The paid features have stopped.',
            `Order number: ${sale.order}. Reference: ${reference}. ${questions()}`,
        ],
    }
}

export function stoppedMail(sale: Purchase, reference: string, askedAt: Date): SaleMail {
    return {
        to: sale.email,
        subject: `Your ${productLabel(sale.product)} plan is cancelled`,
        lines: [
            `You cancelled on ${moment(askedAt)}. The plan stays on until ${day(monthEnd(sale))} and you won't be charged again.`,
            `Order number: ${sale.order}. Reference: ${reference}. ${questions()}`,
        ],
    }
}

export function waitingMail(sale: Purchase, want: 'stop' | 'refund', reference: string, askedAt: Date): SaleMail {
    return {
        to: sale.email,
        subject: want === 'stop' ? 'We have your cancellation' : 'We have your refund request',
        lines: [
            `You asked on ${moment(askedAt)}, and that is the time that counts. A person will finish it${want === 'refund' ? ' and send any refund you are due within 7 working days' : ', and any later charge will be paid back'}.`,
            `Order number: ${sale.order}. Reference: ${reference}. ${questions()}`,
        ],
    }
}

/** To the grievance officer: something needs a person. */
export function officerMail(subject: string, lines: string[]): SaleMail {
    return { to: String(sellerForPrint(SELLER).officerEmail), subject: `WhyKnot: ${subject}`, lines }
}
