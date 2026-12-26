import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { safePath } from './safe-path';

describe('safePath', () => {
    it('drops the code of a report, with or without the slash, and keeps every other address', () => {
        assert.equal(safePath('/screener/report/scan_a1b2/'), '/screener/report/');
        assert.equal(safePath('https://www.whyknot.live/screener/report/scan_a1b2'), 'https://www.whyknot.live/screener/report/');
        assert.equal(safePath('https://www.whyknot.live/screener/report/scan_a1b2:12:4'), 'https://www.whyknot.live/screener/report/:12:4');
        assert.equal(safePath('/pricing/'), '/pricing/');
    });
});
