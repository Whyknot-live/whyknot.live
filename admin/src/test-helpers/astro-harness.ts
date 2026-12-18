import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Window, type HTMLElement as HappyHTMLElement } from 'happy-dom';
import * as asyncState from '../lib/async-state';

export type AdminPageName =
  | 'index'
  | 'dashboard'
  | 'claims'
  | 'submissions'
  | 'reviews'
  | 'comments'
  | 'mail';

export interface AdminAPI {
  baseURL: string;
  getToken(): string | null;
  setToken(token: string): void;
  clearToken(): void;
  isAuthenticated(): Promise<boolean>;
  fetch(endpoint: string, options?: RequestInit): Promise<Response>;
  logout(): Promise<void>;
}

export interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  credentials?: RequestCredentials;
  body?: string;
  json?: unknown;
}

export type FetchHandler = (
  url: string,
  init: RequestInit | undefined,
  recorded: RecordedRequest,
) => Response | Promise<Response>;

export interface FakeTimerController {
  tick(ms: number): void;
  activeTimeouts(): ReadonlyArray<{ id: number; delay: number }>;
  activeIntervals(): ReadonlyArray<{ id: number; delay: number }>;
  clearAll(): void;
}

export interface AstroHarnessOptions {
  page?: AdminPageName;
  origin?: string;
  pathname?: string;
  localStorage?: Record<string, string>;
  prefersDark?: boolean;
  fetch?: FetchHandler;
}

export interface AstroHarness {
  window: Window;
  document: Window['document'];
  adminAPI: AdminAPI;
  requests: RecordedRequest[];
  navigations: string[];
  alerts: string[];
  consoleErrors: unknown[][];
  objectUrls: {
    created: Array<{ url: string; blob: Blob }>;
    revoked: string[];
  };
  timers: FakeTimerController;
  byId<T extends HappyHTMLElement = HappyHTMLElement>(id: string): T;
  dispatch(element: { dispatchEvent(event: unknown): boolean }, type: string): void;
  keyDown(element: { dispatchEvent(event: unknown): boolean }, key: string): void;
  flush(ticks?: number): Promise<void>;
  cleanup(): Promise<void>;
}

type BunTranspilerCtor = new (options: { loader: 'ts' | 'js' }) => {
  transformSync(code: string): string;
};

let cachedTranspiler: { transformSync(code: string): string } | null = null;

function getTypeScriptTranspiler(): { transformSync(code: string): string } {
  if (cachedTranspiler) return cachedTranspiler;
  const bunGlobal = (globalThis as unknown as { Bun?: { Transpiler?: BunTranspilerCtor } }).Bun;
  if (!bunGlobal?.Transpiler) {
    throw new Error('Bun.Transpiler is required to transpile admin page scripts.');
  }
  cachedTranspiler = new bunGlobal.Transpiler({ loader: 'ts' });
  return cachedTranspiler;
}

function stripFrontmatter(source: string): string {
  return source.replace(/^---[\s\S]*?---\s*/, '');
}

function extractScripts(html: string): { markup: string; scripts: string[] } {
  const scripts: string[] = [];
  const markup = html.replace(/<script\b[^>]*>([\s\S]*?)<\/script>/gi, (_match, body: string) => {
    scripts.push(body);
    return '';
  });
  return { markup, scripts };
}

function extractLayoutParts(): { bodyMarkup: string; inlineScripts: string[] } {
  const layoutPath = fileURLToPath(new URL('../layouts/AdminLayout.astro', import.meta.url));
  const raw = stripFrontmatter(readFileSync(layoutPath, 'utf8'));
  const bodyMatch = raw.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  if (!bodyMatch) {
    throw new Error('Could not find <body> block in AdminLayout.astro');
  }
  const { markup, scripts } = extractScripts(bodyMatch[1]);
  return { bodyMarkup: markup, inlineScripts: scripts };
}

function parseTagProps(attrs: string): Record<string, string> {
  const props: Record<string, string> = {};
  const attrPattern = /([A-Za-z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (const match of attrs.matchAll(attrPattern)) {
    props[match[1]] = match[2] ?? match[3] ?? '';
  }
  return props;
}

function expandAdminComponents(markup: string): string {
  const withNotices = markup.replace(/<AdminNotice\b([\s\S]*?)\/>/g, (_match, attrs: string) => {
    const props = parseTagProps(attrs);
    const id = props.id || 'notice';
    const role = props.role === 'alert' ? 'alert' : 'status';
    const ariaLive = role === 'alert' ? 'assertive' : 'polite';
    const actionLabel = props.actionLabel || 'Retry';
    const actionMarkup = props.actionId
      ? `<button id="${props.actionId}" class="admin-notice__action" type="button" data-notice-action hidden>${actionLabel}</button>`
      : '';
    return `<div id="${id}" class="admin-notice" role="${role}" aria-live="${ariaLive}" hidden><div class="admin-notice__body"><span class="admin-notice__text" data-notice-message></span></div>${actionMarkup}</div>`;
  });

  return withNotices.replace(/<AdminQueueStates\b([\s\S]*?)\/>/g, (_match, attrs: string) => {
    const props = parseTagProps(attrs);
    const loadingText = props.loadingText || '';
    const emptyTitle = props.emptyTitle || '';
    const emptyText = props.emptyText || '';
    const emptyTextId = props.emptyTextId || 'emptyText';
    const errorTitle = props.errorTitle || '';
    const errorDetail = props.errorDetail || '';
    const retryLabel = props.retryLabel || 'Retry';
    return [
      `<div id="loadingState" class="loading">${loadingText}</div>`,
      `<div id="errorState" class="admin-queue-error-wrap" role="alert" hidden>`,
      `  <div class="admin-queue-error">`,
      `    <h2 class="admin-queue-error__title">${errorTitle}</h2>`,
      `    <p id="errorDetail" class="admin-queue-error__detail">${errorDetail}</p>`,
      `    <button id="retryBtn" class="admin-queue-retry" type="button">${retryLabel}</button>`,
      `  </div>`,
      `</div>`,
      `<div id="emptyState" class="empty-state" hidden>`,
      `  <h3 id="emptyTitle">${emptyTitle}</h3>`,
      `  <p id="${emptyTextId}">${emptyText}</p>`,
      `</div>`,
    ].join('\n');
  });
}

function rewriteRelativeImports(code: string): string {
  return code.replace(
    /import\s*\{([\s\S]*?)\}\s*from\s*['"]\.\.\/lib\/async-state(?:\.ts)?['"]\s*;?/g,
    (_match, specifiers: string) => {
      const destructured = specifiers
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => part.replace(/\s+as\s+/, ': '))
        .join(', ');
      return `const { ${destructured} } = __asyncState;`;
    },
  );
}

function extractPageParts(page: AdminPageName): { markup: string; scripts: string[] } {
  const pagePath = fileURLToPath(new URL(`../pages/${page}.astro`, import.meta.url));
  const raw = stripFrontmatter(readFileSync(pagePath, 'utf8'));
  const layoutMatch = raw.match(/<AdminLayout\b[^>]*>([\s\S]*?)<\/AdminLayout>/i);
  if (!layoutMatch) {
    throw new Error(`Could not find <AdminLayout> wrapper in ${page}.astro`);
  }
  const withoutStyles = layoutMatch[1].replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  const extracted = extractScripts(withoutStyles);
  return {
    markup: expandAdminComponents(extracted.markup),
    scripts: extracted.scripts,
  };
}

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export function textResponse(text: string, status = 200, contentType = 'text/plain'): Response {
  return new Response(text, {
    status,
    headers: { 'content-type': contentType },
  });
}

function normalizeHeaders(headersInit: RequestInit['headers']): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headersInit) return out;
  if (headersInit instanceof Headers) {
    headersInit.forEach((value, key) => {
      out[key.toLowerCase()] = value;
    });
    return out;
  }
  if (Array.isArray(headersInit)) {
    for (const [key, value] of headersInit) {
      out[key.toLowerCase()] = value;
    }
    return out;
  }
  for (const [key, value] of Object.entries(headersInit)) {
    out[key.toLowerCase()] = value;
  }
  return out;
}

interface TimerEntry {
  id: number;
  cb: () => void;
  delay: number;
  nextRun: number;
  isInterval: boolean;
}

function createFakeTimers() {
  let now = 0;
  let nextId = 1;
  const entries = new Map<number, TimerEntry>();

  function setTimeoutFn(cb: () => void, delay = 0): number {
    const id = nextId++;
    const normalizedDelay = Math.max(0, Number(delay) || 0);
    entries.set(id, {
      id,
      cb,
      delay: normalizedDelay,
      nextRun: now + normalizedDelay,
      isInterval: false,
    });
    return id;
  }

  function clearTimeoutFn(id: number | undefined): void {
    if (id !== undefined) entries.delete(id);
  }

  function setIntervalFn(cb: () => void, delay = 0): number {
    const id = nextId++;
    const normalizedDelay = Math.max(1, Number(delay) || 1);
    entries.set(id, {
      id,
      cb,
      delay: normalizedDelay,
      nextRun: now + normalizedDelay,
      isInterval: true,
    });
    return id;
  }

  function clearIntervalFn(id: number | undefined): void {
    if (id !== undefined) entries.delete(id);
  }

  const controller: FakeTimerController = {
    tick(ms: number): void {
      const target = now + ms;
      let guard = 0;
      while (guard < 10_000) {
        let next: TimerEntry | null = null;
        for (const entry of entries.values()) {
          if (entry.nextRun <= target && (!next || entry.nextRun < next.nextRun)) {
            next = entry;
          }
        }
        if (!next) break;
        guard += 1;
        now = next.nextRun;
        if (next.isInterval) {
          next.nextRun += next.delay;
        } else {
          entries.delete(next.id);
        }
        next.cb();
      }
      now = target;
    },
    activeTimeouts(): ReadonlyArray<{ id: number; delay: number }> {
      return Array.from(entries.values())
        .filter((e) => !e.isInterval)
        .map((e) => ({ id: e.id, delay: e.delay }));
    },
    activeIntervals(): ReadonlyArray<{ id: number; delay: number }> {
      return Array.from(entries.values())
        .filter((e) => e.isInterval)
        .map((e) => ({ id: e.id, delay: e.delay }));
    },
    clearAll(): void {
      entries.clear();
    },
  };

  return {
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    setInterval: setIntervalFn,
    clearInterval: clearIntervalFn,
    controller,
  };
}

const realSetTimeout = globalThis.setTimeout.bind(globalThis);

export async function mountAdminPage(options: AstroHarnessOptions = {}): Promise<AstroHarness> {
  const origin = options.origin ?? 'http://localhost:4322';
  const defaultPath = !options.page || options.page === 'index' ? '/' : `/${options.page}`;
  const pathname = options.pathname ?? defaultPath;
  let currentUrl = new URL(pathname, origin);

  const happyWindow = new Window({ url: currentUrl.href });
  const { document, localStorage } = happyWindow;

  if (options.localStorage) {
    for (const [key, value] of Object.entries(options.localStorage)) {
      localStorage.setItem(key, value);
    }
  }

  const layoutParts = extractLayoutParts();
  const pageParts = options.page ? extractPageParts(options.page) : { markup: '', scripts: [] };

  document.body.innerHTML = layoutParts.bodyMarkup.replace(/<slot\s*\/>/, pageParts.markup);

  const requests: RecordedRequest[] = [];
  const navigations: string[] = [];
  const alerts: string[] = [];
  const consoleErrors: unknown[][] = [];
  const objectUrls = {
    created: [] as Array<{ url: string; blob: Blob }>,
    revoked: [] as string[],
  };

  let blobSeq = 0;
  class SpiedURL extends globalThis.URL {
    static override createObjectURL(blob: Blob): string {
      const url = `blob:mock-${++blobSeq}`;
      objectUrls.created.push({ url, blob });
      return url;
    }

    static override revokeObjectURL(url: string): void {
      objectUrls.revoked.push(url);
    }
  }

  const fetchHandler: FetchHandler =
    options.fetch ??
    ((url: string) => {
      if (url.endsWith('/admin/check')) {
        return jsonResponse({ authenticated: true });
      }
      return jsonResponse({ ok: true });
    });

  const mockFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = normalizeHeaders(init?.headers);
    const body = typeof init?.body === 'string' ? init.body : undefined;
    let parsedJson: unknown = undefined;
    if (body) {
      try {
        parsedJson = JSON.parse(body);
      } catch {
        parsedJson = undefined;
      }
    }
    const recorded: RecordedRequest = {
      url,
      method,
      headers,
      credentials: init?.credentials,
      body,
      json: parsedJson,
    };
    requests.push(recorded);
    return fetchHandler(url, init, recorded);
  };

  const mockAlert = (message?: unknown): void => {
    alerts.push(String(message ?? ''));
  };

  const mockConsole = {
    ...console,
    error: (...args: unknown[]) => {
      consoleErrors.push(args);
    },
  };

  const fakeTimers = createFakeTimers();
  const prefersDark = options.prefersDark ?? false;

  const locationProxy = {
    get origin() {
      return currentUrl.origin;
    },
    get pathname() {
      return currentUrl.pathname;
    },
    get search() {
      return currentUrl.search;
    },
    get hash() {
      return currentUrl.hash;
    },
    get href() {
      return currentUrl.href;
    },
    set href(next: string) {
      navigations.push(next);
      currentUrl = new URL(next, currentUrl.href);
    },
  };

  let adminApiRef: AdminAPI | undefined;

  const windowProxy = new Proxy(happyWindow as unknown as Record<string, unknown>, {
    get(target, prop) {
      if (prop === 'location') return locationProxy;
      if (prop === 'fetch') return mockFetch;
      if (prop === 'alert') return mockAlert;
      if (prop === 'setTimeout') return fakeTimers.setTimeout;
      if (prop === 'clearTimeout') return fakeTimers.clearTimeout;
      if (prop === 'setInterval') return fakeTimers.setInterval;
      if (prop === 'clearInterval') return fakeTimers.clearInterval;
      if (prop === 'localStorage') return localStorage;
      if (prop === 'document') return document;
      if (prop === 'URL') return SpiedURL;
      if (prop === 'adminAPI') return adminApiRef;
      if (prop === 'matchMedia') {
        return (query: string) => ({
          matches: query.includes('dark') ? prefersDark : false,
          media: query,
          onchange: null,
          addListener() {},
          removeListener() {},
          addEventListener() {},
          removeEventListener() {},
          dispatchEvent() {
            return false;
          },
        });
      }
      const value = Reflect.get(target, prop, target);
      if (typeof value === 'function') {
        return value.bind(target);
      }
      return value;
    },
    set(target, prop, value) {
      if (prop === 'adminAPI') {
        adminApiRef = value as AdminAPI;
        return true;
      }
      return Reflect.set(target, prop, value, target);
    },
  });

  function runScript(code: string): void {
    const runner = new Function(
      'window',
      'document',
      'localStorage',
      'fetch',
      'URL',
      'URLSearchParams',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'alert',
      'console',
      '__asyncState',
      code,
    );
    runner(
      windowProxy,
      document,
      localStorage,
      mockFetch,
      SpiedURL,
      URLSearchParams,
      fakeTimers.setTimeout,
      fakeTimers.clearTimeout,
      fakeTimers.setInterval,
      fakeTimers.clearInterval,
      mockAlert,
      mockConsole,
      asyncState,
    );
  }

  for (const inlineScript of layoutParts.inlineScripts) {
    runScript(inlineScript);
  }

  const transpiler = getTypeScriptTranspiler();
  for (const pageScript of pageParts.scripts) {
    const jsCode = rewriteRelativeImports(transpiler.transformSync(pageScript));
    runScript(jsCode);
  }

  if (!adminApiRef) {
    throw new Error('AdminLayout.astro did not initialize window.adminAPI');
  }

  async function flush(ticks = 4): Promise<void> {
    for (let i = 0; i < ticks; i += 1) {
      await new Promise<void>((resolve) => {
        realSetTimeout(resolve, 0);
      });
    }
  }

  async function cleanup(): Promise<void> {
    fakeTimers.controller.clearAll();
    await happyWindow.happyDOM.close();
  }

  function byId<T extends HappyHTMLElement = HappyHTMLElement>(id: string): T {
    const el = document.getElementById(id);
    if (!el) {
      throw new Error(`Element #${id} not found in mounted DOM`);
    }
    return el as unknown as T;
  }

  function dispatch(element: { dispatchEvent(event: unknown): boolean }, type: string): void {
    element.dispatchEvent(new happyWindow.Event(type, { bubbles: true, cancelable: true }));
  }

  function keyDown(element: { dispatchEvent(event: unknown): boolean }, key: string): void {
    element.dispatchEvent(new happyWindow.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  }

  return {
    window: happyWindow,
    document,
    adminAPI: adminApiRef,
    requests,
    navigations,
    alerts,
    consoleErrors,
    objectUrls,
    timers: fakeTimers.controller,
    byId,
    dispatch,
    keyDown,
    flush,
    cleanup,
  };
}
