/** The address a sponsored link may open: a web address or a path on this site. Anything else is null. */
export function safeSponsorHref(url: string | undefined): string | null {
    if (!url) return null
    try {
        // The base resolves a path the way a browser does, so `//other.site` is seen as another host.
        const parsed = new URL(url, 'https://this-site.invalid')
        if (parsed.host === 'this-site.invalid') return url.startsWith('/') ? url : null
        const absolute = /^https?:\/\//i.test(url)
        return absolute ? url : null
    } catch {
        return null
    }
}
