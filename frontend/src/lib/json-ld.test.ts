import { describe, it } from 'node:test';
import assert from 'node:assert';
import { serializeJsonLd } from './json-ld';

describe('serializeJsonLd', () => {
    // A scanned site can serve this as its meta description; the extractor keeps it and the profile
    // page puts it in the JSON-LD graph. Unescaped, the first `</script>` ends the script element.
    it('never lets a </script> in the data close the script element', () => {
        const hostile = { description: '</script><script>alert(document.domain)</script>' };
        const serialised = serializeJsonLd(hostile);
        assert.strictEqual(serialised.includes('</script'), false);
        assert.strictEqual(serialised.includes('<'), false);
        assert.strictEqual(serialised.includes('>'), false);
        assert.ok(serialised.includes('\\u003c/script\\u003e'));
        // Negative control: plain JSON.stringify does contain the closing tag.
        assert.ok(JSON.stringify(hostile).includes('</script'));
    });

    it('keeps the data intact after a JSON parse', () => {
        const hostile = { description: '</script><script>alert(1)</script>' };
        const parsed = JSON.parse(serializeJsonLd(hostile)) as typeof hostile;
        assert.strictEqual(parsed.description, hostile.description);
    });

    it('escapes ampersands and the two JavaScript line separators', () => {
        const serialised = serializeJsonLd({ text: 'a & b\u2028c\u2029d' });
        assert.strictEqual(serialised.includes('&'), false);
        assert.strictEqual(serialised.includes('\u2028'), false);
        assert.strictEqual(serialised.includes('\u2029'), false);
        assert.strictEqual((JSON.parse(serialised) as { text: string }).text, 'a & b\u2028c\u2029d');
    });

    it('returns an empty string for a value JSON cannot represent', () => {
        assert.strictEqual(serializeJsonLd(undefined), '');
    });
});
