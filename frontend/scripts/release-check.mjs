// Run before a release, from a full clone: fails when "Last updated" is older
// than the last change to a policy page.
import { execFileSync } from 'node:child_process'
import { POLICY_UPDATED, isStale } from '../src/lib/policy-date.ts'

const pages = ['privacy-policy', 'cookie-policy', 'terms-of-service'].map((p) => `src/pages/${p}.astro`)
const root = new URL('..', import.meta.url)
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()

// A page edited and not yet committed counts as changed today.
const lastChange = git('status', '--porcelain', '--', ...pages)
    ? new Date().toISOString().slice(0, 10)
    : git('log', '-1', '--format=%cs', '--', ...pages)

if (!lastChange) {
    console.error('release check: no history for the policy pages (shallow clone?)')
    process.exit(1)
}
if (isStale(POLICY_UPDATED, lastChange)) {
    console.error(`release check FAILED: "Last updated" is ${POLICY_UPDATED}, a policy page changed ${lastChange}. Set POLICY_UPDATED in src/lib/policy-date.ts.`)
    process.exit(1)
}
console.info(`release check: policy date ${POLICY_UPDATED}, last change ${lastChange}`)
