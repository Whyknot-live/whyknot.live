import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { flushMicrotasks, setupDom, type DomTestEnv } from './dom-test-helper';
import { initKnots, type ThreeModule } from './hero-knot';

function createFakeThree(options: { throwRenderer?: boolean } = {}) {
    let renderCount = 0;
    let loopFn: (() => void) | null = null;
    const fakeThree = {
        WebGLRenderer: class {
            constructor() {
                if (options.throwRenderer) throw new Error('no webgl context');
            }
            setPixelRatio() {}
            setSize() {}
            setAnimationLoop(fn: () => void) {
                loopFn = fn;
            }
            render() {
                renderCount += 1;
            }
        },
        Scene: class {
            rotation = { x: 0, y: 0 };
            add() {}
        },
        PerspectiveCamera: class {
            aspect = 1;
            position = { set() {} };
            updateProjectionMatrix() {}
        },
        LineSegments: class {
            rotation = { x: 0, y: 0 };
        },
        WireframeGeometry: function WireframeGeometry() {},
        TorusKnotGeometry: function TorusKnotGeometry() {},
        LineBasicMaterial: function LineBasicMaterial() {},
        Points: class {
            rotation = { x: 0, y: 0 };
        },
        PointsMaterial: function PointsMaterial() {},
    } as unknown as ThreeModule;
    return {
        fakeThree,
        getRenderCount: () => renderCount,
        stepFrame: () => loopFn?.(),
    };
}

function knotHtml(id = 'k1', webgl = true, interactive = true): string {
    return `
        <figure
            id="${id}"
            data-knot
            ${webgl ? 'data-webgl="true"' : 'data-static="true"'}
            ${interactive ? 'role="button" tabindex="0"' : ''}
        >
            <span data-knot-egg hidden>Secret pun</span>
        </figure>
    `;
}

describe('HeroKnot controller', () => {
    let env: DomTestEnv | null = null;

    afterEach(async () => {
        if (env) {
            await env.cleanup();
            env = null;
        }
    });

    it('reveals hidden egg on third click or Enter/Space and notifies WhyKnotToast', async () => {
        env = setupDom({ html: knotHtml('k-egg', false, true), reducedMotion: true });
        const toasts: Array<{ msg: string; tone?: string }> = [];
        window.WhyKnotToast = { show: (msg, tone) => toasts.push({ msg, tone }) };

        const origInfo = console.info;
        console.info = () => {};
        try {
            await initKnots();

            const mount = document.getElementById('k-egg') as HTMLElement;
            const egg = mount.querySelector('[data-knot-egg]') as HTMLElement;

            mount.click();
            mount.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
            assert.strictEqual(egg.hidden, true, 'stays hidden before third pull');

            mount.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
            assert.strictEqual(egg.hidden, false, 'reveals on third pull');
            assert.strictEqual(mount.getAttribute('data-untangled'), 'true');
            assert.strictEqual(toasts.length, 1);
            assert.strictEqual(toasts[0].tone, 'success');
        } finally {
            console.info = origInfo;
        }
    });

    it('skips WebGL under reduced motion or missing WebGLRenderingContext, and mounts lazily on intersection', async () => {
        // Reduced motion skips WebGL
        env = setupDom({ html: knotHtml('k-rm', true, false), reducedMotion: true });
        (window as unknown as Record<string, unknown>).WebGLRenderingContext = function () {};
        let loadCalls = 0;
        await initKnots({
            loadThree: async () => {
                loadCalls += 1;
                return createFakeThree().fakeThree;
            },
        });
        assert.strictEqual(loadCalls, 0);
        await env.cleanup();

        // Normal motion + IntersectionObserver mounts canvas and steps animation loop
        env = setupDom({ html: knotHtml('k-live', true, false), reducedMotion: false });
        (window as unknown as Record<string, unknown>).WebGLRenderingContext = function () {};
        const io = env.installIntersectionObserver();
        env.installResizeObserver();
        const stub = createFakeThree();

        await initKnots({ loadThree: async () => stub.fakeThree });
        const mount = document.getElementById('k-live') as HTMLElement;
        assert.strictEqual(mount.querySelector('canvas'), null, 'does not mount before intersection');

        io.trigger(mount, true);
        await flushMicrotasks();

        assert.strictEqual(mount.getAttribute('data-knot'), 'live');
        assert.ok(mount.querySelector('canvas'), 'mounts canvas after intersection');
        stub.stepFrame();
        assert.strictEqual(stub.getRenderCount(), 1);
    });

    it('removes canvas gracefully when WebGLRenderer throws and enforces max-2 live knots cap', async () => {
        env = setupDom({
            html: `
                <figure data-knot="live"></figure>
                <figure data-knot="live"></figure>
                ${knotHtml('k-third', true, false)}
            `,
            reducedMotion: false,
        });
        (window as unknown as Record<string, unknown>).WebGLRenderingContext = function () {};
        let loadCalls = 0;
        await initKnots({
            loadThree: async () => {
                loadCalls += 1;
                return createFakeThree().fakeThree;
            },
        });
        assert.strictEqual(loadCalls, 0, 'third knot stays poster when two live knots already exist');
        await env.cleanup();

        // Renderer error removes canvas cleanly
        env = setupDom({ html: knotHtml('k-err', true, false), reducedMotion: false });
        const io = env.installIntersectionObserver();
        (window as unknown as Record<string, unknown>).WebGLRenderingContext = function () {};
        const stub = createFakeThree({ throwRenderer: true });
        await initKnots({ loadThree: async () => stub.fakeThree });
        const mount = document.getElementById('k-err') as HTMLElement;
        io.trigger(mount, true);
        await flushMicrotasks();
        assert.strictEqual(mount.querySelector('canvas'), null);
        assert.strictEqual(stub.getRenderCount(), 0);
    });
});
