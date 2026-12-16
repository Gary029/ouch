// Browser-safe helpers shared by the agent activity page (bundled by esbuild) and activity.js (tested in Node).
// No imports, so the admin bundle stays small.

export const PAGE_SIZE = 50;

/** One page of rows (1-based), clamped to the pages that exist. */
export function paginate(rows, page = 1, size = PAGE_SIZE) {
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const p = Math.min(Math.max(1, Math.trunc(Number(page)) || 1), pages);
  return { rows: rows.slice((p - 1) * size, p * size), page: p, pages, total };
}

/**
 * One CSV cell. Quotes cells that hold a comma, quote or line break (quotes doubled), and neutralises spreadsheet
 * formulas: a cell that starts with = + - @ (or a tab or carriage return, which some spreadsheets skip before
 * reading a formula) gets a leading apostrophe.
 */
export function csvCell(v) {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const CSV_COLUMNS = [
  ['Time (UTC)', (r) => (Number.isFinite(r.atMs) ? new Date(r.atMs).toISOString() : '')],
  ['Work item', (r) => r.issueKey],
  ['Actor', (r) => r.actor],
  ['Actor account', (r) => r.actorId],
  ['What happened', (r) => r.what],
  ['Approved by account', (r) => r.approvedBy],
  ['Score', (r) => r.score],
  ['Reason', (r) => r.reason],
];

/** The rows as CSV text (CRLF line ends, as RFC 4180 has them). */
export function toCsv(rows) {
  const lines = [CSV_COLUMNS.map(([h]) => csvCell(h)).join(',')];
  for (const r of rows) lines.push(CSV_COLUMNS.map(([, get]) => csvCell(get(r))).join(','));
  return `${lines.join('\r\n')}\r\n`;
}
