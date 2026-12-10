export interface PaginationElements {
  prevBtn: HTMLButtonElement | null;
  nextBtn: HTMLButtonElement | null;
  pageInfo: HTMLElement | null;
}

export interface PaginationOptions {
  limit?: number;
  elements?: PaginationElements;
  onPageChange: (page: number) => void | Promise<void>;
}

export interface PaginationController {
  readonly currentPage: number;
  readonly totalPages: number;
  readonly limit: number;
  update(page: number, pages: number): void;
}

export function formatDate(dateString: string): string {
  const date = new Date(dateString);
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function updateResultCount(
  resultCountEl: HTMLElement | null,
  total: number,
  currentRows: number,
  currentPage: number,
  limit: number,
): void {
  if (!resultCountEl) {
    return;
  }

  if (total === 0 || currentRows === 0) {
    resultCountEl.textContent = '0 results';
    return;
  }

  const start = (currentPage - 1) * limit + 1;
  const end = start + currentRows - 1;
  resultCountEl.textContent = `${start.toLocaleString()}-${end.toLocaleString()} of ${total.toLocaleString()}`;
}

export function createPaginationController(options: PaginationOptions): PaginationController {
  const limit = options.limit ?? 50;
  const prevBtn = options.elements
    ? options.elements.prevBtn
    : (document.getElementById('prevBtn') as HTMLButtonElement | null);
  const nextBtn = options.elements
    ? options.elements.nextBtn
    : (document.getElementById('nextBtn') as HTMLButtonElement | null);
  const pageInfo = options.elements
    ? options.elements.pageInfo
    : document.getElementById('pageInfo');

  let currentPage = 1;
  let totalPages = 1;

  prevBtn?.addEventListener('click', () => {
    if (currentPage > 1) {
      void options.onPageChange(currentPage - 1);
    }
  });

  nextBtn?.addEventListener('click', () => {
    if (currentPage < totalPages) {
      void options.onPageChange(currentPage + 1);
    }
  });

  return {
    get currentPage() {
      return currentPage;
    },
    get totalPages() {
      return totalPages;
    },
    get limit() {
      return limit;
    },
    update(page: number, pages: number) {
      currentPage = page;
      totalPages = pages;

      if (pageInfo) {
        pageInfo.textContent = `Page ${currentPage} of ${totalPages}`;
      }
      if (prevBtn) {
        prevBtn.disabled = currentPage <= 1;
      }
      if (nextBtn) {
        nextBtn.disabled = currentPage >= totalPages;
      }
    },
  };
}
