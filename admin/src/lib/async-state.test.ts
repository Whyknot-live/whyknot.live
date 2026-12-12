import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyQueueState,
  applyStatsState,
  classifyLoginError,
  hideNotice,
  runButtonAction,
  showNotice,
  type BusyButtonTarget,
  type NoticeTargets,
  type QueueStateTargets,
  type VisibilityTarget,
} from './async-state.ts';

function makeVisibilityTarget(hidden = true): VisibilityTarget {
  return { hidden, style: { display: hidden ? 'none' : '' } };
}

function makeNoticeTargets(withAction = false): {
  targets: NoticeTargets;
  attributes: Record<string, string>;
} {
  const attributes: Record<string, string> = {};
  const targets: NoticeTargets = {
    root: {
      hidden: true,
      dataset: {},
      setAttribute(name: string, value: string) {
        attributes[name] = value;
      },
    },
    message: { textContent: '' },
    action: withAction ? makeVisibilityTarget(true) : null,
  };
  return { targets, attributes };
}

function makeButton(label: string, disabled = false): {
  button: BusyButtonTarget;
  attributes: Record<string, string>;
} {
  const attributes: Record<string, string> = {};
  const button: BusyButtonTarget = {
    disabled,
    textContent: label,
    setAttribute(name: string, value: string) {
      attributes[name] = value;
    },
    removeAttribute(name: string) {
      delete attributes[name];
    },
  };
  return { button, attributes };
}

describe('applyQueueState', () => {
  it('switches visibility across loading, ready, empty, and error states', () => {
    const targets: QueueStateTargets = {
      loading: makeVisibilityTarget(false),
      ready: makeVisibilityTarget(true),
      empty: makeVisibilityTarget(true),
      error: makeVisibilityTarget(true),
      errorDetail: { textContent: '' },
    };

    applyQueueState(targets, 'loading');
    assert.equal(targets.loading.hidden, false);
    assert.equal(targets.ready.hidden, true);
    assert.equal(targets.empty.hidden, true);
    assert.equal(targets.error.hidden, true);

    applyQueueState(targets, 'ready');
    assert.equal(targets.loading.hidden, true);
    assert.equal(targets.ready.hidden, false);
    assert.equal(targets.empty.hidden, true);
    assert.equal(targets.error.hidden, true);

    applyQueueState(targets, 'empty');
    assert.equal(targets.loading.hidden, true);
    assert.equal(targets.ready.hidden, true);
    assert.equal(targets.empty.hidden, false);
    assert.equal(targets.error.hidden, true);

    applyQueueState(targets, 'error', 'The claims queue failed to load.');
    assert.equal(targets.loading.hidden, true);
    assert.equal(targets.ready.hidden, true);
    assert.equal(targets.empty.hidden, true);
    assert.equal(targets.error.hidden, false);
    assert.equal(targets.errorDetail?.textContent, 'The claims queue failed to load.');
  });
});

describe('showNotice and hideNotice', () => {
  it('sets role=status for success and role=alert for error notices', () => {
    const { targets, attributes } = makeNoticeTargets(true);

    showNotice(targets, 'Saved changes.', 'success');
    assert.equal(targets.root.hidden, false);
    assert.equal(attributes.role, 'status');
    assert.equal(attributes['aria-live'], 'polite');
    assert.equal(targets.root.dataset.kind, 'success');
    assert.equal(targets.message.textContent, 'Saved changes.');
    assert.equal(targets.action?.hidden, true);

    showNotice(targets, 'Unable to save.', 'error', { showAction: true });
    assert.equal(targets.root.hidden, false);
    assert.equal(attributes.role, 'alert');
    assert.equal(attributes['aria-live'], 'assertive');
    assert.equal(targets.root.dataset.kind, 'error');
    assert.equal(targets.message.textContent, 'Unable to save.');
    assert.equal(targets.action?.hidden, false);

    hideNotice(targets);
    assert.equal(targets.root.hidden, true);
    assert.equal(targets.message.textContent, '');
    assert.equal(targets.root.dataset.kind, undefined);
    assert.equal(targets.action?.hidden, true);
  });
});

describe('applyStatsState', () => {
  it('shows degraded-stats alert with retry on error and restores stats on ok', () => {
    const statsContainer = makeVisibilityTarget(true);
    const { targets: notice, attributes } = makeNoticeTargets(true);

    applyStatsState({ statsContainer, notice }, 'error');
    assert.equal(statsContainer.hidden, true);
    assert.equal(notice.root.hidden, false);
    assert.equal(attributes.role, 'alert');
    assert.equal(notice.action?.hidden, false);
    assert.equal(notice.message.textContent, 'Summary stats could not be loaded.');

    applyStatsState({ statsContainer, notice }, 'ok');
    assert.equal(statsContainer.hidden, false);
    assert.equal(notice.root.hidden, true);
    assert.equal(notice.action?.hidden, true);
  });
});

describe('runButtonAction', () => {
  it('disables button with busy label during execution and restores on success', async () => {
    const { button, attributes } = makeButton('Approve');
    let observedDisabled = false;
    let observedLabel: string | null = null;
    let observedBusy: string | undefined;

    const result = await runButtonAction(button, 'Saving…', async () => {
      observedDisabled = button.disabled;
      observedLabel = button.textContent;
      observedBusy = attributes['aria-busy'];
      return 'done';
    });

    assert.equal(result, 'done');
    assert.equal(observedDisabled, true);
    assert.equal(observedLabel, 'Saving…');
    assert.equal(observedBusy, 'true');
    assert.equal(button.disabled, false);
    assert.equal(button.textContent, 'Approve');
    assert.equal(attributes['aria-busy'], undefined);
  });

  it('re-enables button and restores label when action rejects', async () => {
    const { button, attributes } = makeButton('Export CSV');

    await assert.rejects(
      () =>
        runButtonAction(button, 'Exporting…', async () => {
          assert.equal(button.disabled, true);
          assert.equal(button.textContent, 'Exporting…');
          throw new Error('export_failed');
        }),
      /export_failed/,
    );

    assert.equal(button.disabled, false);
    assert.equal(button.textContent, 'Export CSV');
    assert.equal(attributes['aria-busy'], undefined);
  });
});

describe('classifyLoginError', () => {
  it('clears password only on HTTP 401 or invalid_credentials', () => {
    const byStatus = classifyLoginError(401, null);
    assert.equal(byStatus.kind, 'invalid_credentials');
    assert.equal(byStatus.shouldClearPassword, true);

    const byCode = classifyLoginError(400, 'invalid_credentials');
    assert.equal(byCode.kind, 'invalid_credentials');
    assert.equal(byCode.shouldClearPassword, true);
  });

  it('preserves password on 5xx, 429, and network failures', () => {
    const serverErr = classifyLoginError(503, 'service_unavailable');
    assert.equal(serverErr.kind, 'transient');
    assert.equal(serverErr.shouldClearPassword, false);

    const rateLimited = classifyLoginError(429, 'rate_limited');
    assert.equal(rateLimited.kind, 'transient');
    assert.equal(rateLimited.shouldClearPassword, false);

    const networkErr = classifyLoginError(null, null);
    assert.equal(networkErr.kind, 'transient');
    assert.equal(networkErr.shouldClearPassword, false);
  });
});
