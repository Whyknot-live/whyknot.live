export interface FormatAdminDateOptions {
  locale?: string;
  day?: 'numeric' | '2-digit';
  method?: 'toLocaleDateString' | 'toLocaleString';
  invalidFallback?: string;
}

export interface FormatResultRangeOptions {
  page: number;
  limit: number;
  rowCount: number;
  total: number;
  emptyLabel?: string;
  separator?: string;
  localizeNumbers?: boolean;
}

export interface PaginationButtonElement {
  disabled: boolean;
  addEventListener(type: 'click', listener: () => void): void;
}

export interface PaginationLabelElement {
  textContent: string | null;
}

export interface PaginationControllerOptions {
  prevBtn: PaginationButtonElement;
  nextBtn: PaginationButtonElement;
  pageInfo: PaginationLabelElement;
  onPageChange: (nextPage: number) => void | Promise<void>;
  initialPage?: number;
  initialTotalPages?: number;
}

export interface PaginationController {
  getPage(): number;
  getTotalPages(): number;
  update(page: number, totalPages: number): void;
}

export interface ClickableElement {
  addEventListener(type: 'click', listener: () => void): void;
}

export async function requireAdminAuth(redirectTo = '/'): Promise<boolean> {
  const isAuth = await window.adminAPI.isAuthenticated();
  if (!isAuth) {
    window.location.href = redirectTo;
    return false;
  }
  return true;
}

export function bindLogoutButton(
  target: string | ClickableElement | null = 'logoutBtn',
): ClickableElement | null {
  const button =
    typeof target === 'string' ? document.getElementById(target) : target;

  if (!button) {
    return null;
  }

  button.addEventListener('click', () => {
    void window.adminAPI.logout();
  });

  return button;
}

export function formatAdminDate(
  value: string | number | Date | null | undefined,
  options: FormatAdminDateOptions = {},
): string {
  const {
    locale = 'en-US',
    day = 'numeric',
    method = 'toLocaleDateString',
    invalidFallback,
  } = options;

  if (value === null || value === undefined || value === '') {
    if (invalidFallback !== undefined) {
      return invalidFallback;
    }
  }

  const date = value instanceof Date ? value : new Date(value ?? '');
  if (Number.isNaN(date.getTime()) && invalidFallback !== undefined) {
    return invalidFallback;
  }

  const formatOptions: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: 'short',
    day,
    hour: '2-digit',
    minute: '2-digit',
  };

  return method === 'toLocaleString'
    ? date.toLocaleString(locale, formatOptions)
    : date.toLocaleDateString(locale, formatOptions);
}

export function formatResultRange(options: FormatResultRangeOptions): string {
  const {
    page,
    limit,
    rowCount,
    total,
    emptyLabel = '0 results',
    separator = '-',
    localizeNumbers = true,
  } = options;

  if (total <= 0 || rowCount <= 0) {
    return emptyLabel;
  }

  const start = (page - 1) * limit + 1;
  const end = start + rowCount - 1;
  const formatNumber = (n: number) =>
    localizeNumbers ? n.toLocaleString() : String(n);

  return `${formatNumber(start)}${separator}${formatNumber(end)} of ${formatNumber(total)}`;
}

export function createPaginationController(
  options: PaginationControllerOptions,
): PaginationController {
  const {
    prevBtn,
    nextBtn,
    pageInfo,
    onPageChange,
    initialPage = 1,
    initialTotalPages = 1,
  } = options;

  let currentPage = initialPage;
  let totalPages = initialTotalPages;

  function update(page: number, nextTotalPages: number): void {
    currentPage = page;
    totalPages = nextTotalPages;
    pageInfo.textContent = `Page ${currentPage} of ${totalPages}`;
    prevBtn.disabled = currentPage <= 1;
    nextBtn.disabled = currentPage >= totalPages;
  }

  prevBtn.addEventListener('click', () => {
    if (currentPage > 1) {
      void onPageChange(currentPage - 1);
    }
  });

  nextBtn.addEventListener('click', () => {
    if (currentPage < totalPages) {
      void onPageChange(currentPage + 1);
    }
  });

  return {
    getPage: () => currentPage,
    getTotalPages: () => totalPages,
    update,
  };
}
