export interface RowFocusSnapshot {
  rowKey: string | null;
  rowIndex: number;
  prevRowKey: string | null;
  nextRowKey: string | null;
}

export interface RestoreRowFocusOptions {
  emptyState?: HTMLElement | null;
  mainContent?: HTMLElement | null;
}

const STATUS_REGION_ID = 'a11yStatusRegion';
const ALERT_REGION_ID = 'a11yAlertRegion';

function announceToRegion(regionId: string, message: string): void {
  const region = document.getElementById(regionId);
  if (!region) {
    return;
  }

  const trimmed = message.trim();
  region.textContent = '';

  if (!trimmed) {
    return;
  }

  window.requestAnimationFrame(() => {
    region.textContent = trimmed;
  });
}

export function announceStatus(message: string): void {
  announceToRegion(STATUS_REGION_ID, message);
}

export function announceError(message: string): void {
  announceToRegion(ALERT_REGION_ID, message);
}

function getDataRows(tableBody: HTMLTableSectionElement): HTMLTableRowElement[] {
  return Array.from(tableBody.querySelectorAll<HTMLTableRowElement>('tr[data-row-key]'));
}

function findFirstEnabledButton(row: HTMLTableRowElement | undefined): HTMLButtonElement | null {
  if (!row) {
    return null;
  }
  return row.querySelector<HTMLButtonElement>('button:not(:disabled)');
}

function findActiveRow(
  tableBody: HTMLTableSectionElement,
  rows: HTMLTableRowElement[],
  rowKey?: string,
): HTMLTableRowElement | null {
  if (rowKey) {
    const matched = rows.find((row) => row.dataset.rowKey === rowKey);
    if (matched) {
      return matched;
    }
  }

  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !tableBody.contains(active)) {
    return null;
  }

  const directRow = active.closest<HTMLTableRowElement>('tr[data-row-key]');
  if (directRow && tableBody.contains(directRow)) {
    return directRow;
  }

  const enclosingRow = active.closest('tr');
  if (enclosingRow && enclosingRow.previousElementSibling instanceof HTMLTableRowElement) {
    const prevRow = enclosingRow.previousElementSibling;
    if (prevRow.dataset.rowKey) {
      return prevRow;
    }
  }

  return null;
}

export function captureRowFocus(
  tableBody: HTMLTableSectionElement,
  rowKey?: string,
): RowFocusSnapshot | null {
  const rows = getDataRows(tableBody);
  if (rows.length === 0) {
    return null;
  }

  const targetRow = findActiveRow(tableBody, rows, rowKey);
  if (!targetRow) {
    return null;
  }

  const rowIndex = rows.indexOf(targetRow);
  if (rowIndex === -1) {
    return null;
  }

  return {
    rowKey: targetRow.dataset.rowKey ?? null,
    rowIndex,
    prevRowKey: rowIndex > 0 ? (rows[rowIndex - 1]?.dataset.rowKey ?? null) : null,
    nextRowKey: rowIndex < rows.length - 1 ? (rows[rowIndex + 1]?.dataset.rowKey ?? null) : null,
  };
}

export function restoreRowFocus(
  tableBody: HTMLTableSectionElement,
  snapshot: RowFocusSnapshot | null,
  options: RestoreRowFocusOptions = {},
): void {
  const rows = getDataRows(tableBody);

  if (snapshot && rows.length > 0) {
    if (snapshot.rowKey) {
      const sameRow = rows.find((row) => row.dataset.rowKey === snapshot.rowKey);
      const sameRowBtn = findFirstEnabledButton(sameRow);
      if (sameRowBtn) {
        sameRowBtn.focus();
        return;
      }
    }

    if (snapshot.nextRowKey) {
      const nextRow = rows.find((row) => row.dataset.rowKey === snapshot.nextRowKey);
      const nextRowBtn = findFirstEnabledButton(nextRow);
      if (nextRowBtn) {
        nextRowBtn.focus();
        return;
      }
    }

    const rowAtSameIndex = rows[snapshot.rowIndex];
    const indexBtn = findFirstEnabledButton(rowAtSameIndex);
    if (indexBtn) {
      indexBtn.focus();
      return;
    }

    if (snapshot.prevRowKey) {
      const prevRow = rows.find((row) => row.dataset.rowKey === snapshot.prevRowKey);
      const prevRowBtn = findFirstEnabledButton(prevRow);
      if (prevRowBtn) {
        prevRowBtn.focus();
        return;
      }
    }

    const fallbackIndex = Math.min(Math.max(snapshot.rowIndex - 1, 0), rows.length - 1);
    const fallbackRowBtn = findFirstEnabledButton(rows[fallbackIndex]);
    if (fallbackRowBtn) {
      fallbackRowBtn.focus();
      return;
    }
  }

  const anyEnabledBtn = tableBody.querySelector<HTMLButtonElement>('tr[data-row-key] button:not(:disabled)');
  if (anyEnabledBtn) {
    anyEnabledBtn.focus();
    return;
  }

  const emptyState = options.emptyState ?? document.getElementById('emptyState');
  if (emptyState && emptyState.style.display !== 'none' && !emptyState.hidden) {
    if (!emptyState.hasAttribute('tabindex')) {
      emptyState.setAttribute('tabindex', '-1');
    }
    emptyState.focus();
    return;
  }

  const mainContent = options.mainContent ?? document.getElementById('main-content');
  if (mainContent) {
    mainContent.focus();
  }
}
