import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const component = readFileSync(new URL('./MakerLaunchRow.astro', import.meta.url), 'utf8');

test('passes the launch day to BoostButton like LaunchRow does', () => {
    assert.match(
        component,
        /<BoostButton\s+boosts=\{launch\.votes\}\s+slug=\{launch\.slug\}\s+launchDay=\{launch\.publishedAt\}\s*\/>/,
    );
});
