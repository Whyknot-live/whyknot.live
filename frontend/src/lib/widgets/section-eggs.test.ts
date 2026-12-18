import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { flushMicrotasks, setupDom, type DomTestEnv } from './dom-test-helper';
import { initSectionEgg, type ThreeModule } from './section-eggs';

function createFakeThree() {
    let renderCount = 0;
    let lastVertexCount = 0;
    const THREE = {
        AdditiveBlending: 2,
        Scene: class {
            add() {}
        },
        PerspectiveCamera: class {
            aspect = 1;
            position = { z: 0 };
            updateProjectionMatrix() {}
        },
        WebGLRenderer: class {
            setSize() {}
            setPixelRatio() {}
            render() {
                renderCount += 1;
            }
        },
        BufferGeometry: class {
            setAttribute(_name: string, attr: { array: Float32Array }) {
                lastVertexCount = attr.array.length / 3;
            }
        },
        BufferAttribute: class {
            array: Float32Array;
            constructor(arr: Float32Array) {
                this.array = arr;
            }
        },
        PointsMaterial: function PointsMaterial() {},
        Points: class {
            rotation = { x: 0, y: 0, z: 0 };
        },
    } as unknown as ThreeModule;
    return {
        THREE,
        getRenderCount: () => renderCount,
        getVertexCount: () => lastVertexCount,
    };
}

describe('SectionEggs controller', () => {
    let env: DomTestEnv | null = null;

    afterEach(async () => {
        if (env) {
            await env.cleanup();
            env = null;
        }
    });

    it('skips initialization when prefers-reduced-motion is enabled', () => {
        env = setupDom({
            html: `<div data-section-egg data-particles="32"><canvas></canvas></div>`,
            reducedMotion: true,
        });
        const io = env.installIntersectionObserver();

        initSectionEgg();
        const root = document.querySelector('[data-section-egg]') as HTMLElement;
        assert.strictEqual(root.hasAttribute('data-egg-mounted'), false);
        assert.strictEqual(io.instances.length, 0);
    });

    it('mounts particle lattice lazily on intersection with configured particle count and responds to rAF', async () => {
        env = setupDom({
            html: `<div data-section-egg data-particles="24"><canvas></canvas></div>`,
            reducedMotion: false,
        });
        const io = env.installIntersectionObserver();
        const raf = env.installRafQueue();
        const stub = createFakeThree();

        initSectionEgg({ loadThree: async () => stub.THREE });
        const root = document.querySelector('[data-section-egg]') as HTMLElement;
        assert.strictEqual(root.getAttribute('data-egg-mounted'), 'true');
        assert.strictEqual(stub.getRenderCount(), 0);

        io.trigger(root, true);
        await flushMicrotasks();

        assert.strictEqual(stub.getVertexCount(), 24);
        assert.strictEqual(stub.getRenderCount(), 1, 'initial frame renders immediately');
        assert.strictEqual(raf.pending(), 1);

        raf.flushNext();
        assert.strictEqual(stub.getRenderCount(), 2);

        // Re-running initSectionEgg is idempotent
        initSectionEgg({ loadThree: async () => stub.THREE });
        assert.strictEqual(io.instances.length, 1);
    });
});
