import { trackPointerGeometry } from '../pointer-geometry';

export type ThreeModule = typeof import('three');

export interface SectionEggOptions {
    loadThree?: () => Promise<ThreeModule>;
}

export async function startSectionEggThree(
    canvas: HTMLCanvasElement,
    count: number,
    options: SectionEggOptions = {}
): Promise<boolean> {
    const loadThree = options.loadThree ?? (() => import('three'));
    try {
        const THREE = await loadThree();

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

        const disposePointer = trackPointerGeometry(canvas, {
            eventTarget: window,
            onFrame({ x, y, rect }) {
                if (!rect.width || !rect.height) return;
                targetMouseX = (x / rect.width) * 2 - 1;
                targetMouseY = -((y / rect.height) * 2 - 1);
            },
        });

        let reqId = 0;
        const animate = () => {
            mouseX += (targetMouseX - mouseX) * 0.05;
            mouseY += (targetMouseY - mouseY) * 0.05;

            points.rotation.y += 0.0008;
            points.rotation.x = mouseY * 0.15;
            points.rotation.z = mouseX * 0.15;

            renderer.render(scene, camera);
            reqId = requestAnimationFrame(animate);
        };

        animate();

        const onResize = () => {
            if (!canvas.parentElement) return;
            const w = canvas.parentElement.clientWidth || 1;
            const h = canvas.parentElement.clientHeight || 200;
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            renderer.setSize(w, h, false);
        };

        window.addEventListener('resize', onResize, { passive: true });
        document.addEventListener(
            'astro:before-swap',
            () => {
                disposePointer();
                window.removeEventListener('resize', onResize);
                cancelAnimationFrame(reqId);
            },
            { once: true }
        );
        return true;
    } catch {
        // WebGL not supported or dynamic import failed gracefully
        return false;
    }
}

export function initSectionEgg(options: SectionEggOptions = {}): void {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const roots = document.querySelectorAll('[data-section-egg]:not([data-egg-mounted])');
    roots.forEach((root) => {
        root.setAttribute('data-egg-mounted', 'true');
        const canvas = root.querySelector('canvas');
        if (!(canvas instanceof HTMLCanvasElement)) return;
        const count = parseInt((root as HTMLElement).dataset.particles || '48', 10);

        if ('IntersectionObserver' in window) {
            const observer = new IntersectionObserver(
                ([entry]) => {
                    if (entry?.isIntersecting) {
                        observer.disconnect();
                        void startSectionEggThree(canvas, count, options);
                    }
                },
                { threshold: 0.05 }
            );
            observer.observe(root);
        } else {
            void startSectionEggThree(canvas, count, options);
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
