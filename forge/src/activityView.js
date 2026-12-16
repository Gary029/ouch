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

// ---------- the page's words ----------
//
// The page speaks the panel's words: a verdict is Go, Check or Stop, and a workflow move is Stopped, Went through or
// Approved, and an observe-only hold (would-block) is Would stop. Display only: the stored outcomes (pass, warn, stop;
// blocked, allowed, overridden, would-block), the CSV export and
// the rows the resolver returns keep their values.

export const VERDICT_WORD = { pass: 'Go', warn: 'Check', stop: 'Stop' };
const MOVE_WORD = [
  [/^Validator: overridden, approved by /, 'Approved by '],
  [/^Validator: overridden/, 'Approved'],
  [/^Validator: blocked/, 'Stopped'],
  [/^Validator: allowed/, 'Went through'],
  [/^Validator: would-block/, 'Would stop'],
];

/** A row's "What happened" in the page's words (row: one row of the activity reply). */
export function displayWhat(r) {
  const what = String(r?.what ?? '');
  if (r?.kind === 'validator') {
    for (const [re, word] of MOVE_WORD) if (re.test(what)) return what.replace(re, word);
    return what;
  }
  if (r?.kind === 'check' && VERDICT_WORD[r.outcome]) {
    return what.replace(new RegExp(`: ${r.outcome}( \\(|$)`), (m, tail) => `: ${VERDICT_WORD[r.outcome]}${tail}`);
  }
  return what;
}
