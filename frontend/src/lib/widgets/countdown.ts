declare global {
    interface Window {
        whyknotCountdownInit?: boolean;
    }
}

function pad2(n: number): string {
    return String(n).padStart(2, '0');
}

export function tickCountdowns(now: number = Date.now()): void {
    document.querySelectorAll('[data-countdown]').forEach((root) => {
        const iso = root.getAttribute('data-countdown');
        if (!iso) return;
        const target = new Date(iso).valueOf();
        let diff = target - now;
        if (!Number.isFinite(diff) || diff < 0) diff = 0;
        const parts = {
            days: pad2(Math.floor(diff / 86400000)),
            hours: pad2(Math.floor((diff % 86400000) / 3600000)),
            mins: pad2(Math.floor((diff % 3600000) / 60000)),
            secs: pad2(Math.floor((diff % 60000) / 1000)),
        };
        for (const [key, value] of Object.entries(parts)) {
            const el = root.querySelector(`[data-part="${key}"]`);
            if (el && el.textContent !== value) el.textContent = value;
        }
    });
}

export function initCountdowns(): number | null {
    if (window.whyknotCountdownInit) return null;
    window.whyknotCountdownInit = true;
    tickCountdowns();
    return window.setInterval(() => tickCountdowns(), 1000);
}

export function bootCountdowns(): void {
    initCountdowns();
    document.addEventListener('astro:page-load', () => tickCountdowns());
}
