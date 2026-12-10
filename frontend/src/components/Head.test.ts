import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const headSource = readFileSync(
  fileURLToPath(new URL('./Head.astro', import.meta.url)),
  'utf8',
);

describe('Head.astro critical rendering path', () => {
  it('places essential meta tags before the production analytics block', () => {
    const charsetIndex = headSource.indexOf('<meta charset="utf-8" />');
    const viewportIndex = headSource.indexOf(
      '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    );
    const colorSchemeIndex = headSource.indexOf(
      '<meta name="color-scheme" content="light dark" />',
    );
    const analyticsIndex = headSource.indexOf('{isProduction && (');

    assert.ok(charsetIndex > -1, 'expected <meta charset="utf-8" />');
    assert.ok(viewportIndex > charsetIndex, 'expected viewport after charset');
    assert.ok(colorSchemeIndex > viewportIndex, 'expected color-scheme after viewport');
    assert.ok(
      analyticsIndex > colorSchemeIndex,
      'expected essential meta tags before production analytics block',
    );
  });

  it('keeps Consent Mode v2 inline initialization before the async gtag script', () => {
    const consentIndex = headSource.indexOf("gtag('consent', 'default'");
    const gtagScriptIndex = headSource.indexOf(
      'https://www.googletagmanager.com/gtag/js?id=',
    );

    assert.ok(consentIndex > -1, 'expected Consent Mode v2 default call');
    assert.ok(
      gtagScriptIndex > consentIndex,
      'expected Consent Mode v2 initialization before async gtag script',
    );
  });

  it('loads Google Fonts asynchronously without mutating rel to stylesheet', () => {
    assert.ok(
      !headSource.includes('fontLink.rel = "stylesheet"'),
      'must not synchronously mutate fontLink.rel to stylesheet',
    );
    assert.ok(
      !headSource.includes('id="font-preload"'),
      'must not use the old #font-preload preload link',
    );

    assert.match(
      headSource,
      /<link\s+rel="stylesheet"\s+href=\{googleFontsUrl\}\s+media="print"/,
      'expected non-blocking stylesheet link with media="print"',
    );

    assert.ok(
      headSource.includes('fontLink.media = "all"'),
      'expected script to switch font link media to "all"',
    );
    assert.ok(
      headSource.includes('if (fontLink.sheet)'),
      'expected script to handle stylesheets already loaded before listener attaches',
    );
    assert.ok(
      headSource.includes('addEventListener("load"'),
      'expected script to attach load listener to activate fonts',
    );

    assert.ok(
      headSource.includes('<link rel="preconnect" href="https://fonts.googleapis.com" />'),
      'expected preconnect hint for fonts.googleapis.com',
    );
    assert.ok(
      headSource.includes('<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />'),
      'expected preconnect hint for fonts.gstatic.com',
    );
    assert.match(
      headSource,
      /<noscript[\s\S]*?<link[\s\S]*?href=\{googleFontsUrl\}[\s\S]*?rel="stylesheet"[\s\S]*?\/>[\s\S]*?<\/noscript\s*>/,
      'expected noscript stylesheet fallback',
    );
  });

  it('omits unused Outfit weight 300 while keeping Bebas Neue, Caveat, and display=swap', () => {
    assert.ok(
      !headSource.includes('Outfit:wght@300'),
      'must not request unused Outfit weight 300',
    );
    assert.ok(
      headSource.includes(
        'https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Caveat:wght@400..700&family=Outfit:wght@400;500;600;700&display=swap',
      ),
      'expected Bebas Neue, Caveat 400..700, Outfit 400-700, and display=swap',
    );
  });
});
