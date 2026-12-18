export type QueueViewState = 'loading' | 'ready' | 'empty' | 'error';

export type NoticeKind = 'success' | 'error';

export type StatsLoadState = 'ok' | 'error';

export interface VisibilityTarget {
  hidden: boolean | string;
  style?: { display?: string };
}

export interface TextTarget {
  textContent: string | null;
}

export interface QueueStateTargets {
  loading: VisibilityTarget;
  ready: VisibilityTarget;
  empty: VisibilityTarget;
  error: VisibilityTarget;
  errorDetail?: TextTarget | null;
}

export interface NoticeRootTarget extends VisibilityTarget {
  dataset: Record<string, string | undefined>;
  setAttribute(name: string, value: string): void;
}

export interface NoticeTargets {
  root: NoticeRootTarget;
  message: TextTarget;
  action?: VisibilityTarget | null;
}

export interface StatsStateTargets {
  statsContainer: VisibilityTarget;
  notice: NoticeTargets;
}

export interface BusyButtonTarget {
  disabled: boolean;
  textContent: string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

export interface LoginErrorClassification {
  kind: 'invalid_credentials' | 'transient';
  message: string;
  shouldClearPassword: boolean;
}

function setVisible(target: VisibilityTarget, visible: boolean): void {
  target.hidden = !visible;
  if (target.style && target.style.display) {
    target.style.display = '';
  }
}

export function applyQueueState(
  targets: QueueStateTargets,
  state: QueueViewState,
  errorMessage?: string,
): void {
  setVisible(targets.loading, state === 'loading');
  setVisible(targets.ready, state === 'ready');
  setVisible(targets.empty, state === 'empty');
  setVisible(targets.error, state === 'error');

  if (state === 'error' && errorMessage !== undefined && targets.errorDetail) {
    targets.errorDetail.textContent = errorMessage;
  }
}

export function showNotice(
  targets: NoticeTargets,
  message: string,
  kind: NoticeKind,
  options?: { showAction?: boolean },
): void {
  targets.root.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  targets.root.setAttribute('aria-live', kind === 'error' ? 'assertive' : 'polite');
  targets.root.dataset.kind = kind;
  targets.message.textContent = message;
  setVisible(targets.root, true);

  if (targets.action) {
    setVisible(targets.action, options?.showAction === true);
  }
}

export function hideNotice(targets: NoticeTargets): void {
  setVisible(targets.root, false);
  targets.message.textContent = '';
  delete targets.root.dataset.kind;

  if (targets.action) {
    setVisible(targets.action, false);
  }
}

export function applyStatsState(
  targets: StatsStateTargets,
  state: StatsLoadState,
  errorMessage = 'Summary stats could not be loaded.',
): void {
  if (state === 'ok') {
    setVisible(targets.statsContainer, true);
    hideNotice(targets.notice);
    return;
  }

  showNotice(targets.notice, errorMessage, 'error', { showAction: true });
}

export async function runButtonAction<T>(
  button: BusyButtonTarget,
  busyLabel: string,
  action: () => Promise<T>,
): Promise<T> {
  const originalLabel = (button.textContent ?? '').trim();
  const wasDisabled = button.disabled;

  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  button.textContent = busyLabel;

  try {
    return await action();
  } finally {
    button.disabled = wasDisabled;
    button.removeAttribute('aria-busy');
    button.textContent = originalLabel;
  }
}

export function classifyLoginError(
  status: number | null,
  errorCode?: string | null,
): LoginErrorClassification {
  if (status === 401 || errorCode === 'invalid_credentials') {
    return {
      kind: 'invalid_credentials',
      message: 'Invalid password. Try again.',
      shouldClearPassword: true,
    };
  }

  if (status === 429) {
    return {
      kind: 'transient',
      message: 'Too many sign-in attempts. Wait a moment and try again.',
      shouldClearPassword: false,
    };
  }

  if (status !== null && status >= 500) {
    return {
      kind: 'transient',
      message: 'The admin service is temporarily unavailable. Try again.',
      shouldClearPassword: false,
    };
  }

  if (status === null) {
    return {
      kind: 'transient',
      message: 'Could not reach the admin service. Check your connection and try again.',
      shouldClearPassword: false,
    };
  }

  return {
    kind: 'transient',
    message: 'Sign-in failed. Try again.',
    shouldClearPassword: false,
  };
}

export function getNoticeTargets(root: HTMLElement): NoticeTargets {
  const message = root.querySelector<HTMLElement>('[data-notice-message]') ?? root;
  const action = root.querySelector<HTMLElement>('[data-notice-action]');
  return { root, message, action };
}
