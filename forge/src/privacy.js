// Personal data reporting (Atlassian user privacy guidelines for Forge apps). Once a week (scheduled trigger
// ouch-privacy-report) Ouch lists every Atlassian account id it stores in Forge SQL, reports them to Atlassian's
// personal data reporting API (@forge/api privacy.reportPersonalData: POST /app/report-accounts, at most 90 accounts
// a request) and erases what it holds on each account the API says is closed. No Forge imports: index.js passes in
// the SQL client and the reporting call, so tests run on mocks.
//
// What is stored: account ids only (no names, emails or avatars), so an "updated" account needs nothing refreshed.
// The one place a display name can sit is the free-text reasons of a check (verdicts.reasons): a collision line
// names the AI agent holding the lane ("... the lane held by <name> on PAY-2"), and a delegation line names the
// agents of the chain. Erasure clears those reasons too (eraseAccount below).
//
// Logs carry counts and HTTP status codes only: never an account id, a work item key or an error body.

/** At most this many accounts in one request (the API's limit, @forge/api privacy LIMIT). */
export const BATCH = 90;
/** Stands in for a closed account in a column that must keep a value (approvals.approved_by is NOT NULL). */
export const ERASED = 'closed-account';
/** A run is skipped if another one started less than this long ago (duplicate trigger invocations). */
export const MIN_GAP_MS = 6 * 24 * 60 * 60 * 1000;
/** How often a rate-limited request is retried, and the longest Retry-After honoured. */
export const MAX_RETRIES = 3;
export const MAX_RETRY_AFTER_MS = 60 * 1000;
/** The reasons a check keeps after a closed account's name was removed from them. */
export const REDACTED_REASONS = JSON.stringify(['Reason removed: it named an Atlassian account that was closed']);

const ACCOUNT_RE = /^[A-Za-z0-9:_-]{1,128}$/;
const NOT_ACCOUNTS = new Set(['*', '-', 'unknown', ERASED]);
const KEY_RE = /^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$/;

/** Whether a stored value is an Atlassian account id worth reporting (not '*', '-', 'unknown' or the erased marker). */
export const reportable = (id) => typeof id === 'string' && ACCOUNT_RE.test(id) && !NOT_ACCOUNTS.has(id);

const MS_CREATED = 'UNIX_TIMESTAMP(created_at) * 1000';

/**
 * Every column that holds an account id: [table, column, time column (epoch ms expression)]. The time is when Ouch
 * stored it, so the earliest per account is the updatedAt Ouch reports. Checked against migrations.js by a test.
 */
export const ACCOUNT_COLUMNS = [
  ['verdicts', 'actor_id', MS_CREATED],
  ['agent_verdicts', 'actor_id', 'at_ms'],
  ['validator_decisions', 'actor_id', MS_CREATED],
  ['validator_decisions', 'approved_by', MS_CREATED],
  ['validator_decisions', 'simulated_by', MS_CREATED],
  ['clearance_settings', 'updated_by', 'updated_at_ms'],
  ['agent_pause_events', 'account_id', 'at_ms'],
  ['agent_pause_events', 'by_account', 'at_ms'],
  ['lanes', 'agent_id', 'opened_at_ms'],
  ['lane_events', 'agent_id', 'at_ms'],
  ['lane_events', 'other_agent', 'at_ms'],
  ['agent_changes', 'agent_id', 'at_ms'],
  ['approvals', 'agent_id', 'at_ms'],
  ['approvals', 'approved_by', 'at_ms'],
  ['approvals', 'revoked_by', 'revoked_at_ms'],
  ['app_accounts', 'account_id', 'updated_at_ms'],
  ['app_accounts', 'updated_by', 'updated_at_ms'],
  ['reviewer_accounts', 'account_id', 'at_ms'],
];

/** The SELECT for one column: each distinct id with the earliest time it was stored. Names come from the list above, never from input. */
export const columnQuery = ([table, column, time]) =>
  `SELECT ${column} AS id, MIN(${time}) AS t FROM ${table} WHERE ${column} IS NOT NULL GROUP BY ${column}`;
// Account ids inside other values: the delegation chain of a check (JSON [{ itemKey, accountId }]) and the dedupe
// key of an assignment comment ("<item>|<agent>|<assignment>", assessment.commentKey).
export const CHAIN_QUERY = `SELECT chain, MIN(${MS_CREATED}) AS t FROM verdicts WHERE chain IS NOT NULL GROUP BY chain`;
export const COMMENT_KEYS_QUERY = 'SELECT dedupe_key, at_ms AS t FROM comment_keys';

export function chainAccounts(chain) {
  try {
    const links = JSON.parse(chain);
    return Array.isArray(links) ? links.map((l) => l?.accountId).filter(reportable) : [];
  } catch { return []; }
}
export function commentKeyAccount(key) {
  const parts = String(key ?? '').split('|');
  return parts.length >= 3 && reportable(parts[1]) ? parts[1] : null;
}

/**
 * Every account id Ouch stores, with the earliest time it was stored: Map(accountId -> epoch ms).
 * query(sql, params?) -> rows.
 */
export async function collectAccounts(query, nowMs = Date.now()) {
  const out = new Map();
  const add = (id, t) => {
    if (!reportable(id)) return;
    let ms = Number(t);
    if (!Number.isFinite(ms) || ms <= 0 || ms > nowMs) ms = nowMs;
    const was = out.get(id);
    if (was === undefined || ms < was) out.set(id, ms);
  };
  for (const col of ACCOUNT_COLUMNS) for (const r of await query(columnQuery(col))) add(r.id, r.t);
  for (const r of await query(CHAIN_QUERY)) for (const id of chainAccounts(r.chain)) add(id, r.t);
  for (const r of await query(COMMENT_KEYS_QUERY)) add(commentKeyAccount(r.dedupe_key), r.t);
  return out;
}

/** The LIKE pattern of a JSON chain that holds this account ("accountId":"<id>"), with LIKE wildcards escaped. */
const likeEscape = (s) => String(s).replace(/[\\%_]/g, (c) => `\\${c}`);
export const chainPattern = (id) => `%"accountId":"${likeEscape(id)}"%`;
export const commentKeyPattern = (id) => `%|${likeEscape(id)}|%`;

/**
 * The statements that erase one closed account, in order: [sql, params]. Rows about the account (its checks, its
 * cached verdicts, its lanes, its budget rows, pauses of it, approvals for it, its app-account entry, reviewer picks
 * of it, its comment keys) are deleted. Where it only appears as the person who did something to someone else's row
 * (approved, revoked, paused, changed a setting, clicked a simulation) the column is cleared, so the audit trail and
 * the approval stay but no longer say who. Reasons of checks that quote its name (a collision with its lane, a
 * delegation chain through it) are replaced first, while its lanes are still there to find them. Every statement is
 * idempotent, so a run that stops part way is finished by the next one (the account is still stored, so it is
 * reported again).
 * laneKeys: the work item keys of the account's lanes (eraseAccount reads them).
 */
export function eraseStatements(id, laneKeys = []) {
  const keys = [...new Set(laneKeys)].filter((k) => KEY_RE.test(k)).slice(0, 200);
  return [
    ...keys.map((k) => ['UPDATE verdicts SET reasons = ? WHERE reasons LIKE ?', [REDACTED_REASONS, `%held by % on ${likeEscape(k)}%`]]),
    ['DELETE FROM verdicts WHERE actor_id = ?', [id]],
    ['DELETE FROM verdicts WHERE chain LIKE ?', [chainPattern(id)]],
    ['DELETE FROM agent_verdicts WHERE actor_id = ?', [id]],
    ['DELETE FROM validator_decisions WHERE actor_id = ?', [id]],
    ['UPDATE validator_decisions SET approved_by = NULL WHERE approved_by = ?', [id]],
    ['UPDATE validator_decisions SET simulated_by = NULL WHERE simulated_by = ?', [id]],
    ['UPDATE clearance_settings SET updated_by = NULL WHERE updated_by = ?', [id]],
    ['DELETE FROM agent_pause_events WHERE account_id = ?', [id]],
    ['UPDATE agent_pause_events SET by_account = NULL WHERE by_account = ?', [id]],
    ['DELETE FROM agent_changes WHERE agent_id = ?', [id]],
    ['DELETE FROM approvals WHERE agent_id = ?', [id]],
    ['UPDATE approvals SET approved_by = ? WHERE approved_by = ?', [ERASED, id]],
    ['UPDATE approvals SET revoked_by = NULL WHERE revoked_by = ?', [id]],
    ['DELETE FROM app_accounts WHERE account_id = ?', [id]],
    ['UPDATE app_accounts SET updated_by = NULL WHERE updated_by = ?', [id]],
    ['DELETE FROM reviewer_accounts WHERE account_id = ?', [id]],
    ['DELETE FROM comment_keys WHERE dedupe_key LIKE ?', [commentKeyPattern(id)]],
    ['UPDATE lane_events SET other_agent = NULL WHERE other_agent = ?', [id]],
    // Lanes last: their keys find the reasons above.
    ['DELETE FROM lane_events WHERE agent_id = ?', [id]],
    ['DELETE FROM lanes WHERE agent_id = ?', [id]],
  ];
}

/** The lane keys of an account, from its lanes and lane history (and the items others collided with it on). */
export const LANE_KEYS_QUERY = `SELECT issue_key AS k FROM lanes WHERE agent_id = ?
  UNION SELECT issue_key AS k FROM lane_events WHERE agent_id = ?
  UNION SELECT other_issue AS k FROM lane_events WHERE other_agent = ? AND other_issue IS NOT NULL`;

/** Erases one closed account: query(sql, params) -> rows, exec(sql, params). Throws on the first failed statement. */
export async function eraseAccount(id, { query, exec }) {
  if (!reportable(id)) return 0;
  const laneKeys = (await query(LANE_KEYS_QUERY, [id, id, id])).map((r) => r.k);
  const steps = eraseStatements(id, laneKeys);
  for (const [statement, params] of steps) await exec(statement, params);
  return steps.length;
}

const statusOf = (e) => (Number.isInteger(e?.status) ? e.status : null);
function retryAfterMs(e) {
  const raw = typeof e?.headers?.get === 'function' ? e.headers.get('Retry-After') : null;
  const s = Number(raw);
  return Math.min(Number.isFinite(s) && s > 0 ? s * 1000 : 5000, MAX_RETRY_AFTER_MS);
}

/**
 * Reports accounts in batches of BATCH and erases the closed ones after each batch, so a run that stops part way
 * keeps what it did. deps:
 *   report(accounts) -> [{ accountId, status: 'closed' | 'updated' }]; throws the Response (or an error) otherwise
 *   erase(accountId)
 *   log(line), sleep(ms), now() -> epoch ms, deadlineMs (no batch is started after it)
 * A 429 waits Retry-After (at most MAX_RETRY_AFTER_MS) and retries, at most MAX_RETRIES times. A 400 skips that batch
 * (its accounts are reported again next week). Anything else stops the run: the next weekly run starts over.
 * Returns { reported, closed, updated, erased, skipped, status: 'done' | 'stopped' | 'out-of-time' }.
 */
export async function reportAndErase(accounts, { report, erase, log = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, deadlineMs = Infinity }) {
  const out = { reported: 0, closed: 0, updated: 0, erased: 0, skipped: 0, status: 'done' };
  const list = [...accounts].map(([accountId, ms]) => ({ accountId, updatedAt: new Date(ms).toISOString() }));
  const sent = new Set(list.map((a) => a.accountId));
  for (let i = 0; i < list.length; i += BATCH) {
    if (now() > deadlineMs) { out.status = 'out-of-time'; break; }
    const batch = list.slice(i, i + BATCH);
    let updates = null;
    for (let attempt = 0; ; attempt++) {
      try {
        updates = await report(batch);
        break;
      } catch (e) {
        const status = statusOf(e);
        if (status === 429 && attempt < MAX_RETRIES) {
          const wait = retryAfterMs(e);
          log(`privacy report: 429, retrying in ${Math.round(wait / 1000)} s`);
          await sleep(wait);
          continue;
        }
        log(`privacy report: batch ${i / BATCH + 1} failed with status ${status ?? 'none'}`);
        if (status === 400) { out.skipped += batch.length; break; }
        out.status = 'stopped';
        return out;
      }
    }
    if (!updates) continue;
    out.reported += batch.length;
    for (const u of Array.isArray(updates) ? updates : []) {
      // Only accounts of this run: a reply never makes Ouch erase an id it did not send.
      if (!u || !sent.has(u.accountId)) continue;
      if (u.status === 'updated') { out.updated += 1; continue; } // ids only: nothing to refresh
      if (u.status !== 'closed') continue;
      out.closed += 1;
      try {
        await erase(u.accountId);
        out.erased += 1;
      } catch (e) {
        log(`privacy report: erasing a closed account failed (${statusOf(e) ?? e?.code ?? 'sql error'})`);
        out.status = 'stopped';
        return out;
      }
    }
  }
  return out;
}

/**
 * One scheduled run. deps: query, exec (SQL), report (privacy.reportPersonalData), log, sleep, now, timeBudgetMs.
 * Skips if another run started less than MIN_GAP_MS ago or one is claimed for today (privacy_runs, migrations.js
 * v034): duplicate invocations do not report the same accounts twice in one cycle.
 */
export async function runPersonalDataReport({ query, exec, report, log = () => {}, sleep, now = Date.now, timeBudgetMs = 10 * 60 * 1000 }) {
  const startedAt = now();
  const day = new Date(startedAt).toISOString().slice(0, 10);
  const last = Number((await query("SELECT MAX(started_at_ms) AS last FROM privacy_runs WHERE status <> 'failed'"))[0]?.last) || 0;
  if (last && startedAt - last < MIN_GAP_MS) { log('privacy report: skipped, a run started less than 6 days ago'); return { status: 'skipped' }; }
  try {
    await exec("INSERT INTO privacy_runs (run_day, started_at_ms, status) VALUES (?, ?, 'running')", [day, startedAt]);
  } catch (e) {
    if (/ER_DUP_ENTRY|Duplicate entry|\b1062\b/i.test(`${e?.message} ${e?.code} ${e?.cause?.message ?? ''}`)) {
      log('privacy report: skipped, already run today');
      return { status: 'skipped' };
    }
    throw e;
  }
  let result;
  try {
    const accounts = await collectAccounts(query, startedAt);
    result = await reportAndErase(accounts, {
      report, log, sleep, now, deadlineMs: startedAt + timeBudgetMs,
      erase: (id) => eraseAccount(id, { query, exec }),
    });
  } catch (e) {
    result = { reported: 0, closed: 0, erased: 0, status: 'failed' };
    log(`privacy report: failed (${e?.code ?? 'error'})`);
  }
  log(`privacy report: ${result.status}, ${result.reported} reported, ${result.closed} closed, ${result.erased} erased`);
  await exec('UPDATE privacy_runs SET finished_at_ms = ?, reported = ?, closed = ?, status = ? WHERE run_day = ?',
    [now(), result.reported, result.closed, result.status === 'done' ? 'done' : result.status === 'failed' ? 'failed' : 'partial', day]).catch(() => {});
  return result;
}
