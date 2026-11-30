// CSV for Excel in Indonesian locale (Sprint 3, C11): ';' separator (',' is the decimal mark), UTF-8 BOM so names
// with accents survive, numbers that must stay text (phone numbers) wrapped as ="…" so Excel keeps every digit.
export interface Column<T> { header: string; value: (row: T) => string | number | null | undefined; text?: boolean }

export function toCsv<T>(rows: T[], columns: Column<T>[]): string {
  const cell = (v: string | number | null | undefined, text?: boolean) => {
    if (v === null || v === undefined || v === '') return '';
    const s = String(v);
    if (text && /^\+?\d{6,}$/.test(s)) return `="${s}"`;
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map((c) => cell(c.header)).join(';'), ...rows.map((r) => columns.map((c) => cell(c.value(r), c.text)).join(';'))];
  return '﻿' + lines.join('\r\n') + '\r\n';
}

export function downloadText(filename: string, content: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
