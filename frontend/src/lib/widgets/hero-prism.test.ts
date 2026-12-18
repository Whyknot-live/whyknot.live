import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { flushMicrotasks, setupDom, type DomTestEnv } from './dom-test-helper';
import { initPrisms, prismTheme, type RoomEnvironmentCtor, type ThreeModule } from './hero-prism';

function createFakePrismDeps() {
    let renderCount = 0;
    let loopFn: (() => void) | null = null;
    let rimLight: { intensity: number } | null = null;
    const THREE = {
        ACESFilmicToneMapping: 1,
        SRGBColorSpace: 'srgb',
        WebGLRenderer: class {
            toneMapping = 0;
            toneMappingExposure = 1;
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
            environment: unknown = null;
            add() {}
        },
        PerspectiveCamera: class {
            aspect = 1;
            position = { x: 0, y: 0, z: 0, set() {} };
            updateProjectionMatrix() {}
            lookAt() {}
        },
        PMREMGenerator: class {
            fromScene() {
                return { texture: {} };
            }
        },
        CanvasTexture: class {
            colorSpace = '';
            anisotropy = 1;
            needsUpdate = false;
        },
        PlaneGeometry: function PlaneGeometry() {},
        MeshBasicMaterial: function MeshBasicMaterial() {},
        Mesh: class {
            position = { x: 0, y: 0, z: 0, set() {} };
            rotation = { x: 0, y: 0, z: 0 };
        },
        TorusKnotGeometry: function TorusKnotGeometry() {},
        MeshPhysicalMaterial: function MeshPhysicalMaterial() {},
        Color: function Color() {},
        DirectionalLight: class {
            position = { set() {} };
        },
        PointLight: function PointLight() {
            const inst = { intensity: 18, position: { set() {} } };
            rimLight = inst;
            return inst;
        },
        BufferGeometry: class {
            setAttribute() {}
        },
        BufferAttribute: function BufferAttribute() {},
        PointsMaterial: class {
            opacity = 0.65;
        },
        Points: class {
            rotation = { y: 0 };
            material = { opacity: 0.65 };
        },
        Clock: class {
            getElapsedTime() {
                return 1.0;
            }
        },
    } as unknown as ThreeModule;
    const RoomEnvironment = function RoomEnvironment() {} as unknown as RoomEnvironmentCtor;
    return {
        deps: { THREE, RoomEnvironment },
        getRenderCount: () => renderCount,
        getRimIntensity: () => rimLight?.intensity ?? 0,
        stepFrame: () => loopFn?.(),
    };
}

describe('HeroPrism controller', () => {
    let env: DomTestEnv | null = null;

    afterEach(async () => {
        if (env) {
            await env.cleanup();
            env = null;
        }
    });

    it('resolves prismTheme from data-theme attribute or prefers-color-scheme', () => {
        env = setupDom({ colorSchemeDark: true });
        assert.strictEqual(prismTheme(), 'dark');
        document.documentElement.setAttribute('data-theme', 'light');
        assert.strictEqual(prismTheme(), 'light');
    });

    it('mounts prism lazily on IntersectionObserver, updates on theme mutation, and respects reduced motion', async () => {
        env = setupDom({
            html: `<div class="prism-stage" id="prism" data-prism data-line="worth a click."></div>`,
            reducedMotion: false,
        });
        (window as unknown as Record<string, unknown>).WebGLRenderingContext = function () {};
        const io = env.installIntersectionObserver();
        env.installResizeObserver();
        const stub = createFakePrismDeps();

        initPrisms({ loadDeps: async () => stub.deps });
        const stage = document.getElementById('prism') as HTMLElement;
        assert.strictEqual(stage.getAttribute('data-prism-done'), 'true');
        assert.strictEqual(stage.querySelector('canvas'), null);

        io.trigger(stage, true);
        await flushMicrotasks();

        assert.strictEqual(stage.getAttribute('data-prism'), 'live');
        assert.ok(stage.querySelector('canvas'));
        stub.stepFrame();
        assert.strictEqual(stub.getRenderCount(), 1);

        // Mutating data-theme updates rim light intensity via MutationObserver
        document.documentElement.setAttribute('data-theme', 'dark');
        await flushMicrotasks();
        assert.strictEqual(stub.getRimIntensity(), 22);

        document.documentElement.setAttribute('data-theme', 'light');
        await flushMicrotasks();
        assert.strictEqual(stub.getRimIntensity(), 12);
    });

    it('stays poster-only under prefers-reduced-motion', async () => {
        env = setupDom({
            html: `<div class="prism-stage" id="prism-rm" data-prism data-line="worth a click."></div>`,
            reducedMotion: true,
        });
        (window as unknown as Record<string, unknown>).WebGLRenderingContext = function () {};
        const io = env.installIntersectionObserver();
        let loaded = false;

        initPrisms({
            loadDeps: async () => {
                loaded = true;
                return createFakePrismDeps().deps;
            },
        });
        const stage = document.getElementById('prism-rm') as HTMLElement;
        io.trigger(stage, true);
        await flushMicrotasks();

        assert.strictEqual(loaded, false);
        assert.strictEqual(stage.querySelector('canvas'), null);
    });
});
