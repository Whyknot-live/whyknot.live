/**
 * Linear-time HTML tag and attribute scanning utilities.
 *
 * Avoids multi-quantifier or backtracking regexes over untrusted HTML documents
 * so malformed or adversarial inputs up to 1 MB execute in strict O(n) time.
 */

function isTagNameBoundary(code: number): boolean {
    return (
        code === 32 || // ' '
        code === 9 || // '\t'
        code === 10 || // '\n'
        code === 13 || // '\r'
        code === 12 || // '\f'
        code === 62 || // '>'
        code === 47 // '/'
    )
}

function isTagStartChar(code: number): boolean {
    return (
        (code >= 65 && code <= 90) || // A-Z
        (code >= 97 && code <= 122) || // a-z
        code === 47 || // '/'
        code === 33 // '!'
    )
}

/**
 * Find the index of the next HTML tag start (`<[a-zA-Z/!]`) before `limit`,
 * or -1 if none exists before `limit`.
 */
function findNextTagStartBefore(html: string, fromIndex: number, limit: number): number {
    let searchPos = fromIndex
    while (searchPos < limit) {
        const lt = html.indexOf('<', searchPos)
        if (lt === -1 || lt >= limit) return -1
        if (lt + 1 < limit && isTagStartChar(html.charCodeAt(lt + 1))) {
            return lt
        }
        searchPos = lt + 1
    }
    return -1
}

/**
 * Extract all closed HTML opening tags matching `tagName` (case-insensitive)
 * in strict O(n) time using `indexOf` with a cached closing-bracket cursor.
 */
export function extractHtmlTags(html: string, tagName: string, lowerHtml?: string): string[] {
    const tags: string[] = []
    const lower = lowerHtml ?? html.toLowerCase()
    const needle = `<${tagName.toLowerCase()}`
    const needleLen = needle.length
    let pos = 0
    let nextClose = -1

    while (pos < lower.length) {
        const start = lower.indexOf(needle, pos)
        if (start === -1) break

        const afterTag = start + needleLen
        if (afterTag >= lower.length || !isTagNameBoundary(lower.charCodeAt(afterTag))) {
            pos = afterTag
            continue
        }

        if (nextClose < afterTag) {
            nextClose = html.indexOf('>', afterTag)
            if (nextClose === -1) break
        }

        const nestedTagStart = findNextTagStartBefore(html, afterTag, nextClose)
        if (nestedTagStart !== -1) {
            pos = nestedTagStart
            continue
        }

        tags.push(html.slice(start, nextClose + 1))
        pos = nextClose + 1
    }

    return tags
}

/**
 * Extract the first closed HTML opening tag matching `tagName` (case-insensitive)
 * in strict O(n) time.
 */
export function extractFirstHtmlTag(
    html: string,
    tagName: string,
    lowerHtml?: string
): string | null {
    const lower = lowerHtml ?? html.toLowerCase()
    const needle = `<${tagName.toLowerCase()}`
    const needleLen = needle.length
    let pos = 0
    let nextClose = -1

    while (pos < lower.length) {
        const start = lower.indexOf(needle, pos)
        if (start === -1) break

        const afterTag = start + needleLen
        if (afterTag >= lower.length || !isTagNameBoundary(lower.charCodeAt(afterTag))) {
            pos = afterTag
            continue
        }

        if (nextClose < afterTag) {
            nextClose = html.indexOf('>', afterTag)
            if (nextClose === -1) break
        }

        const nestedTagStart = findNextTagStartBefore(html, afterTag, nextClose)
        if (nestedTagStart !== -1) {
            pos = nestedTagStart
            continue
        }

        return html.slice(start, nextClose + 1)
    }

    return null
}

/**
 * Extract the raw inner text of the first `<title>...</title>` element
 * in strict O(n) time.
 */
export function extractTitleText(html: string, lowerHtml?: string): string {
    const lower = lowerHtml ?? html.toLowerCase()
    const openNeedle = '<title'
    const closeNeedle = '</title>'
    let pos = 0
    let nextClose = -1

    while (pos < lower.length) {
        const start = lower.indexOf(openNeedle, pos)
        if (start === -1) return ''

        const afterTag = start + openNeedle.length
        if (afterTag >= lower.length || !isTagNameBoundary(lower.charCodeAt(afterTag))) {
            pos = afterTag
            continue
        }

        if (nextClose < afterTag) {
            nextClose = html.indexOf('>', afterTag)
            if (nextClose === -1) return ''
        }

        const nestedTagStart = findNextTagStartBefore(html, afterTag, nextClose)
        if (nestedTagStart !== -1) {
            pos = nestedTagStart
            continue
        }

        const closeIdx = lower.indexOf(closeNeedle, nextClose + 1)
        if (closeIdx === -1) return ''

        return html.slice(nextClose + 1, closeIdx)
    }

    return ''
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export interface ExtractHtmlAttrOptions {
    /** When true, only match single- or double-quoted attribute values. */
    quotedOnly?: boolean
    /** When false, preserve leading/trailing whitespace in the attribute value. Defaults to true. */
    trim?: boolean
}

const attrRegexCache = new Map<string, RegExp>()

function getAttrRegex(attrName: string, quotedOnly: boolean): RegExp {
    const key = `${attrName.toLowerCase()}:${quotedOnly ? 'q' : 'a'}`
    let re = attrRegexCache.get(key)
    if (!re) {
        const escaped = escapeRegExp(attrName)
        re = quotedOnly
            ? new RegExp(`(?:^|[\\s/])${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i')
            : new RegExp(`(?:^|[\\s/])${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>"']+))`, 'i')
        attrRegexCache.set(key, re)
    }
    return re
}

/**
 * Extract an attribute value from a single closed HTML tag string.
 * Enforces an attribute-name boundary so e.g. `data-name` does not match `name`.
 */
export function extractHtmlAttr(
    tag: string,
    attrName: string,
    options: ExtractHtmlAttrOptions = {}
): string | null {
    const { quotedOnly = false, trim = true } = options
    const match = tag.match(getAttrRegex(attrName, quotedOnly))
    if (!match) return null
    const raw = match[1] ?? match[2] ?? match[3] ?? ''
    return trim ? raw.trim() : raw
}
