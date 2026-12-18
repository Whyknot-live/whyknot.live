import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { escapeXml } from './xml';

describe('escapeXml', () => {
    it('escapes all five XML special characters', () => {
        assert.equal(
            escapeXml(`<tag attr="a&b" single='c'>`),
            '&lt;tag attr=&quot;a&amp;b&quot; single=&apos;c&apos;&gt;',
        );
    });

    it('returns plain text and empty strings unchanged', () => {
        assert.equal(escapeXml(''), '');
        assert.equal(escapeXml('https://www.whyknot.live/sites/linear'), 'https://www.whyknot.live/sites/linear');
    });

    it('escapes repeated occurrences throughout a string', () => {
        assert.equal(escapeXml('a & b & c < d > e'), 'a &amp; b &amp; c &lt; d &gt; e');
    });
});
