import {
    createWebGLLifecycle,
    registerLazyWebGLMount,
    releaseWebGLMountGuard,
} from '../webgl-lifecycle';

export type ThreeModule = typeof import('three');
export type RoomEnvironmentCtor = typeof import('three/addons/environments/RoomEnvironment.js').RoomEnvironment;

export interface HeroPrismOptions {
    loadDeps?: () => Promise<{ THREE: ThreeModule; RoomEnvironment: RoomEnvironmentCtor }>;
}

export function prismTheme(): 'light' | 'dark' {
    const saved = document.documentElement.getAttribute('data-theme');
    if (saved === 'light' || saved === 'dark') return saved;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function makeTypeTexture(line: string): { canvas: HTMLCanvasElement; redraw: () => void } {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 256;
    const ctx = c.getContext('2d');
    const draw = (theme: string) => {
        if (!ctx) return;
        ctx.clearRect(0, 0, c.width, c.height);
        ctx.font = "italic 700 120px 'Bebas Neue', system-ui, sans-serif";
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = theme === 'dark' ? '#c5efe9' : '#092a28';
        ctx.fillText(line, c.width / 2, c.height / 2 + 6);
    };
    draw(prismTheme());
    return { canvas: c, redraw: () => draw(prismTheme()) };
}

export async function mountPrism(
    stage: HTMLElement,
    options: HeroPrismOptions = {},
    mountSignal?: AbortSignal
): Promise<void> {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const conn = (navigator as unknown as { connection?: { saveData?: boolean } }).connection;
    if (conn && conn.saveData === true) return;
    if (!('WebGLRenderingContext' in window)) return;

    const loadDeps =
        options.loadDeps ??
        (async () => {
            const THREE = await import('three');
            const envModule = await import('three/addons/environments/RoomEnvironment.js');
            return { THREE, RoomEnvironment: envModule.RoomEnvironment };
        });

    let THREE: ThreeModule | null = null;
    let RoomEnvironment: RoomEnvironmentCtor | null = null;
    try {
        const deps = await loadDeps();
        THREE = deps.THREE;
        RoomEnvironment = deps.RoomEnvironment;
    } catch {
        releaseWebGLMountGuard(stage);
        return;
    }
    if (!THREE || !RoomEnvironment || mountSignal?.aborted || !stage.isConnected) return;

    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    stage.appendChild(canvas);

    let renderer: InstanceType<ThreeModule['WebGLRenderer']> | null = null;
    try {
        renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    } catch {
        canvas.remove();
        releaseWebGLMountGuard(stage);
        return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    camera.position.set(0, 0, 6.2);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;

    // Back plane: canvas-texture copy of the italic line: this is what the glass bends.
    const line = stage.getAttribute('data-line') || 'worth a click.';
    const typeTex = makeTypeTexture(line);
    const typeMap = new THREE.CanvasTexture(typeTex.canvas);
    typeMap.colorSpace = THREE.SRGBColorSpace;
    typeMap.anisotropy = 4;
    const typePlane = new THREE.Mesh(
        new THREE.PlaneGeometry(4.6, 1.15),
        new THREE.MeshBasicMaterial({ map: typeMap, transparent: true, opacity: 0.95, depthWrite: false })
    );
    typePlane.position.set(0, -0.15, -1.4);
    scene.add(typePlane);

    // The knot: brand mark as procedural glass with physical optical refraction.
    const knot = new THREE.Mesh(
        new THREE.TorusKnotGeometry(0.95, 0.3, 220, 36),
        new THREE.MeshPhysicalMaterial({
            color: 0xffffff,
            metalness: 0,
            roughness: 0.06,
            transmission: 1,
            thickness: 1.4,
            ior: 1.45,
            clearcoat: 1,
            clearcoatRoughness: 0.08,
            iridescence: 0.32,
            iridescenceIOR: 1.3,
            attenuationColor: new THREE.Color(0x2fddcc),
            attenuationDistance: 2.4,
            specularIntensity: 1,
            envMapIntensity: 1.1,
        })
    );
    knot.position.set(0.55, 0.1, 0.4);
    scene.add(knot);

    // Key + rim lighting so the glass reads on both themes.
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(3, 4, 5);
    scene.add(key);
    const rim = new THREE.PointLight(0x2dd4bf, 18, 20);
    rim.position.set(-3.5, -1.5, 2.5);
    scene.add(rim);

    // Sparse sparkles: one quiet layer, not a particle explosion.
    const N = 170;
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
        pos[i * 3] = (Math.random() - 0.5) * 7;
        pos[i * 3 + 1] = (Math.random() - 0.5) * 4.4;
        pos[i * 3 + 2] = -1 + Math.random() * 2.4;
    }
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const sparks = new THREE.Points(
        sparkGeo,
        new THREE.PointsMaterial({ color: 0x5eead4, size: 0.022, transparent: true, opacity: 0.65, depthWrite: false })
    );
    scene.add(sparks);

    const resize = () => {
        const w = Math.max(1, stage.clientWidth);
        const h = Math.max(1, stage.clientHeight);
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
    };
    resize();
    let ro: ResizeObserver | null = null;
    if ('ResizeObserver' in window) {
        ro = new ResizeObserver(resize);
        ro.observe(stage);
    }

    const pointer = { x: 0, y: 0, tx: 0, ty: 0 };

    const themeObs = new MutationObserver(() => {
        typeTex.redraw();
        typeMap.needsUpdate = true;
        const dark = prismTheme() === 'dark';
        rim.intensity = dark ? 22 : 12;
        sparks.material.opacity = dark ? 0.7 : 0.45;
    });
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    let scrollY = 0;
    const controller = createWebGLLifecycle({
        host: stage,
        guardElement: stage,
        renderer,
        scene,
        mode: 'three',
        trackScroll: true,
        onFrame: ({ elapsed: t, scrollY: currentScrollY, innerHeight }) => {
            pointer.x += (pointer.tx - pointer.x) * 0.045;
            pointer.y += (pointer.ty - pointer.y) * 0.045;
            scrollY += (currentScrollY - scrollY) * 0.04;
            const turn = scrollY / innerHeight;

            knot.rotation.y = t * 0.16 + pointer.x * 0.55 + turn * 1.2;
            knot.rotation.x = Math.sin(t * 0.22) * 0.18 - pointer.y * 0.3;
            knot.position.y = 0.1 + Math.sin(t * 0.5) * 0.07;
            sparks.rotation.y = t * 0.014 + pointer.x * 0.05;
            camera.position.x += (pointer.x * 0.28 - camera.position.x) * 0.04;
            camera.position.y += (-pointer.y * 0.2 - camera.position.y) * 0.04;
            camera.lookAt(0.3, 0, 0);
            renderer.render(scene, camera);
        },
        onDispose: () => {
            canvas.remove();
            stage.setAttribute('data-prism', '');
            stage.removeAttribute('data-prism-done');
        },
    });

    controller.trackObserver(ro);
    controller.trackObserver(themeObs);
    controller.trackDisposable(pmrem);
    controller.trackDisposable(envTarget);
    controller.trackDisposable(roomEnv);

    if (window.matchMedia('(pointer: fine)').matches) {
        stage.addEventListener(
            'pointermove',
            (e: MouseEvent) => {
                const r = stage.getBoundingClientRect();
                const width = r.width || 1;
                const height = r.height || 1;
                pointer.tx = ((e.clientX - r.left) / width - 0.5) * 2;
                pointer.ty = ((e.clientY - r.top) / height - 0.5) * 2;
            },
            { passive: true, signal: controller.signal }
        );
        stage.addEventListener(
            'pointerleave',
            () => {
                pointer.tx = 0;
                pointer.ty = 0;
            },
            { signal: controller.signal }
        );
    }

    stage.setAttribute('data-prism', 'live');
}

export function initPrisms(options: HeroPrismOptions = {}): void {
    document.querySelectorAll('[data-prism]:not([data-prism-done])').forEach((stage) => {
        if (!(stage instanceof HTMLElement)) return;
        const registered = registerLazyWebGLMount(stage, {
            rootMargin: '240px',
            onMount: (signal) => mountPrism(stage, options, signal),
        });
        if (registered) {
            stage.setAttribute('data-prism-done', 'true');
        }
    });
}

export function bootPrisms(): void {
    const run = () => initPrisms();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', run);
    } else {
        run();
    }
    document.addEventListener('astro:page-load', run);
}
