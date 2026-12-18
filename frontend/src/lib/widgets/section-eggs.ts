import {
    createWebGLLifecycle,
    registerLazyWebGLMount,
    releaseWebGLMountGuard,
    type LazyWebGLMountContext,
    type WebGLLifecycleController,
} from '../webgl-lifecycle';

export type ThreeModule = typeof import('three');

export interface SectionEggOptions {
    loadThree?: () => Promise<ThreeModule>;
}

interface SectionEggMountContext {
    root?: HTMLElement;
    signal?: AbortSignal;
    lazy?: LazyWebGLMountContext;
}

export async function startSectionEggThree(
    canvas: HTMLCanvasElement,
    count: number,
    options: SectionEggOptions = {},
    mountContext?: SectionEggMountContext
): Promise<boolean> {
    const loadThree = options.loadThree ?? (() => import('three'));
    const root = mountContext?.root ?? canvas.parentElement ?? canvas;
    try {
        const THREE = await loadThree();
        if (mountContext?.signal?.aborted || !root.isConnected) return false;

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(60, (canvas.clientWidth || 1) / (canvas.clientHeight || 1), 0.1, 1000);
        camera.position.z = 80;

        const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
        renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));

        // Particles geometry
        const geometry = new THREE.BufferGeometry();
        const positions = new Float32Array(count * 3);

        for (let i = 0; i < count; i++) {
            positions[i * 3] = (Math.random() - 0.5) * 120;
            positions[i * 3 + 1] = (Math.random() - 0.5) * 80;
            positions[i * 3 + 2] = (Math.random() - 0.5) * 40;
        }

        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

        // Turquoise / Teal particle material
        const material = new THREE.PointsMaterial({
            color: 0x20c5b5,
            size: 2.2,
            transparent: true,
            opacity: 0.65,
            blending: THREE.AdditiveBlending,
        });

        const points = new THREE.Points(geometry, material);
        scene.add(points);

        let mouseX = 0;
        let mouseY = 0;
        let targetMouseX = 0;
        let targetMouseY = 0;

        const onMouseMove = (e: MouseEvent) => {
            const rect = canvas.getBoundingClientRect();
            const width = rect.width || 1;
            const height = rect.height || 1;
            targetMouseX = ((e.clientX - rect.left) / width) * 2 - 1;
            targetMouseY = -(((e.clientY - rect.top) / height) * 2 - 1);
        };

        const onResize = () => {
            if (!canvas.parentElement) return;
            const w = canvas.parentElement.clientWidth || 1;
            const h = canvas.parentElement.clientHeight || 200;
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            renderer.setSize(w, h, false);
        };

        let controller: WebGLLifecycleController | null = null;
        const sharedObserver = mountContext?.lazy?.takeObserver((visible) => {
            controller?.setVisible(visible);
        });

        controller = createWebGLLifecycle({
            host: root,
            guardElement: root,
            renderer,
            scene,
            mode: 'raf',
            immediateFirstFrame: true,
            observeIntersection: !sharedObserver,
            intersectionOptions: { threshold: 0.05 },
            onFrame: () => {
                mouseX += (targetMouseX - mouseX) * 0.05;
                mouseY += (targetMouseY - mouseY) * 0.05;

                points.rotation.y += 0.0008;
                points.rotation.x = mouseY * 0.15;
                points.rotation.z = mouseX * 0.15;

                renderer.render(scene, camera);
            },
            onDispose: () => {
                root.removeAttribute('data-egg-mounted');
            },
        });

        if (sharedObserver) {
            controller.trackObserver(sharedObserver);
        }
        window.addEventListener('mousemove', onMouseMove, { passive: true, signal: controller.signal });
        window.addEventListener('resize', onResize, { passive: true, signal: controller.signal });
        return true;
    } catch {
        releaseWebGLMountGuard(root);
        // WebGL not supported or dynamic import failed gracefully
        return false;
    }
}

export function initSectionEgg(options: SectionEggOptions = {}): void {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const roots = document.querySelectorAll('[data-section-egg]:not([data-egg-mounted])');
    roots.forEach((root) => {
        if (!(root instanceof HTMLElement)) return;
        const canvas = root.querySelector('canvas');
        if (!(canvas instanceof HTMLCanvasElement)) return;
        const count = parseInt(root.dataset.particles || '48', 10);

        const registered = registerLazyWebGLMount(root, {
            threshold: 0.05,
            keepObserver: true,
            onMount: async (signal, lazy) => {
                await startSectionEggThree(canvas, count, options, { root, signal, lazy });
            },
        });
        if (registered) {
            root.setAttribute('data-egg-mounted', 'true');
        }
    });
}

export function bootSectionEgg(): void {
    const run = () => initSectionEgg();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', run);
    } else {
        run();
    }
    document.addEventListener('astro:page-load', run);
}
