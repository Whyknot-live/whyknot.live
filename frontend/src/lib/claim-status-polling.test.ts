import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { setupDom } from './widgets/dom-test-helper';

type Transpiler = new (opts: { loader: 'ts' }) => { transformSync(src: string): string };

it('pauses claim reads when hidden, in flight, or unmounted; restores exactly one poller', async () => {
    const env = setupDom({ html: '<div data-claim-status="demo" data-poll-ms="20"><span data-claim-badge></span></div><p data-claim-label="demo">Initial</p>' });
    const source = readFileSync(new URL('../components/ClaimStatus.astro', import.meta.url), 'utf8');
    const script = /<script>([\s\S]*?)<\/script>/.exec(source)![1].replace('import.meta.env.PUBLIC_API_BASE_URL', JSON.stringify('http://localhost:10000'));
    const { Transpiler } = (globalThis as unknown as { Bun: { Transpiler: Transpiler } }).Bun;
    const js = new Transpiler({ loader: 'ts' }).transformSync(script);
    const timers = new Map<number, () => void>();
    let nextId = 0;
    env.window.setInterval = ((cb: () => void) => { timers.set(++nextId, cb); return nextId; }) as unknown as typeof env.window.setInterval;
    env.window.clearInterval = ((id: number) => { timers.delete(id); }) as unknown as typeof env.window.clearInterval;
    let hidden = false;
    Object.defineProperty(env.document, 'visibilityState', { get: () => hidden ? 'hidden' : 'visible' });
    let reads = 0;
    let release: (() => void) | undefined;
    let hold = false;
    env.stubFetch(async () => {
        reads++;
        if (hold) await new Promise<void>(resolve => { release = resolve; });
        return Response.json({ claim: { status: reads === 1 ? 'approved' : 'rejected' } });
    });
    const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));
    const tick = () => { for (const callback of [...timers.values()]) callback(); };
    try {
        new Function(js)();
        env.dispatchPageLoad();
        await flush();
        assert.equal(reads, 1);
        hidden = true;
        env.document.dispatchEvent(new Event('visibilitychange'));
        tick();
        await flush();
        assert.equal(reads, 1, 'hidden views must not poll');
        hidden = false;
        env.document.dispatchEvent(new Event('visibilitychange'));
        env.window.dispatchEvent(new env.window.Event('pagehide'));
        tick();
        await flush();
        assert.equal(reads, 1, 'cached pages stay suspended');
        env.window.dispatchEvent(new env.window.Event('pageshow'));
        env.window.dispatchEvent(new env.window.Event('pageshow'));
        assert.equal(timers.size, 1);
        hold = true;
        tick(); tick(); tick();
        assert.equal(reads, 2, 'coalesce overlapping ticks');
        const label = env.document.querySelector('[data-claim-label]')!;
        label.textContent = 'Next page';
        env.document.dispatchEvent(new Event('astro:before-swap'));
        assert.equal(timers.size, 0);
        release?.();
        await flush();
        tick();
        assert.equal(reads, 2, 'a removed component does not poll');
        assert.equal(label.textContent, 'Next page', 'a retired response cannot render');
    } finally {
        release?.();
        await env.cleanup();
    }
});
