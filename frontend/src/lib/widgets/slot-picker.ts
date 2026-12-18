import { getApiBaseUrl } from '../api-base';
import { renderStateBanner } from '../form-async-state';

export interface SlotItem {
    date: string;
    capacity: number;
    available: number;
}

export function formatSlotDate(isoDate: string): string {
    try {
        const parts = isoDate.split('-');
        if (parts.length === 3) {
            const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
            return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
        }
    } catch {
        // fallback
    }
    return isoDate;
}

async function loadSlotPicker(root: Element): Promise<void> {
    const stateEl = root.querySelector('[data-slot-state]') as HTMLElement | null;
    const status = root.querySelector('[data-slot-status]') as HTMLElement | null;
    const options = root.querySelector('[data-slot-options]');
    const inputName = (root as HTMLElement).dataset.inputName || 'slotDate';
    const days = (root as HTMLElement).dataset.days || '14';

    if (!options) return;

    options.textContent = '';
    if (stateEl) {
        if (status) {
            status.textContent = '';
            status.hidden = true;
        }
        renderStateBanner(stateEl, {
            kind: 'loading',
            message: 'Scanning launch queue availability...',
        });
    }

    try {
        const apiBase = getApiBaseUrl();
        const res = await fetch(`${apiBase}/api/slots/availability?days=${encodeURIComponent(days)}`);
        if (!res.ok) throw new Error('availability failed');
        const slots = (await res.json()) as SlotItem[];
        if (!Array.isArray(slots)) throw new Error('invalid slots');

        if (slots.length === 0) {
            if (stateEl) {
                renderStateBanner(stateEl, {
                    kind: 'empty',
                    message: 'No free launch days remain in this window.',
                    detail: 'Use skip-the-queue below to pick an exact launch day.',
                });
            } else if (status) {
                status.textContent = 'No free launch days remain in this window. Use skip-the-queue below.';
            }
            return;
        }

        let checkedFirst = false;
        const cards: HTMLButtonElement[] = [];

        const choose = (card: HTMLButtonElement, moveFocus: boolean) => {
            if (card.disabled) return;
            // Re-clicking the selected card is a no-op (no duplicate event).
            if (card.getAttribute('aria-checked') === 'true') {
                if (moveFocus && document.activeElement !== card) card.focus();
                return;
            }
            cards.forEach((other) => {
                const on = other === card;
                other.classList.toggle('is-selected', on);
                other.setAttribute('aria-checked', String(on));
                other.tabIndex = on ? 0 : -1;
            });
            (root as HTMLElement).dataset.value = card.value;
            options.dispatchEvent(
                new CustomEvent('wk-radio-change', { bubbles: true, detail: { name: inputName, value: card.value } })
            );
            if (moveFocus) card.focus();
        };

        const enabledCards = () => cards.filter((card) => !card.disabled);

        const move = (current: HTMLButtonElement, delta: number) => {
            const enabled = enabledCards();
            if (enabled.length === 0) return;
            const at = enabled.indexOf(current);
            const base = at === -1 ? (delta > 0 ? -1 : 0) : at;
            choose(enabled[(base + delta + enabled.length) % enabled.length], true);
        };

        const jump = (which: 'first' | 'last') => {
            const enabled = enabledCards();
            if (enabled.length === 0) return;
            choose(which === 'first' ? enabled[0] : enabled[enabled.length - 1], true);
        };

        slots.forEach((slot) => {
            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'slot-option-card';
            card.setAttribute('role', 'radio');
            card.value = slot.date;
            card.tabIndex = -1;
            card.setAttribute('aria-checked', 'false');

            const isFull = slot.available <= 0;
            if (isFull) {
                card.classList.add('is-disabled');
                card.disabled = true;
                card.setAttribute('aria-disabled', 'true');
            }

            if (!isFull && !checkedFirst) {
                card.classList.add('is-selected');
                card.setAttribute('aria-checked', 'true');
                card.tabIndex = 0;
                checkedFirst = true;
                (root as HTMLElement).dataset.value = slot.date;
            }

            card.addEventListener('click', () => {
                choose(card, false);
            });

            card.addEventListener('keydown', (event) => {
                if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                    event.preventDefault();
                    move(card, 1);
                } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    move(card, -1);
                } else if (event.key === 'Home') {
                    event.preventDefault();
                    jump('first');
                } else if (event.key === 'End') {
                    event.preventDefault();
                    jump('last');
                }
            });

            const dateSpan = document.createElement('span');
            dateSpan.className = 'slot-card-date';
            dateSpan.textContent = formatSlotDate(slot.date);

            const badge = document.createElement('span');
            badge.className = `slot-card-badge ${isFull ? 'is-full' : ''}`;
            badge.textContent = isFull ? 'Full' : `${slot.available} left`;

            card.appendChild(dateSpan);
            card.appendChild(badge);
            options.appendChild(card);
            cards.push(card);
        });

        if (stateEl) {
            if (checkedFirst) {
                renderStateBanner(stateEl, { kind: 'idle' });
                if (status) {
                    status.textContent = 'Available launch dates: pick your deployment day.';
                    status.hidden = false;
                }
            } else {
                renderStateBanner(stateEl, {
                    kind: 'empty',
                    message: 'Current queue is at capacity.',
                    detail: 'Select skip-the-queue below to pick an exact launch day.',
                });
            }
        } else if (status) {
            status.textContent = checkedFirst
                ? 'Available launch dates: pick your deployment day.'
                : 'Current queue is at capacity. Select skip-the-queue below.';
        }
    } catch (error) {
        console.error('Slot picker error:', error);
        if (stateEl) {
            renderStateBanner(stateEl, {
                kind: 'error',
                message: 'Queue schedule is temporarily offline.',
                detail: 'Check your connection and retry without losing your launch details.',
                retryLabel: 'Retry availability',
                onRetry: () => {
                    void loadSlotPicker(root);
                },
            });
        } else if (status) {
            status.textContent = 'Queue schedule is temporarily offline. Please retry shortly.';
        }
    }
}

export async function hydrateSlotPicker(root: Element): Promise<void> {
    if (root.hasAttribute('data-wired')) return;
    root.setAttribute('data-wired', 'true');
    await loadSlotPicker(root);
}

export function initSlotPickers(): Promise<void[]> {
    const tasks: Array<Promise<void>> = [];
    document.querySelectorAll('[data-slot-picker]:not([data-wired])').forEach((root) => {
        tasks.push(hydrateSlotPicker(root));
    });
    return Promise.all(tasks);
}

export function bootSlotPickers(): void {
    const run = () => {
        void initSlotPickers();
    };
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', run);
    } else {
        run();
    }
    document.addEventListener('astro:page-load', run);
}
