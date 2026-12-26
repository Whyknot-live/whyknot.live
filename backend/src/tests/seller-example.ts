import { SELLER, type Seller } from '../utils/seller'

/** Invented details, for tests only. */
export const EXAMPLE_SELLER: Seller = {
    ownerName: 'Test Owner', address: '1 Test Street, Testville 000000, India', supportEmail: 'help@example.com',
    phone: '+91 00000 00000', udyam: 'UDYAM-XX-00-0000000', gstin: 'Not registered for GST',
    officerName: 'Test Officer', officerTitle: 'Owner', officerEmail: 'officer@example.com', officerPhone: '+91 00000 00001',
    ownershipCheckTime: '2 working days', courtCity: 'Testville',
}

/** Fills the seller's details for one test run, and puts the real ones back. */
export function withSeller(hooks: { before: (f: () => void) => void; after: (f: () => void) => void }): void {
    const real = { ...SELLER }
    hooks.before(() => { Object.assign(SELLER, EXAMPLE_SELLER) })
    hooks.after(() => { Object.assign(SELLER, real) })
}
