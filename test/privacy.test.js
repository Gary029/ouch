// Personal data reporting (forge/src/privacy.js): the weekly check of stored account ids against Atlassian's
// personal data reporting API, and the erasure of closed accounts. Runs on a small in-memory SQL stand-in that
// understands only the statement shapes privacy.js uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MIGRATIONS } from '../forge/src/migrations.js';
import {
  ACCOUNT_COLUMNS, BATCH, ERASED, REDACTED_REASONS, MIN_GAP_MS, collectAccounts, reportAndErase, eraseStatements,
  eraseAccount, runPersonalDataReport, reportable, chainAccounts, commentKeyAccount,
} from '../forge/src/privacy.js';

const manifest = readFileSync(new URL('../forge/manifest.yml', import.meta.url), 'utf8');
const source = readFileSync(new URL('../forge/src/privacy.js', import.meta.url), 'utf8');
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 17, 3, 0, 0);

// ---------- in-memory SQL ----------

const likeRe = (pattern) => {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\' && i + 1 < pattern.length) re += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    else if (c === '%') re += '[\\s\\S]*';
    else if (c === '_') re += '.';
    else re += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
};

function memSql(tables) {
  const db = structuredClone(tables);
  for (const t of [...ACCOUNT_COLUMNS.map(([name]) => name), 'comment_keys']) db[t] ??= [];
  db.privacy_runs ??= [];
  const ran = [];
  const ms = (r, time) => (time.startsWith('UNIX_TIMESTAMP') ? r.created_ms : r[time]);
  const query = async (q, params = []) => {
    ran.push(q);
    let m;
    if ((m = /^SELECT (\w+) AS id, MIN\((.+)\) AS t FROM (\w+) WHERE \w+ IS NOT NULL GROUP BY \w+$/.exec(q))) {
      const [, col, time, table] = m;
      const out = new Map();
      for (const r of db[table]) if (r[col] != null) out.set(r[col], Math.min(out.get(r[col]) ?? Infinity, Number(ms(r, time)) || Infinity));
      return [...out].map(([id, t]) => ({ id, t: t === Infinity ? null : t }));
    }
    if (q.startsWith('SELECT chain')) return db.verdicts.filter((r) => r.chain != null).map((r) => ({ chain: r.chain, t: r.created_ms }));
    if (q.startsWith('SELECT dedupe_key')) return db.comment_keys.map((r) => ({ dedupe_key: r.dedupe_key, t: r.at_ms }));
    if (q.startsWith('SELECT issue_key AS k FROM lanes')) {
      const [id] = params;
      return [
        ...db.lanes.filter((r) => r.agent_id === id).map((r) => ({ k: r.issue_key })),
        ...db.lane_events.filter((r) => r.agent_id === id).map((r) => ({ k: r.issue_key })),
        ...db.lane_events.filter((r) => r.other_agent === id && r.other_issue).map((r) => ({ k: r.other_issue })),
      ];
    }
    if (q.startsWith('SELECT MAX(started_at_ms)')) {
      const ok = db.privacy_runs.filter((r) => r.status !== 'failed');
      return [{ last: ok.length ? Math.max(...ok.map((r) => r.started_at_ms)) : null }];
    }
    throw new Error(`unexpected query: ${q}`);
  };
  const exec = async (q, params = []) => {
    ran.push(q);
    let m;
    if ((m = /^DELETE FROM (\w+) WHERE (\w+) (=|LIKE) \?$/.exec(q))) {
      const [, table, col, op] = m;
      const hit = op === '=' ? (v) => v === params[0] : (v) => v != null && likeRe(params[0]).test(v);
      db[table] = db[table].filter((r) => !hit(r[col]));
      return;
    }
    if ((m = /^UPDATE (\w+) SET (\w+) = (NULL|\?) WHERE (\w+) (=|LIKE) \?$/.exec(q))) {
      const [, table, set, value, col, op] = m;
      const v = value === 'NULL' ? null : params[0];
      const p = params[value === 'NULL' ? 0 : 1];
      const hit = op === '=' ? (x) => x === p : (x) => x != null && likeRe(p).test(x);
      for (const r of db[table]) if (hit(r[col])) r[set] = v;
      return;
    }
    if (q.startsWith('INSERT INTO privacy_runs')) {
      if (db.privacy_runs.some((r) => r.run_day === params[0])) throw Object.assign(new Error("Duplicate entry for key 'PRIMARY'"), { code: 'ER_DUP_ENTRY' });
      db.privacy_runs.push({ run_day: params[0], started_at_ms: params[1], status: 'running' });
      return;
    }
    if (q.startsWith('UPDATE privacy_runs')) {
      const r = db.privacy_runs.find((x) => x.run_day === params[4]);
      Object.assign(r, { finished_at_ms: params[0], reported: params[1], closed: params[2], status: params[3] });
      return;
    }
    throw new Error(`unexpected statement: ${q}`);
  };
  return { db, query, exec, ran };
}

const X = '712020:closed-person'; // the account the API reports closed
const Y = '557058:still-here';
const AGENT = '5b10ac8d82e05b22cc7d4ef5';

function seed() {
  return {
    verdicts: [
      { id: 1, issue_key: 'PAY-1', actor_id: X, reasons: '["Reaches PAY-11 Decision in 1 hop"]', chain: null, created_ms: NOW - 30 * DAY },
      { id: 2, issue_key: 'PAY-3', actor_id: Y, reasons: '["Overlaps PAY-4 with the lane held by Closed Person on PAY-2"]', chain: null, created_ms: NOW - 20 * DAY },
      { id: 3, issue_key: 'PAY-5', actor_id: AGENT, reasons: '["Delegated: PAY-2 Closed Person"]', chain: JSON.stringify([{ itemKey: 'PAY-5', accountId: AGENT }, { itemKey: 'PAY-2', accountId: X }]), created_ms: NOW - 10 * DAY },
      { id: 4, issue_key: 'PAY-6', actor_id: Y, reasons: '["Reaches PAY-11 Decision in 2 hops"]', chain: null, created_ms: NOW - 5 * DAY },
    ],
    agent_verdicts: [{ id: 1, issue_key: 'PAY-2', actor_id: X, at_ms: NOW - 9 * DAY }, { id: 2, issue_key: 'PAY-5', actor_id: AGENT, at_ms: NOW - 9 * DAY }],
    validator_decisions: [
      { id: 1, issue_key: 'PAY-2', actor_id: X, approved_by: null, simulated_by: null, created_ms: NOW - 8 * DAY },
      { id: 2, issue_key: 'PAY-5', actor_id: AGENT, approved_by: X, simulated_by: X, created_ms: NOW - 8 * DAY },
    ],
    clearance_settings: [{ scope: '*', updated_by: X, updated_at_ms: NOW - 40 * DAY }],
    agent_pause_events: [{ id: 1, account_id: X, by_account: Y, at_ms: NOW - 7 * DAY }, { id: 2, account_id: AGENT, by_account: X, at_ms: NOW - 7 * DAY }],
    lanes: [{ id: 1, issue_key: 'PAY-2', agent_id: X, opened_at_ms: NOW - 20 * DAY }, { id: 2, issue_key: 'PAY-5', agent_id: AGENT, opened_at_ms: NOW - 6 * DAY }],
    lane_events: [
      { id: 1, issue_key: 'PAY-2', agent_id: X, other_agent: null, other_issue: null, at_ms: NOW - 20 * DAY },
      { id: 2, issue_key: 'PAY-3', agent_id: Y, other_agent: X, other_issue: 'PAY-2', at_ms: NOW - 20 * DAY },
    ],
    agent_changes: [{ id: 1, issue_key: 'PAY-2', agent_id: X, at_ms: NOW - 9 * DAY }],
    approvals: [
      { id: 1, issue_key: 'PAY-2', agent_id: X, approved_by: Y, revoked_by: null, at_ms: NOW - 9 * DAY, revoked_at_ms: null },
      { id: 2, issue_key: 'PAY-5', agent_id: AGENT, approved_by: X, revoked_by: null, at_ms: NOW - 9 * DAY, revoked_at_ms: null },
      { id: 3, issue_key: 'PAY-6', agent_id: '*', approved_by: Y, revoked_by: X, at_ms: NOW - 9 * DAY, revoked_at_ms: NOW - 8 * DAY },
    ],
    app_accounts: [{ account_id: X, updated_by: Y, updated_at_ms: NOW - 9 * DAY }, { account_id: AGENT, updated_by: X, updated_at_ms: NOW - 9 * DAY }],
    reviewer_accounts: [{ issue_key: 'PAY-1', reach_hash: 'h', account_id: X, at_ms: NOW - DAY }, { issue_key: 'PAY-6', reach_hash: 'h', account_id: Y, at_ms: NOW - DAY }],
    comment_keys: [{ dedupe_key: `PAY-2|${X}|10001`, at_ms: NOW - 9 * DAY }, { dedupe_key: `PAY-5|${AGENT}|10002`, at_ms: NOW - 9 * DAY }],
  };
}

const allValues = (db) => JSON.stringify(Object.fromEntries(Object.entries(db).filter(([t]) => t !== 'privacy_runs')));

// ---------- schema coverage ----------

test('every column of Ouch\'s tables that can hold an account id is collected', () => {
  const ddl = MIGRATIONS.map(([, s]) => s).join('\n');
  // Columns named like an account: actor_id, agent_id, account_id, other_agent, by_account, *_by.
  const named = new Set();
  for (const [, s] of MIGRATIONS) {
    const table = /(?:CREATE TABLE IF NOT EXISTS|ALTER TABLE) (\w+)/.exec(s)?.[1];
    if (!table || table === 'privacy_runs') continue;
    for (const m of s.matchAll(/(?:^|[\s(,]|ADD COLUMN )(\w*(?:actor_id|agent_id|account_id|other_agent|by_account|_by))\s+VARCHAR/gm)) named.add(`${table}.${m[1]}`);
  }
  const collected = new Set(ACCOUNT_COLUMNS.map(([t, c]) => `${t}.${c}`));
  assert.ok(named.size >= 18, `found ${named.size} columns`);
  for (const c of named) assert.ok(collected.has(c), `${c} is not collected`);
  for (const [t, c, time] of ACCOUNT_COLUMNS) {
    assert.match(ddl, new RegExp(`\\b${c}\\b`), `${t}.${c} exists`);
    if (!time.startsWith('UNIX_TIMESTAMP')) assert.match(ddl, new RegExp(`\\b${time}\\b`), `${t}.${time} exists`);
  }
  // reviewer_picks (names) is dropped; privacy_runs holds counts only.
  assert.match(ddl, /DROP TABLE IF EXISTS reviewer_picks/);
  assert.doesNotMatch(MIGRATIONS.find(([n]) => n === 'v034_privacy_runs')[1], /account/);
});

test('privacy.js has no imports, so it adds no egress and runs under test', () => {
  assert.doesNotMatch(source, /^\s*import\s/m);
  assert.doesNotMatch(source, /fetch\(|https?:\/\//);
});

// ---------- manifest ----------

test('manifest: a weekly scheduled trigger, its function, and the report:personal-data scope; still no web trigger', () => {
  assert.match(manifest, /scheduledTrigger:\s*\n(?:\s*#.*\n)*\s*- key: ouch-privacy-report\s*\n\s*function: privacy-report\s*\n\s*interval: week/);
  assert.match(manifest, /- key: privacy-report\s*\n\s*handler: index\.privacyReport\s*\n\s*timeoutSeconds: 900/);
  assert.match(manifest, /^\s*- report:personal-data\s*$/m);
  assert.doesNotMatch(manifest, /^\s*webtrigger\s*:/m);
  assert.equal((manifest.match(/^\s*interval:/gm) || []).length, 1);
});

// ---------- collecting ----------

test('reportable ids: no wildcard, placeholder, unknown or malformed values', () => {
  for (const ok of [X, Y, AGENT, 'qm:abc:def']) assert.equal(reportable(ok), true, ok);
  for (const no of ['*', '-', 'unknown', ERASED, '', null, undefined, 42, 'has space', 'a'.repeat(129), 'x|y']) assert.equal(reportable(no), false, String(no));
  assert.deepEqual(chainAccounts(JSON.stringify([{ accountId: X }, { accountId: '*' }, {}])), [X]);
  assert.deepEqual(chainAccounts('not json'), []);
  assert.equal(commentKeyAccount(`PAY-1|${X}|1`), X);
  assert.equal(commentKeyAccount('PAY-1|-|-'), null);
});

test('collectAccounts lists every stored id once, with the earliest time Ouch stored it', async () => {
  const s = memSql(seed());
  const got = await collectAccounts(s.query, NOW);
  assert.deepEqual([...got.keys()].sort(), [X, Y, AGENT].sort());
  assert.equal(got.get(X), NOW - 40 * DAY); // clearance_settings.updated_by is the oldest
  assert.equal(got.get(Y), NOW - 20 * DAY);
  // No SQL text carries a value: every query is built from the fixed column list.
  for (const q of s.ran) assert.doesNotMatch(q, new RegExp(`${X}|${Y}|${AGENT}`));
});

test('a missing or future time is reported as now', async () => {
  const s = memSql({ reviewer_accounts: [{ account_id: X, at_ms: NOW + DAY }, { account_id: Y, at_ms: null }] });
  const got = await collectAccounts(s.query, NOW);
  assert.equal(got.get(X), NOW);
  assert.equal(got.get(Y), NOW);
});

// ---------- reporting ----------

const ids = (n) => new Map(Array.from({ length: n }, (_, i) => [`acc-${i}`, NOW - i * 1000]));

test('accounts go out in batches of at most 90 with RFC 3339 updatedAt; closed ones are erased, updated ones left', async () => {
  const sent = [];
  const erased = [];
  const r = await reportAndErase(ids(200), {
    report: async (batch) => { sent.push(batch); return batch.some((a) => a.accountId === 'acc-5') ? [{ accountId: 'acc-5', status: 'closed' }, { accountId: 'acc-6', status: 'updated' }, { accountId: 'not-sent', status: 'closed' }] : []; },
    erase: async (id) => { erased.push(id); },
  });
  assert.equal(BATCH, 90);
  assert.deepEqual(sent.map((b) => b.length), [90, 90, 20]);
  assert.equal(sent[0][1].updatedAt, new Date(NOW - 1000).toISOString());
  assert.deepEqual(erased, ['acc-5']);
  assert.deepEqual(r, { reported: 200, closed: 1, updated: 1, erased: 1, skipped: 0, status: 'done' });
});

const response = (status, retryAfter = null) => ({ status, headers: { get: (h) => (h === 'Retry-After' ? retryAfter : null) } });

test('a 429 waits Retry-After and retries; the log has status codes only', async () => {
  const logs = [];
  const waits = [];
  let calls = 0;
  const r = await reportAndErase(new Map([[X, NOW]]), {
    report: async () => { calls++; if (calls < 3) throw response(429, '7'); return [{ accountId: X, status: 'closed' }]; },
    erase: async () => {},
    sleep: async (ms) => { waits.push(ms); },
    log: (m) => logs.push(m),
  });
  assert.deepEqual(waits, [7000, 7000]);
  assert.equal(r.status, 'done');
  assert.equal(r.erased, 1);
  for (const l of logs) assert.doesNotMatch(l, new RegExp(X));
});

test('too many 429s, a 500 or a network error stop the run; a 400 skips only that batch', async () => {
  const stop429 = await reportAndErase(ids(100), { report: async () => { throw response(429, '999'); }, erase: async () => {}, sleep: async (ms) => assert.ok(ms <= 60000) });
  assert.equal(stop429.status, 'stopped');
  const stop500 = await reportAndErase(ids(100), { report: async () => { throw response(500); }, erase: async () => {} });
  assert.deepEqual(stop500, { reported: 0, closed: 0, updated: 0, erased: 0, skipped: 0, status: 'stopped' });
  const net = await reportAndErase(ids(10), { report: async () => { throw new Error(`socket hang up for ${X}`); }, erase: async () => {}, log: (m) => assert.doesNotMatch(m, /closed-person/) });
  assert.equal(net.status, 'stopped');
  let n = 0;
  const skip = await reportAndErase(ids(100), { report: async (b) => { if (n++ === 0) throw response(400); return [{ accountId: b[0].accountId, status: 'closed' }]; }, erase: async () => {} });
  assert.deepEqual(skip, { reported: 10, closed: 1, updated: 0, erased: 1, skipped: 90, status: 'done' });
});

test('no batch starts after the time budget', async () => {
  let t = NOW;
  let calls = 0;
  const r = await reportAndErase(ids(300), { report: async () => { calls++; t += 60000; return []; }, erase: async () => {}, now: () => t, deadlineMs: NOW + 90000 });
  assert.equal(calls, 2);
  assert.equal(r.status, 'out-of-time');
});

test('a failed erase stops the run without logging the account', async () => {
  const logs = [];
  const r = await reportAndErase(new Map([[X, NOW], [Y, NOW]]), {
    report: async () => [{ accountId: X, status: 'closed' }, { accountId: Y, status: 'closed' }],
    erase: async (id) => { if (id === X) throw Object.assign(new Error(`Duplicate ${X}`), { code: 'ER_LOCK_WAIT_TIMEOUT' }); },
    log: (m) => logs.push(m),
  });
  assert.equal(r.status, 'stopped');
  assert.equal(r.erased, 0);
  assert.deepEqual(logs, ['privacy report: erasing a closed account failed (ER_LOCK_WAIT_TIMEOUT)']);
});

// ---------- erasing ----------

test('every erase statement binds the account as a parameter, never as SQL text', () => {
  const steps = eraseStatements(X, ['PAY-2', 'not a key', 'PAY-2']);
  for (const [q, params] of steps) {
    assert.doesNotMatch(q, /closed-person|PAY-2/);
    assert.equal((q.match(/\?/g) || []).length, params.length, q);
  }
  // Lane keys are checked and de-duplicated; lanes are deleted last.
  assert.equal(steps.filter(([q]) => q.startsWith('UPDATE verdicts SET reasons')).length, 1);
  assert.equal(steps.at(-1)[0], 'DELETE FROM lanes WHERE agent_id = ?');
  // LIKE wildcards in an id are escaped.
  const like = eraseStatements('a_b%c').find(([q]) => q.includes('chain LIKE'));
  assert.equal(like[1][0], '%"accountId":"a\\_b\\%c"%');
});

test('erasing a closed account removes it from every table and keeps everyone else\'s rows', async () => {
  const s = memSql(seed());
  await eraseAccount(X, s);
  assert.doesNotMatch(allValues(s.db), /closed-person/);
  assert.doesNotMatch(allValues(s.db), /Closed Person/, 'reasons that named it are cleared');
  const { db } = s;
  assert.deepEqual(db.verdicts.map((r) => r.id), [2, 4]); // its own check and the check delegated through it go
  assert.equal(db.verdicts[0].reasons, REDACTED_REASONS); // Y's collision with its lane stays, without its name
  assert.equal(db.verdicts[1].reasons, '["Reaches PAY-11 Decision in 2 hops"]');
  assert.deepEqual(db.validator_decisions, [{ id: 2, issue_key: 'PAY-5', actor_id: AGENT, approved_by: null, simulated_by: null, created_ms: NOW - 8 * DAY }]);
  assert.equal(db.clearance_settings[0].updated_by, null);
  assert.deepEqual(db.agent_pause_events.map((r) => [r.account_id, r.by_account]), [[AGENT, null]]);
  assert.deepEqual(db.lanes.map((r) => r.agent_id), [AGENT]);
  assert.deepEqual(db.lane_events.map((r) => [r.agent_id, r.other_agent, r.other_issue]), [[Y, null, 'PAY-2']]);
  assert.deepEqual(db.agent_changes, []);
  // An approval it gave still counts (an organisation's decision), but no longer says who gave it.
  assert.deepEqual(db.approvals.map((r) => [r.id, r.agent_id, r.approved_by, r.revoked_by]), [[2, AGENT, ERASED, null], [3, '*', Y, null]]);
  assert.deepEqual(db.app_accounts.map((r) => [r.account_id, r.updated_by]), [[AGENT, null]]);
  assert.deepEqual(db.reviewer_accounts.map((r) => r.account_id), [Y]);
  assert.deepEqual(db.comment_keys.map((r) => r.dedupe_key), [`PAY-5|${AGENT}|10002`]);
  // Idempotent: a second erase changes nothing.
  const before = allValues(db);
  await eraseAccount(X, s);
  assert.equal(allValues(s.db), before);
});

// ---------- one scheduled run ----------

test('a run reports every stored account, erases the closed one, and the next run no longer reports it', async () => {
  const s = memSql(seed());
  const reports = [];
  const report = async (batch) => { reports.push(batch.map((a) => a.accountId).sort()); return batch.some((a) => a.accountId === X) ? [{ accountId: X, status: 'closed' }, { accountId: Y, status: 'updated' }] : []; };
  const logs = [];
  const r = await runPersonalDataReport({ ...s, report, now: () => NOW, log: (m) => logs.push(m) });
  assert.equal(r.status, 'done');
  assert.deepEqual(reports, [[X, Y, AGENT].sort()]);
  assert.doesNotMatch(allValues(s.db), /closed-person/);
  assert.equal(s.db.privacy_runs[0].status, 'done');
  assert.equal(s.db.privacy_runs[0].closed, 1);
  assert.deepEqual(logs, ['privacy report: done, 3 reported, 1 closed, 1 erased']);
  // A duplicate invocation the same week is skipped.
  const dup = await runPersonalDataReport({ ...s, report, now: () => NOW + 60000 });
  assert.equal(dup.status, 'skipped');
  assert.equal(reports.length, 1);
  // A week later only the accounts still stored are reported.
  await runPersonalDataReport({ ...s, report, now: () => NOW + 7 * DAY });
  assert.deepEqual(reports[1], [Y, AGENT].sort());
});

test('a run that cannot list accounts is recorded as failed and logs no detail', async () => {
  const s = memSql({});
  const logs = [];
  const query = async (q, p) => { if (q.startsWith('SELECT actor_id')) throw Object.assign(new Error(`bad value ${X}`), { code: 'ER_X' }); return s.query(q, p); };
  const r = await runPersonalDataReport({ query, exec: s.exec, report: async () => [], now: () => NOW, log: (m) => logs.push(m) });
  assert.equal(r.status, 'failed');
  assert.equal(s.db.privacy_runs[0].status, 'failed');
  for (const l of logs) assert.doesNotMatch(l, /closed-person/);
  // A failed run does not hold back the next one beyond today's claim.
  const next = await runPersonalDataReport({ ...s, report: async () => [], now: () => NOW + DAY });
  assert.equal(next.status, 'done');
  assert.ok(MIN_GAP_MS < 7 * DAY);
});
