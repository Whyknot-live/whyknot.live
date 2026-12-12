import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  bindLogoutButton,
  createPaginationController,
  formatAdminDate,
  formatResultRange,
  requireAdminAuth,
  type PaginationButtonElement,
  type PaginationLabelElement,
} from './admin-queue';

function createFakeButton(disabled = false): PaginationButtonElement & {
  click(): void;
} {
  const listeners: Array<() => void> = [];
  return {
    disabled,
    addEventListener(_type: 'click', listener: () => void) {
      listeners.push(listener);
    },
    click() {
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

describe('formatAdminDate', () => {
  const sampleIso = '2026-06-05T14:30:00.000Z';

  it('matches en-US toLocaleDateString output by default', () => {
    const expected = new Date(sampleIso).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    assert.equal(formatAdminDate(sampleIso), expected);
  });

  it('matches en-GB toLocaleDateString output for reviews', () => {
    const expected = new Date(sampleIso).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    assert.equal(
      formatAdminDate(sampleIso, { locale: 'en-GB', invalidFallback: '-' }),
      expected,
    );
  });

  it('matches en-GB toLocaleString with 2-digit day for mail', () => {
    const expected = new Date(sampleIso).toLocaleString('en-GB', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });

    assert.equal(
      formatAdminDate(sampleIso, {
        locale: 'en-GB',
        day: '2-digit',
        method: 'toLocaleString',
        invalidFallback: '-',
      }),
      expected,
    );
  });

  it('returns invalidFallback for empty, nullish, and invalid dates', () => {
    assert.equal(
      formatAdminDate('', { locale: 'en-GB', invalidFallback: '-' }),
      '-',
    );
    assert.equal(
      formatAdminDate(null, { locale: 'en-GB', invalidFallback: '-' }),
      '-',
    );
    assert.equal(
      formatAdminDate(undefined, { locale: 'en-GB', invalidFallback: '-' }),
      '-',
    );
    assert.equal(
      formatAdminDate('not-a-date', {
        locale: 'en-GB',
        day: '2-digit',
        method: 'toLocaleString',
        invalidFallback: '-',
      }),
      '-',
    );
  });
});

describe('formatResultRange', () => {
  it('formats zero total and zero rows with default empty label', () => {
    assert.equal(
      formatResultRange({ page: 1, limit: 50, rowCount: 0, total: 0 }),
      '0 results',
    );
    assert.equal(
      formatResultRange({ page: 2, limit: 50, rowCount: 0, total: 10 }),
      '0 results',
    );
  });

  it('formats single-page and multi-page ranges with localized numbers', () => {
    assert.equal(
      formatResultRange({ page: 1, limit: 50, rowCount: 12, total: 12 }),
      '1-12 of 12',
    );

    const start = (21 - 1) * 50 + 1;
    const end = start + 50 - 1;
    assert.equal(
      formatResultRange({ page: 21, limit: 50, rowCount: 50, total: 2500 }),
      `${start.toLocaleString()}-${end.toLocaleString()} of ${(2500).toLocaleString()}`,
    );
  });

  it('preserves mail formatting with 0 messages, en-dash, and plain numbers', () => {
    assert.equal(
      formatResultRange({
        page: 1,
        limit: 25,
        rowCount: 0,
        total: 0,
        emptyLabel: '0 messages',
        separator: '–',
        localizeNumbers: false,
      }),
      '0 messages',
    );

    assert.equal(
      formatResultRange({
        page: 2,
        limit: 25,
        rowCount: 15,
        total: 1200,
        emptyLabel: '0 messages',
        separator: '–',
        localizeNumbers: false,
      }),
      '26–40 of 1200',
    );
  });
});

describe('createPaginationController', () => {
  it('updates page label and prev/next disabled states across pages', () => {
    const prevBtn = createFakeButton(true);
    const nextBtn = createFakeButton(false);
    const pageInfo: PaginationLabelElement = { textContent: '' };
    const requestedPages: number[] = [];

    const controller = createPaginationController({
      prevBtn,
      nextBtn,
      pageInfo,
      onPageChange: (nextPage) => {
        requestedPages.push(nextPage);
      },
    });

    controller.update(1, 3);
    assert.equal(controller.getPage(), 1);
    assert.equal(controller.getTotalPages(), 3);
    assert.equal(pageInfo.textContent, 'Page 1 of 3');
    assert.equal(prevBtn.disabled, true);
    assert.equal(nextBtn.disabled, false);

    // Clicking prev on page 1 does nothing; clicking next requests page 2
    prevBtn.click();
    nextBtn.click();
    assert.deepEqual(requestedPages, [2]);

    controller.update(2, 3);
    assert.equal(pageInfo.textContent, 'Page 2 of 3');
    assert.equal(prevBtn.disabled, false);
    assert.equal(nextBtn.disabled, false);

    prevBtn.click();
    nextBtn.click();
    assert.deepEqual(requestedPages, [2, 1, 3]);

    controller.update(3, 3);
    assert.equal(pageInfo.textContent, 'Page 3 of 3');
    assert.equal(prevBtn.disabled, false);
    assert.equal(nextBtn.disabled, true);

    // Clicking next on last page does nothing
    nextBtn.click();
    assert.deepEqual(requestedPages, [2, 1, 3]);

    // Single page disables both buttons
    controller.update(1, 1);
    assert.equal(pageInfo.textContent, 'Page 1 of 1');
    assert.equal(prevBtn.disabled, true);
    assert.equal(nextBtn.disabled, true);
  });
});

describe('requireAdminAuth and bindLogoutButton', () => {
  async function withMockGlobals(
    mocks: { window?: unknown; document?: unknown },
    fn: () => void | Promise<void>,
  ): Promise<void> {
    const originalWindow = globalThis.window;
    const originalDocument = globalThis.document;
    try {
      if ('window' in mocks) {
        Object.defineProperty(globalThis, 'window', {
          value: mocks.window,
          configurable: true,
          writable: true,
        });
      }
      if ('document' in mocks) {
        Object.defineProperty(globalThis, 'document', {
          value: mocks.document,
          configurable: true,
          writable: true,
        });
      }
      await fn();
    } finally {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'document', {
        value: originalDocument,
        configurable: true,
        writable: true,
      });
    }
  }

  it('requireAdminAuth returns true without redirecting when authenticated', async () => {
    const location = { href: '/mail' };
    await withMockGlobals(
      {
        window: {
          location,
          adminAPI: {
            isAuthenticated: async () => true,
            logout: async () => {},
          },
        },
      },
      async () => {
        const result = await requireAdminAuth();
        assert.equal(result, true);
        assert.equal(location.href, '/mail');
      },
    );
  });

  it('requireAdminAuth redirects to / and returns false when unauthenticated', async () => {
    const location = { href: '/mail' };
    await withMockGlobals(
      {
        window: {
          location,
          adminAPI: {
            isAuthenticated: async () => false,
            logout: async () => {},
          },
        },
      },
      async () => {
        const result = await requireAdminAuth();
        assert.equal(result, false);
        assert.equal(location.href, '/');
      },
    );
  });

  it('bindLogoutButton wires #logoutBtn click to window.adminAPI.logout', async () => {
    let logoutCalls = 0;
    const fakeLogoutBtn = createFakeButton(false);

    await withMockGlobals(
      {
        window: {
          adminAPI: {
            logout: async () => {
              logoutCalls += 1;
            },
          },
        },
        document: {
          getElementById: (id: string) =>
            id === 'logoutBtn' ? fakeLogoutBtn : null,
        },
      },
      () => {
        assert.equal(bindLogoutButton(), fakeLogoutBtn);
        fakeLogoutBtn.click();
        assert.equal(logoutCalls, 1);
        assert.equal(bindLogoutButton('missingBtn'), null);
      },
    );
  });
});
