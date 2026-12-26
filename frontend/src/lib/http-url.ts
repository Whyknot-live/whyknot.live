/** Only a public web address can become a link; credentials never belong in one we publish. */
export function isHttpUrl(value: unknown): value is string {
    if (typeof value !== 'string') return false
    try {
        const parsed = new URL(value)
        return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
            && parsed.username === ''
            && parsed.password === ''
    } catch {
        return false
    }
}
