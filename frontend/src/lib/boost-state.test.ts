import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    BOOST_STORAGE_KEY_PREFIX,
    boostAriaLabel,
    boostStorageKey,
    boostTitle,
    boostToastMessage,
    computeBoostCount,
    formatBoostCount,
    readBoostState,
    syncBoostTarget,
    syncBoostTargets,
    toggleBoostForSlug,
    writeBoostState,
    type BoostButtonTarget,
    type BoostStorage,
} from './boost-state';

function fakeStorage(): BoostStorage & { map: Map<string, string> } {
    const map = new Map<string, string>();
    return {
        map,
        getItem: (key: string) => map.get(key) ?? null,
        setItem: (key: string, value: string) => {
            map.set(key, value);
        },
        removeItem: (key: string) => {
            map.delete(key);
        },
    };
}

function makeTarget(
    slug: string,
    baseBoosts: number,
    options: { initialBoosted?: boolean; disabled?: boolean } = {}
): BoostButtonTarget & { countText: string; ariaLabel: string; title: string } {
    const initialBoosted = options.disabled ? false : (options.initialBoosted ?? false);
    const target = {
        slug,
        baseBoosts,
        initialBoosted,
        boosted: initialBoosted,
        disabled: options.disabled ?? false,
        countText: formatBoostCount(baseBoosts),
        ariaLabel: boostAriaLabel(slug, initialBoosted, options.disabled ?? false),
        title: boostTitle(initialBoosted, options.disabled ?? false),
        setBoosted(value: boolean) {
            target.boosted = value;
        },
        setCountText(text: string) {
            target.countText = text;
        },
        setAriaLabel(label: string) {
            target.ariaLabel = label;
        },
        setTitle(title: string) {
            target.title = title;
        },
    };
    return target;
}

describe('boost storage key and persistence', () => {
    it('namespaces storage keys by slug', () => {
        assert.equal(boostStorageKey('tiny-infra'), `${BOOST_STORAGE_KEY_PREFIX}tiny-infra`);
        assert.equal(boostStorageKey('tiny-infra'), 'whyknot_boost_tiny-infra');
        assert.notEqual(boostStorageKey('tiny-infra'), boostStorageKey('lumen-mail'));
    });

    it('saves, reads, and removes boost state in localStorage', () => {
        const storage = fakeStorage();
        assert.equal(readBoostState('tiny-infra', storage), null);

        assert.equal(writeBoostState('tiny-infra', true, storage), true);
        assert.equal(storage.map.get('whyknot_boost_tiny-infra'), 'true');
        assert.equal(readBoostState('tiny-infra', storage), true);
        assert.equal(readBoostState('lumen-mail', storage), null);

        assert.equal(writeBoostState('tiny-infra', false, storage), true);
        assert.equal(storage.map.has('whyknot_boost_tiny-infra'), false);
        assert.equal(readBoostState('tiny-infra', storage), null);
    });

    it('falls back safely when storage throws or is unavailable', () => {
        const blocked: BoostStorage = {
            getItem: () => {
                throw new Error('SecurityError');
            },
            setItem: () => {
                throw new Error('QuotaExceededError');
            },
            removeItem: () => {
                throw new Error('SecurityError');
            },
        };

        assert.equal(readBoostState('tiny-infra', blocked), null);
        assert.equal(writeBoostState('tiny-infra', true, blocked), false);
        assert.equal(writeBoostState('tiny-infra', false, blocked), false);

        assert.equal(readBoostState('tiny-infra', null), null);
        assert.equal(writeBoostState('tiny-infra', true, null), false);

        const target = makeTarget('tiny-infra', 146);
        const first = toggleBoostForSlug(target, [target], blocked);
        assert.deepEqual(first, { changed: true, boosted: true, persisted: false });
        assert.equal(target.boosted, true);
        assert.equal(target.countText, '147');

        const second = toggleBoostForSlug(target, [target], blocked);
        assert.deepEqual(second, { changed: true, boosted: false, persisted: false });
        assert.equal(target.boosted, false);
        assert.equal(target.countText, '146');
    });
});

describe('boost toggle math and formatting', () => {
    it('computes count deltas accurately for unboosted and pre-boosted baselines', () => {
        assert.equal(computeBoostCount(146, false, false), 146);
        assert.equal(computeBoostCount(146, true, false), 147);
        assert.equal(computeBoostCount(147, true, true), 147);
        assert.equal(computeBoostCount(147, false, true), 146);
        assert.equal(computeBoostCount(0, false, true), 0);
        assert.equal(computeBoostCount(-5, false, false), 0);
        assert.equal(formatBoostCount(1245), '1,245');
    });

    it('returns clear toast messages for boost and unboost actions', () => {
        assert.deepEqual(boostToastMessage(true), {
            message: 'Boost saved on this device. Syncs when accounts open.',
            tone: 'success',
        });
        assert.deepEqual(boostToastMessage(false), {
            message: 'Boost removed on this device.',
            tone: 'info',
        });
    });
});

describe('duplicate-slug synchronization', () => {
    it('syncs all buttons for the same slug without mutating other launches', () => {
        const storage = fakeStorage();
        const headerBtn = makeTarget('context-canvas', 182);
        const cardBtn = makeTarget('context-canvas', 182);
        const otherBtn = makeTarget('lumen-mail', 119);
        const all = [headerBtn, cardBtn, otherBtn];

        const boostedResult = toggleBoostForSlug(headerBtn, all, storage);
        assert.deepEqual(boostedResult, { changed: true, boosted: true, persisted: true });
        assert.equal(headerBtn.boosted, true);
        assert.equal(headerBtn.countText, '183');
        assert.equal(headerBtn.ariaLabel, 'Remove boost for context-canvas');
        assert.equal(cardBtn.boosted, true);
        assert.equal(cardBtn.countText, '183');
        assert.equal(cardBtn.ariaLabel, 'Remove boost for context-canvas');
        assert.equal(otherBtn.boosted, false);
        assert.equal(otherBtn.countText, '119');

        const unboostedResult = toggleBoostForSlug(cardBtn, all, storage);
        assert.deepEqual(unboostedResult, { changed: true, boosted: false, persisted: true });
        assert.equal(headerBtn.boosted, false);
        assert.equal(headerBtn.countText, '182');
        assert.equal(cardBtn.boosted, false);
        assert.equal(cardBtn.countText, '182');
        assert.equal(storage.map.has('whyknot_boost_context-canvas'), false);
    });
});

describe('disabled scheduled launches', () => {
    it('blocks early boosts and preserves disabled count and labels', () => {
        const storage = fakeStorage();
        const scheduledBtn = makeTarget('upcoming-launch', 0, { disabled: true });

        const result = toggleBoostForSlug(scheduledBtn, [scheduledBtn], storage);
        assert.deepEqual(result, { changed: false, boosted: false, persisted: false });
        assert.equal(scheduledBtn.boosted, false);
        assert.equal(scheduledBtn.countText, '0');
        assert.equal(scheduledBtn.ariaLabel, 'Boost upcoming-launch: opens on launch day');
        assert.equal(scheduledBtn.title, 'Backing opens on launch day');
        assert.equal(storage.map.has('whyknot_boost_upcoming-launch'), false);

        // Even direct sync calls keep scheduled buttons unboosted.
        syncBoostTargets([scheduledBtn], 'upcoming-launch', true);
        assert.equal(scheduledBtn.boosted, false);
        assert.equal(scheduledBtn.countText, '0');

        syncBoostTarget(scheduledBtn, true);
        assert.equal(scheduledBtn.boosted, false);
        assert.equal(scheduledBtn.countText, '0');
    });
});
