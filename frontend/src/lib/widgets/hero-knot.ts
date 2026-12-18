import { trackPointerGeometry } from '../pointer-geometry';

export type ThreeModule = typeof import('three');

export interface HeroKnotOptions {
    loadThree?: () => Promise<ThreeModule>;
}

interface NavigatorWithConnection extends Navigator {
    connection?: { saveData?: boolean };
}

/* Pull-the-string egg: third nudge reveals the hidden note. */
export function bindKnotEgg(mount: HTMLElement): void {
    if (mount.hasAttribute('data-egg-bound')) return;
    mount.setAttribute('data-egg-bound', 'true');
    if (mount.getAttribute('role') !== 'button') return;
    let pulls = 0;
    const pull = () => {
        pulls += 1;
        const egg = mount.querySelector('[data-knot-egg]');
        if (egg instanceof HTMLElement && pulls >= 3) {
            egg.hidden = false;
            mount.setAttribute('data-untangled', 'true');
            console.info('You pulled the thread three times. The knot yields.');
            const win = window as unknown as { WhyKnotToast?: { show: (msg: string, tone?: string) => void } };
            win.WhyKnotToast?.show('The knot yields. A hidden thread untangled.', 'success');
        }
        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches && typeof mount.animate === 'function') {
            mount
                .animate(
                    [
                        { transform: 'rotate(0deg)' },
                        { transform: 'rotate(1.2deg)' },
                        { transform: 'rotate(-1.2deg)' },
                        { transform: 'rotate(0deg)' },
                    ],
                    { duration: 320 }
                )
                ?.finished?.catch(() => {});
        }
    };
    mount.addEventListener('click', pull);
    mount.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            pull();
        }
    });
}

export async function mountKnotWebGL(mount: HTMLElement, options: HeroKnotOptions = {}): Promise<void> {
    // Poster stays for reduced motion, data-saver, or WebGL absence.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const connection = (navigator as NavigatorWithConnection).connection;
    if (connection && connection.saveData === true) return;
    if (!('WebGLRenderingContext' in window)) return;
    // At most two live knots per page — the rest stay hand-tied posters.
    const live = document.querySelectorAll('[data-knot="live"]').length;
    if (live >= 2) return;

    const loadThree = options.loadThree ?? (() => import('three'));

    let started = false;
    const start = async () => {
        if (started) return;
        started = true;
        let THREE: ThreeModule | null = null;
        try {
            THREE = await loadThree();
        } catch {
            return; // network hiccup: poster remains, page unaffected
        }
        if (!THREE) return;

        const canvas = document.createElement('canvas');
        canvas.setAttribute('aria-hidden', 'true');
        mount.appendChild(canvas);
        mount.setAttribute('data-knot', 'live');

        let renderer: InstanceType<ThreeModule['WebGLRenderer']> | null = null;
        try {
            renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        } catch {
            canvas.remove();
            return;
        }
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
        camera.position.set(0, 0, 6.4);

        const knot = new THREE.LineSegments(
            new THREE.WireframeGeometry(new THREE.TorusKnotGeometry(1.35, 0.38, 260, 36)),
            new THREE.LineBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.85 })
        );
        const dust = new THREE.Points(
            new THREE.TorusKnotGeometry(1.35, 0.38, 120, 18),
            new THREE.PointsMaterial({ color: 0x4dafe6, size: 0.035, transparent: true, opacity: 0.7 })
        );
        scene.add(knot);
        scene.add(dust);

        const finePointer = window.matchMedia('(pointer: fine)').matches;
        let targetX = 0;
        let targetY = 0;
        const disposePointer = finePointer
            ? trackPointerGeometry(mount, {
                  onFrame({ x, y, rect }) {
                      if (!rect.width || !rect.height) return;
                      targetX = (x / rect.width - 0.5) * 0.6;
                      targetY = (y / rect.height - 0.5) * 0.6;
                  },
                  onLeave() {
                      targetX = 0;
                      targetY = 0;
                  },
              })
            : () => {};

        const resize = () => {
            const width = mount.clientWidth || 1;
            const height = mount.clientHeight || 1;
            renderer.setSize(width, height, false);
            camera.aspect = width / height;
            camera.updateProjectionMatrix();
        };
        resize();
        let resizeObserver: ResizeObserver | null = null;
        if ('ResizeObserver' in window) {
            resizeObserver = new ResizeObserver(resize);
            resizeObserver.observe(mount);
        }

        document.addEventListener(
            'astro:before-swap',
            () => {
                disposePointer();
                resizeObserver?.disconnect();
            },
            { once: true }
        );

        let visible = true;
        if ('IntersectionObserver' in window) {
            const visibility = new IntersectionObserver((entries) => {
                entries.forEach((entry) => {
                    visible = entry.isIntersecting;
                });
            });
            visibility.observe(mount);
        }

        let currentX = 0;
        let currentY = 0;
        renderer.setAnimationLoop(() => {
            if (!visible || document.hidden) return;
            knot.rotation.x += 0.0016;
            knot.rotation.y += 0.0022;
            dust.rotation.x -= 0.0009;
            dust.rotation.y -= 0.0013;
            currentX += (targetX - currentX) * 0.04;
            currentY += (targetY - currentY) * 0.04;
            scene.rotation.y = currentX;
            scene.rotation.x = currentY;
            renderer.render(scene, camera);
        });
    };

    const IO = window.IntersectionObserver;
    if (typeof IO === 'function') {
        const io = new IO(
            (entries, observer) => {
                entries.forEach((entry) => {
                    if (entry.isIntersecting) {
                        observer.disconnect();
                        void start();
                    }
                });
            },
            { rootMargin: '240px' }
        );
        io.observe(mount);
    } else {
        await start();
    }
}

export async function initKnots(options: HeroKnotOptions = {}): Promise<void> {
    const mounts = Array.from(document.querySelectorAll('[data-knot]'));
    for (const mount of mounts) {
        if (!(mount instanceof HTMLElement)) continue;
        if (!mount.hasAttribute('data-knot-done')) {
            mount.setAttribute('data-knot-done', 'true');
            bindKnotEgg(mount);
            if (mount.hasAttribute('data-webgl')) {
                await mountKnotWebGL(mount, options);
            }
        }
    }
}

export function bootKnots(): void {
    const run = () => {
        void initKnots();
    };
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', run);
    } else {
        run();
    }
    document.addEventListener('astro:page-load', run);
}
