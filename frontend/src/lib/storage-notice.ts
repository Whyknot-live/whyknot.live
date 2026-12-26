/**
 * The storage notice (the "A quieter connection" bar) is shown once.
 *
 * Jay's pick, 5 Dec 2026: dismiss the storage banner by default so a board opens
 * on its headline. The notice asks about Google Analytics, and no answer counts as
 * no (lib/google-analytics.ts), so showing it once never costs anyone a choice.
 * "Show once" is: visible on the first visit, then never again, without needing
 * a click. The Storage settings dialog can still bring it back.
 *
 * Kept as a function rather than inline in the component so the once-only rule is
 * testable: the failure it prevents is a bar that reappears on every board.
 */

export const NOTICE_KEY = 'whyknot_storage_notice_dismissed';

export interface NoticeStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}

/**
 * True only on the visit where the notice is due, and it records that visit
 * before answering. A browser that refuses storage still sees the notice (we
 * cannot know it has been shown), which is the safe direction: nothing hidden
 * that a reader might need.
 */
export function takeFirstNoticeShow(storage: NoticeStorage | null | undefined): boolean {
    if (!storage) return true;
    try {
        if (storage.getItem(NOTICE_KEY) === 'true') return false;
        storage.setItem(NOTICE_KEY, 'true');
        return true;
    } catch {
        return true;
    }
}
