// Run before checkout opens: fails while any detail of the seller is missing, and names each one.
// The site itself may be released without them; it then keeps the old pages and sells nothing.
import { missingSellerDetails } from '../src/lib/seller.ts'

const missing = missingSellerDetails()
if (missing.length) {
    console.error(`sales check FAILED: ${missing.length} details missing in src/data/seller.json (and its copy in backend/src/data):`)
    for (const name of missing) console.error(`  - ${name}`)
    process.exit(1)
}
console.info('sales check: every seller detail is filled in')
