/**
 * JSON-LD serialisation that is safe inside an inline <script>.
 *
 * A scanned site's own copy can contain `</script>`, and `Head.astro` writes the graph with
 * `set:html`, so `JSON.stringify` alone would let that text close the script element and run
 * whatever follows it (https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html,
 * "JSON in HTML"). Escaping `<`, `>`, `&` and the two JavaScript line separators keeps the JSON
 * valid and keeps a `<` from ever ending the script element. The parser turns each escape back into
 * the original character, so no data is lost.
 */
export function serializeJsonLd(value: unknown): string {
    const json = JSON.stringify(value);
    if (json === undefined) return '';
    return json
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}
