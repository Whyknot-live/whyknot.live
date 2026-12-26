/**
 * Who sells, as the law asks us to print it. The values live in data/seller.json and only the
 * owner may fill them: null means nobody has told us yet. Until every one is filled the site
 * keeps its old pages and checkout stays shut, whatever the deploy setting says.
 *
 * frontend and backend each hold this file and the JSON; sale-files.test.ts keeps them equal.
 */
import details from '../data/seller.json'

/** What each blank is called in the draft wording. */
export const SELLER_FIELDS = {
    ownerName: "owner's legal name",
    address: 'full address',
    supportEmail: 'support email',
    phone: 'phone number',
    udyam: 'Udyam number',
    gstin: 'GSTIN, or "Not registered for GST"',
    officerName: 'grievance officer: name',
    officerTitle: 'grievance officer: job title',
    officerEmail: 'grievance officer: email',
    officerPhone: 'grievance officer: phone',
    ownershipCheckTime: 'how long an ownership check can take',
    courtCity: 'city for the courts',
} as const

export type SellerField = keyof typeof SELLER_FIELDS
export type Seller = Record<SellerField, string | null>

const PLACEHOLDER = /[[\]<>]|^\s*(tbd|tbc|todo|xxx|unknown|none|null|n\/a|-+|\?+)\s*$/i
const present = (value: string | null): boolean => typeof value === 'string' && Boolean(value.trim()) && !PLACEHOLDER.test(value)

/** For letters and pages about a sale already made: a missing address to write to becomes our own; anything
 *  else that is missing stays missing, and its line is left out.
 *  Never use it to decide whether sales are open. */
export function sellerForPrint(seller: Seller): Seller {
    return Object.fromEntries(
        (Object.keys(SELLER_FIELDS) as SellerField[]).map((field) => [
            field,
            present(seller[field]) ? seller[field] : field.endsWith('Email') ? 'hello@whyknot.live' : null,
        ]),
    ) as Seller
}

/** What the owner really filled in. Whether anything may be sold is decided on this alone. */
export const SELLER: Seller = details

/** The names of the details still missing. Validation reads the raw file, not the print fallback. */
export function missingSellerDetails(seller: Seller = SELLER): string[] {
    return (Object.keys(SELLER_FIELDS) as SellerField[])
        .filter((field) => !present(seller[field]))
        .map((field) => SELLER_FIELDS[field])
}

export function isSellerComplete(seller: Seller = SELLER): boolean {
    return missingSellerDetails(seller).length === 0
}
