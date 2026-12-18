/**
 * Escape XML text and attribute values (`<`, `>`, `&`, `"`, `'`).
 * Shared across XML feed/sitemap builders so every XML endpoint encodes entities identically.
 */
const XML_ENTITIES: Record<string, string> = {
    '<': '&lt;',
    '>': '&gt;',
    '&': '&amp;',
    '"': '&quot;',
    "'": '&apos;',
};

export function escapeXml(value: string): string {
    return value.replace(/[<>&"']/g, (character) => XML_ENTITIES[character] ?? character);
}
