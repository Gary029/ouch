// The "Ouch: agents" admin page (forge/src/activity.js): access checks, rows and filters, the summary line,
// pagination, CSV export, the override approver, and the per-agent kill switch in the validator and in checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeJira } from './fakeJira.js';
import { seedDemo } from '../forge/src/seed.js';
import { validateTransition, OVERRIDE_LABEL, knownAgentFrom } from '../forge/src/validator.js';
import { checkChangeVia, contextPackVia, summary, runAssessment, resolveActor, clearanceFor, PAUSE_UNREADABLE } from '../forge/src/assessment.js';
import { memApprovals } from './memStores.js';
import {
  ACTIVITY_MODULE, PAUSED_MESSAGE, listActivity, setPause, getSettings, saveSettings, removeSettings, parseQuery,
  toRows, filterRows, summarize, describeRow, pauseState, pausedFrom, paginate, csvCell, toCsv, oneLine, ROW_CAP, PAGE_SIZE,
  rovoMcpPeople, personThroughLabel, getAppAccounts, setAppAccount, appListsFrom, MAX_APP_ACCOUNTS, needsAttention, ATTENTION_MAX,
} from '../forge/src/activity.js';
import { stopMessage, approveHint, APPROVE_HINT } from '../forge/src/validator.js';
import { displayWhat } from '../forge/src/activityView.js';

const BOT = { accountId: '557058:0d1e2f3a-aaaa-bbbb-cccc-1234567890ab', displayName: 'Coding agent', accountType: 'app' };
const BOT2 = { accountId: '557058:ffffffff-0000-0000-0000-000000000000', displayName: 'Docs agent', accountType: 'app' };
const PERSON = { accountId: '712020:11111111-2222-3333-4444-555555555555', displayName: 'Dewi', accountType: 'atlassian' };
const ADMIN = '712020:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const T0 = Date.parse('2026-12-16T03:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const manifest = readFileSync(new URL('../forge/manifest.yml', import.meta.url), 'utf8');

/** Jira as the signed-in admin: the permission check, and work items with assignees (for display names). */
function adminJira({ admin = true, assignees = {}, users = null } = {}) {
  const calls = [];
  const jira = async (path) => {
    calls.push(path);
    const u = /^\/rest\/api\/3\/user\?accountId=([^&]+)$/.exec(path);
    if (u && users) {
      const id = decodeURIComponent(u[1]);
      if (!users[id]) throw new Error('Jira request failed (404)');
      return { accountId: id, ...users[id] };
    }
    if (path.startsWith('/rest/api/3/mypermissions')) {
      if (admin === 'error') throw new Error('Jira request failed (500)');
      return { permissions: { ADMINISTER: { havePermission: admin === true } } };
    }
    const m = /^\/rest\/api\/3\/issue\/([\w-]+)\?fields=assignee$/.exec(path);
    if (m) {
      if (!(m[1] in assignees)) throw new Error('Jira request failed (404)');
      return { key: m[1], fields: { assignee: assignees[m[1]] } };
    }
    throw new Error(`unhandled ${path}`);
  };
  return { jira, calls };
}

/** In-memory stand-ins for the SQL tables the page reads and writes. */
function tables({ checks = [], decisions = [], pauses = [], settings = [] } = {}) {
  const t = { checks, decisions, pauses, settings, reads: 0 };
  t.deps = (jira) => ({
    jira,
    now: () => T0,
    log: () => {},
    readActivity: async ({ sinceMs, limit }) => {
      t.reads++;
      const since = (rows, ms) => rows.filter((r) => ms(r) >= sinceMs).slice(0, limit);
      return { checks: since(t.checks, (r) => r.ts * 1000), decisions: since(t.decisions, (r) => r.ts * 1000), pauses: since(t.pauses, (r) => r.at_ms) };
    },
    readPauseEvents: async (accountId) => t.pauses.filter((p) => !accountId || p.account_id === accountId),
    recordPause: async ({ accountId, action, by, atMs }) => { t.pauses.push({ id: t.pauses.length + 1, account_id: accountId, action, by_account: by, at_ms: atMs }); },
    readSettings: async () => t.settings,
    saveSettings: async (v) => {
      t.settings = t.settings.filter((s) => s.scope !== v.scope);
      t.settings.push({ scope: v.scope, reach: v.reach, guard_hops: v.guardHops, deny_types: v.denyTypes.join(','), updated_by: v.by, updated_at_ms: v.atMs });
    },
    deleteSettings: async (scope) => { t.settings = t.settings.filter((s) => s.scope !== scope); },
  });
  return t;
}
const req = (payload = {}, context = {}) => ({ payload, context: { moduleKey: ACTIVITY_MODULE, accountId: ADMIN, ...context } });
const sec = (ms) => ms / 1000;

// ---------- manifest and access ----------

test('manifest: the activity page is a second admin page with its own resolver function, not the get-started page', () => {
  const block = /- key: ouch-activity\s*\n\s*resource: activity\s*\n\s*resolver:\s*\n\s*function: activity-resolver\s*\n\s*title: 'Ouch: agents'\s*\n/.exec(manifest);
  assert.ok(block, 'ouch-activity admin page');
  assert.doesNotMatch(manifest.slice(block.index, block.index + block[0].length + 40), /useAsGetStarted/);
  assert.match(manifest, /- key: activity-resolver\s*\n\s*handler: index\.activityResolverHandler/);
  assert.match(manifest, /- key: activity\s*\n\s*path: static\/activity\/build/);
});

test('every handler refuses any other module, and touches neither Jira nor the tables', async () => {
  for (const context of [{ moduleKey: 'ouch-admin', accountId: ADMIN }, { moduleKey: 'ouch-panel', accountId: ADMIN }, { accountId: ADMIN }, undefined]) {
    const j = adminJira();
    const t = tables();
    const deps = t.deps(j.jira);
    for (const fn of [listActivity, setPause, getSettings, saveSettings, removeSettings]) {
      const r = await fn({ payload: { accountId: BOT.accountId, paused: true, scope: '*', reach: 1, guardHops: 2, denyTypes: [] }, context }, deps);
      assert.equal(r.ok, false);
      assert.match(r.error, /Ouch: agents page/);
    }
    assert.equal(j.calls.length, 0);
    assert.equal(t.reads, 0);
    assert.equal(t.pauses.length, 0);
    assert.equal(t.settings.length, 0);
  }
});

test('a signed-in user who is not a Jira admin (or whose permission cannot be read) is refused', async () => {
  for (const admin of [false, 'error']) {
    const t = tables();
    const r = await listActivity(req(), t.deps(adminJira({ admin }).jira));
    assert.deepEqual(r, { ok: false, error: 'Only Jira admins can use this page.' });
    const p = await setPause(req({ accountId: BOT.accountId, paused: true }), t.deps(adminJira({ admin }).jira));
    assert.equal(p.ok, false);
    assert.equal(t.pauses.length, 0);
    assert.equal(t.reads, 0);
  }
  const anon = await listActivity(req({}, { accountId: undefined }), tables().deps(adminJira().jira));
  assert.match(anon.error, /Sign in/);
});

test('query: last 7 days by default, only the offered periods, and a real account id for the agent filter', () => {
  assert.deepEqual(parseQuery({}), { days: 7, blockedOnly: false, agent: null, page: 1, all: false });
  assert.equal(parseQuery({ days: 30, page: '3' }).page, 3);
  assert.equal(parseQuery({ blockedOnly: 'yes' }).blockedOnly, false, 'only a real true');
  assert.throws(() => parseQuery({ days: 9 }), /Choose one of 1, 7, 30, 90 days/);
  assert.throws(() => parseQuery({ agent: 'x" OR 1=1' }), /valid Atlassian account id/);
});

// ---------- rows, filters, summary ----------

function sampleTables() {
  return tables({
    checks: [
      { id: 1, issue_key: 'PAY-12', actor_kind: 'agent', actor_id: BOT.accountId, via: 'trigger', score: 55, verdict: 'stop', reasons: JSON.stringify(['Risk from 2 decisions', 'Outside clearance: reaches decision "PAY-11" in 1 hop(s)']), ts: sec(T0 - 3 * 60_000) },
      { id: 2, issue_key: 'PAY-13', actor_kind: 'agent', actor_id: BOT2.accountId, via: 'mcp', score: 12, verdict: 'pass', reasons: '[]', ts: sec(T0 - 2 * DAY) },
      { id: 3, issue_key: 'PAY-5', actor_kind: 'human', actor_id: PERSON.accountId, via: 'rovo', score: 43, verdict: 'warn', reasons: JSON.stringify(['Touches 1 customer']), ts: sec(T0 - 3 * DAY) },
      { id: 4, issue_key: 'PAY-1', actor_kind: 'agent', actor_id: BOT.accountId, via: 'trigger', score: 80, verdict: 'stop', reasons: '[]', ts: sec(T0 - 20 * DAY) },
    ],
    decisions: [
      { id: 1, issue_key: 'PAY-12', actor_id: BOT.accountId, decision: 'blocked', verdict: 'stop', source: 'computed', score: 55, approved_by: null, message: 'Ouch stopped this: PAY-12 → PAY-11 Decision: retries max 3 (a decision outside the agent\'s clearance). A person can review and add the label ouch-approved to let it through.', ts: sec(T0 - 2 * 60_000) },
      { id: 2, issue_key: 'PAY-12', actor_id: BOT.accountId, decision: 'overridden', verdict: null, source: 'override', score: null, approved_by: PERSON.accountId, message: null, ts: sec(T0 - 60_000) },
      { id: 3, issue_key: 'PAY-13', actor_id: BOT2.accountId, decision: 'allowed', verdict: 'pass', source: 'computed', score: 12, approved_by: null, message: null, ts: sec(T0 - 2 * DAY + 1000) },
    ],
    pauses: [{ id: 1, account_id: BOT2.accountId, action: 'pause', by_account: ADMIN, at_ms: T0 - 30_000 }],
  });
}

test('Needs attention: the latest stop per work item, cleared by a later decision or a live approval', async () => {
  const t = sampleTables();
  // PAY-12 was stopped, then approved: nothing to do. A new stop on PAY-7 needs a person.
  t.decisions.push({ id: 4, issue_key: 'PAY-7', actor_id: BOT.accountId, decision: 'blocked', verdict: 'stop', source: 'computed', score: 61, approved_by: null, message: stopMessage('PAY-7 → PAY-3 (an incident outside the agent\'s clearance)', '', 'PAY-7'), ts: sec(T0 - 5 * 60_000) });
  t.decisions.push({ id: 5, issue_key: 'PAY-9', actor_id: BOT2.accountId, decision: 'blocked', verdict: 'stop', source: 'computed', score: 40, approved_by: null, message: 'Ouch stopped this: PAY-9.', ts: sec(T0 - 9 * 60_000) });
  const j = adminJira({ assignees: { 'PAY-12': BOT, 'PAY-13': BOT2, 'PAY-5': null, 'PAY-7': BOT, 'PAY-9': BOT2 } });
  const r = await listActivity(req({ agent: BOT2.accountId }), t.deps(j.jira));
  assert.deepEqual(r.attention.map((x) => x.issueKey), ['PAY-7', 'PAY-9'], 'every agent, whatever the filter; PAY-12 was approved');
  assert.equal(r.attention[0].actor, 'Coding agent');
  assert.equal(r.attention[0].reason, 'Ouch held this move: PAY-7 → PAY-3 (an incident outside the agent\'s clearance).', 'the approve hint is left out');
  assert.equal(r.attention[0].outcome, 'blocked', 'stored values unchanged');
  // A live approval (approvals table) clears it before the agent tries again.
  const deps = { ...t.deps(j.jira), approvedKeys: async (keys) => keys.filter((k) => k === 'PAY-9') };
  assert.deepEqual((await listActivity(req(), deps)).attention.map((x) => x.issueKey), ['PAY-7']);
  // Approvals that cannot be read: the list stays (fail visible, not hidden).
  const broken = { ...t.deps(j.jira), approvedKeys: async () => { throw new Error('sql down'); } };
  assert.deepEqual((await listActivity(req(), broken)).attention.map((x) => x.issueKey), ['PAY-7', 'PAY-9']);
  // One entry per work item, at most ATTENTION_MAX.
  const many = toRows({ decisions: Array.from({ length: 30 }, (_, i) => ({ id: i + 1, issue_key: `PAY-${100 + (i % 25)}`, actor_id: BOT.accountId, decision: 'blocked', ts: sec(T0 - i * 1000) })) });
  const list = needsAttention(many);
  assert.equal(list.length, ATTENTION_MAX);
  assert.equal(new Set(list.map((x) => x.issueKey)).size, list.length);
});

test('the refusal names the work item, and the page strips the hint in every stored wording', () => {
  assert.equal(approveHint('PAY-12'), 'Ask a person to approve it in the Ouch panel on PAY-12.');
  assert.equal(approveHint('<b>'), APPROVE_HINT);
  assert.equal(APPROVE_HINT, 'Ask a person to approve it in the Ouch panel on this work item.');
  // A person-only handoff repeats the hint and is dropped: two sentences at most.
  const msg = stopMessage('PAY-12 is linked to a team decision (PAY-11) that\'s outside the agent\'s work', 'Hand it to the person the Ouch panel names on this work item.', 'PAY-12');
  assert.equal(msg, 'Ouch held this move: PAY-12 is linked to a team decision (PAY-11) that\'s outside the agent\'s work. Ask a person to approve it in the Ouch panel on PAY-12.');
  // An AI agent that could take the change is folded into the hint.
  const withAgent = stopMessage('x', 'Hand it to the person the Ouch panel names on this work item, or the AI agent working on PAY-1.', 'PAY-12');
  assert.equal(withAgent, 'Ouch held this move: x. Ask a person to approve it in the Ouch panel on PAY-12, or hand it to the AI agent working on PAY-1.');
  for (const m of [msg, withAgent, 'Ouch stopped this: x. A person can approve it in the Ouch panel on this work item.', 'Ouch stopped this: x. Approve it in the Ouch panel on this work item.',
    'Ouch stopped this: x. Approve it in the Ouch panel on PAY-12. Hand it to the person the Ouch panel names on this work item.',
    'Ouch held this move: x. Wait until PAY-2 is done, or ask a person to approve it in the Ouch panel on PAY-12.']) {
    const [row] = toRows({ decisions: [{ id: 1, issue_key: 'PAY-12', actor_id: BOT.accountId, decision: 'blocked', message: m, ts: sec(T0) }] });
    assert.doesNotMatch(row.reason, /Approve it|approve it/i, row.reason);
  }
});

test('the page lists the last 7 days newest first, with the summary line, names and the one-line reason', async () => {
  const t = sampleTables();
  const j = adminJira({ assignees: { 'PAY-12': BOT, 'PAY-13': BOT2, 'PAY-5': null } });
  const r = await listActivity(req(), t.deps(j.jira));
  assert.equal(r.ok, true);
  assert.equal(r.summary, 'Last 7 days: 2 agent checks, 1 stopped, 1 approved by a person.');
  assert.equal(r.total, 7, 'the 20-day-old check is outside the period');
  assert.deepEqual(r.rows.map((x) => x.what), [
    'Paused by a person',
    'Validator: overridden, approved by a person',
    'Validator: blocked',
    'Checked on assignment: stop',
    'Validator: allowed',
    'Checked through MCP: pass',
    'Checked through Rovo: warn',
  ]);
  const [pause, override, blocked, check] = r.rows;
  assert.equal(pause.actor, 'Docs agent');
  assert.equal(pause.by, ADMIN);
  assert.equal(override.actor, 'Coding agent');
  assert.equal(override.approvedBy, PERSON.accountId);
  assert.equal(blocked.reason, 'Ouch stopped this: PAY-12 → PAY-11 Decision: retries max 3 (a decision outside the agent\'s clearance).', 'override hint dropped');
  assert.equal(check.reason, 'Outside clearance: reaches decision "PAY-11" in 1 hop(s)', 'the breach is the one-line reason');
  assert.equal(check.score, 55);
  assert.equal(r.rows[6].actor, 'A person through Rovo', 'a person who checked through Rovo, no name found');
  assert.equal(r.rows[6].person, true);
  assert.equal(r.rows[5].actor, 'Docs agent', 'an app account checked through MCP stays an AI agent (Jira says it is an app)');
  assert.deepEqual(r.agents.map((a) => [a.name, a.paused]).sort(), [['Coding agent', false], ['Docs agent', true]]);
  assert.deepEqual(r.paused.map((p) => [p.accountId, p.by, p.name]), [[BOT2.accountId, ADMIN, 'Docs agent']]);
  assert.ok(j.calls.filter((c) => c.includes('?fields=assignee')).length <= 20, 'name lookups are capped');
});

// ---------- people acting through Rovo or MCP ----------

const GARY = { accountId: '712020:6a7e0000-0000-4000-8000-00000000ga77', displayName: 'Gary M', accountType: 'atlassian' };
const NONAME = '712020:00000000-0000-4000-8000-0000000000aa';

test('a person checked through Rovo or MCP is listed as that person "through Rovo/MCP", not as an AI agent', async () => {
  const t = tables({
    checks: [
      // Rovo and MCP checks are assessed as an AI agent, but recorded with the signed-in person's account.
      { id: 1, issue_key: 'PAY-5', actor_kind: 'agent', actor_id: GARY.accountId, via: 'mcp', score: 55, verdict: 'stop', reasons: '[]', ts: sec(T0 - 60_000) },
      { id: 2, issue_key: 'PAY-5', actor_kind: 'agent', actor_id: GARY.accountId, via: 'rovo', score: 20, verdict: 'pass', reasons: '[]', ts: sec(T0 - 120_000) },
      { id: 3, issue_key: 'PAY-6', actor_kind: 'agent', actor_id: NONAME, via: 'mcp', score: 20, verdict: 'pass', reasons: '[]', ts: sec(T0 - 180_000) },
      { id: 4, issue_key: 'PAY-12', actor_kind: 'agent', actor_id: BOT.accountId, via: 'trigger', score: 55, verdict: 'stop', reasons: '[]', ts: sec(T0 - 240_000) },
    ],
    pauses: [{ id: 1, account_id: GARY.accountId, action: 'pause', by_account: ADMIN, at_ms: T0 - 30_000 }],
  });
  // Gary is not an assignee anywhere the page looks; Jira's user lookup (as the admin) says he is a person.
  const j = adminJira({ assignees: { 'PAY-12': BOT }, users: { [GARY.accountId]: { displayName: GARY.displayName, accountType: 'atlassian' } } });
  const r = await listActivity(req(), t.deps(j.jira));
  assert.equal(r.ok, true);
  const byId = Object.fromEntries(r.agents.map((a) => [a.accountId, a]));
  assert.deepEqual(byId[GARY.accountId], { accountId: GARY.accountId, name: 'Gary M', label: 'Gary M (through Rovo and MCP)', person: true, through: ['rovo', 'mcp'], paused: true });
  assert.deepEqual(byId[NONAME], { accountId: NONAME, name: null, label: 'A person through MCP', person: true, through: ['mcp'], paused: false }, 'no name, seen only through MCP');
  assert.deepEqual(byId[BOT.accountId], { accountId: BOT.accountId, name: 'Coding agent', paused: false }, 'a genuine app-account agent is unchanged');
  assert.deepEqual(r.paused.map((p) => [p.accountId, p.label, p.person]), [[GARY.accountId, 'Gary M (through Rovo and MCP)', true]]);
  const actors = r.rows.map((x) => [x.what, x.actor]);
  assert.deepEqual(actors, [
    ['Paused by a person', 'Gary M (through Rovo and MCP)'],
    ['Checked through MCP: stop', 'Gary M (through MCP)'],
    ['Checked through Rovo: pass', 'Gary M (through Rovo)'],
    ['Checked through MCP: pass', 'A person through MCP'],
    ['Checked on assignment: stop', 'Coding agent'],
  ]);
  assert.ok(j.calls.includes(`/rest/api/3/user?accountId=${encodeURIComponent(GARY.accountId)}`));
  assert.ok(!j.calls.some((c) => c.includes(`/user?accountId=${encodeURIComponent(BOT.accountId)}`)), 'an agent with its own assignment rows is not looked up');
});

test('rovoMcpPeople: Jira\'s account type decides; without it, an account seen only through Rovo/MCP is a person', () => {
  const rows = toRows({
    checks: [
      { id: 1, issue_key: 'PAY-1', actor_kind: 'agent', actor_id: GARY.accountId, via: 'mcp', verdict: 'pass', reasons: '[]', ts: 1 },
      { id: 2, issue_key: 'PAY-2', actor_kind: 'agent', actor_id: BOT.accountId, via: 'mcp', verdict: 'pass', reasons: '[]', ts: 2 },
      { id: 3, issue_key: 'PAY-3', actor_kind: 'human', actor_id: PERSON.accountId, via: 'rovo', verdict: 'warn', reasons: '[]', ts: 3 },
    ],
    decisions: [{ id: 1, issue_key: 'PAY-2', actor_id: BOT.accountId, decision: 'blocked', ts: 4 }],
    lanes: [{ id: 1, issue_key: 'PAY-1', agent_id: GARY.accountId, kind: 'released', via: 'done', at_ms: 5 }],
  });
  const people = rovoMcpPeople(rows);
  assert.deepEqual([...people.keys()].sort(), [GARY.accountId, PERSON.accountId].sort(), 'BOT has a validator decision of its own; a released lane is no evidence');
  assert.deepEqual(rovoMcpPeople(rows, new Map([[GARY.accountId, 'app']])).has(GARY.accountId), false, 'Jira says app: an AI agent');
  assert.deepEqual(rovoMcpPeople(rows, new Map([[BOT.accountId, 'atlassian']])).get(BOT.accountId), { through: ['mcp'] }, 'Jira says person');
  assert.equal(personThroughLabel('Gary M', ['rovo']), 'Gary M (through Rovo)');
  assert.equal(personThroughLabel(null, ['mcp']), 'A person through MCP');
  assert.equal(personThroughLabel('Gary M', []), 'Gary M (through Rovo or MCP)');
});

test('pausing a person through MCP stops Ouch\'s Rovo/MCP checks for that login, never the person\'s own moves', async () => {
  const t = tables({ checks: [{ id: 1, issue_key: 'PAY-12', actor_kind: 'agent', actor_id: GARY.accountId, via: 'mcp', score: 20, verdict: 'pass', reasons: '[]', ts: sec(T0 - 60_000) }] });
  const deps = t.deps(adminJira({ users: { [GARY.accountId]: { displayName: 'Gary M', accountType: 'atlassian' } } }).jira);
  assert.equal((await setPause(req({ accountId: GARY.accountId, paused: true }), deps)).changed, true);
  const pausedFor = async (id) => pausedFrom(t.pauses.filter((p) => p.account_id === id).sort((a, b) => b.at_ms - a.at_ms)[0] ?? null);
  // The check through MCP (an AI client on Gary's login) answers stop.
  const f = await siteWithChangelog();
  f.setAssignee('PAY-12', { accountId: f.currentUser, displayName: 'Me', accountType: 'atlassian' });
  const s = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-12', taskKey: 'PAY-12' }, 'mcp', { pausedFor, callerId: GARY.accountId }));
  assert.equal(s.verdict, 'stop');
  assert.equal(s.paused, PAUSED_MESSAGE);
  // Gary moves his own work item in Jira: allowed, whether or not his account type can be looked up.
  const f2 = await siteWithChangelog();
  f2.setAssignee('PAY-12', GARY);
  const knownAgent = async (id) => knownAgentFrom(id === GARY.accountId ? { pauseEvent: 1, rovoMcpCaller: 1 } : {});
  const move = await validateTransition({ issue: { key: 'PAY-12' }, transition: { to: { id: '31' } }, user: { accountId: GARY.accountId } }, f2.jira, { now: () => T0, pausedFor, knownAgent });
  assert.equal(move.result, true);
  assert.equal(move.source, 'person');
  // The page now shows him paused, as a person.
  const page = await listActivity(req(), deps);
  assert.deepEqual(page.agents.map((a) => [a.label, a.paused]), [['Gary M (through MCP)', true]]);
});

test('filters: blocked and overridden only, per agent, and a longer period', async () => {
  const t = sampleTables();
  const deps = t.deps(adminJira({ assignees: { 'PAY-12': BOT } }).jira);
  const blocked = await listActivity(req({ blockedOnly: true }), deps);
  assert.deepEqual(blocked.rows.map((x) => x.outcome), ['overridden', 'blocked']);
  assert.equal(blocked.summary, 'Last 7 days: 2 agent checks, 1 stopped, 1 approved by a person.', 'the summary is for the period, not the toggle');
  const one = await listActivity(req({ agent: BOT2.accountId }), deps);
  assert.ok(one.rows.every((x) => x.actorId === BOT2.accountId));
  assert.equal(one.summary, 'Last 7 days: 1 agent check, 0 stopped, 0 approved by a person.');
  const month = await listActivity(req({ days: 30 }), deps);
  assert.equal(month.total, 8);
  assert.match(month.summary, /^Last 30 days: 3 agent checks/);
  const day = await listActivity(req({ days: 1 }), deps);
  assert.match(day.summary, /^Last 24 hours:/);
  const bad = await listActivity(req({ days: 9 }), deps);
  assert.deepEqual(bad, { ok: false, error: 'Choose one of 1, 7, 30, 90 days' });
});

test('an empty period returns no rows and a zero summary', async () => {
  const r = await listActivity(req(), tables().deps(adminJira().jira));
  assert.equal(r.ok, true);
  assert.deepEqual(r.rows, []);
  assert.equal(r.total, 0);
  assert.equal(r.pages, 1);
  assert.equal(r.summary, 'Last 7 days: 0 agent checks, 0 stopped, 0 approved by a person.');
});

test('pagination: 50 rows a page, clamped, and the export asks for all rows', async () => {
  const checks = Array.from({ length: 120 }, (_, i) => ({ id: i + 1, issue_key: `PAY-${i + 1}`, actor_kind: 'agent', actor_id: BOT.accountId, via: 'mcp', score: i, verdict: 'pass', reasons: '[]', ts: sec(T0 - i * 1000) }));
  const t = tables({ checks });
  const deps = t.deps(adminJira().jira);
  const p1 = await listActivity(req(), deps);
  assert.equal(PAGE_SIZE, 50);
  assert.deepEqual([p1.rows.length, p1.page, p1.pages, p1.total], [50, 1, 3, 120]);
  assert.equal(p1.rows[0].issueKey, 'PAY-1');
  const p3 = await listActivity(req({ page: 3 }), deps);
  assert.deepEqual([p3.rows.length, p3.rows[0].issueKey], [20, 'PAY-101']);
  assert.equal((await listActivity(req({ page: 99 }), deps)).page, 3);
  assert.equal((await listActivity(req({ page: -4 }), deps)).page, 1);
  const all = await listActivity(req({ all: true }), deps);
  assert.equal(all.rows.length, 120);
  assert.deepEqual(paginate([], 5), { rows: [], page: 1, pages: 1, total: 0 });
  // A period that holds more than the read cap says so.
  const many = tables({ checks: Array.from({ length: ROW_CAP }, (_, i) => ({ ...checks[0], id: i + 1 })) });
  assert.equal((await listActivity(req(), many.deps(adminJira().jira))).truncated, true);
  assert.equal(p1.truncated, false);
});

// ---------- CSV ----------

test('CSV: commas, quotes and line breaks are quoted, and formulas are neutralised', () => {
  assert.equal(csvCell('plain'), 'plain');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('two\nlines'), '"two\nlines"');
  assert.equal(csvCell('cr\rlf'), '"cr\rlf"');
  for (const f of ['=HYPERLINK("http://x")', '+1+1', '-2+3', '@SUM(A1)', '\t=1', '\r=1']) {
    const c = csvCell(f);
    assert.ok(c === `'${f}` || c === `"'${f.replace(/"/g, '""')}"`, `${JSON.stringify(f)} -> ${c}`);
  }
  assert.equal(csvCell('=1,2'), `"'=1,2"`);
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(55), '55');
  assert.equal(csvCell('PAY-12'), 'PAY-12', 'a dash inside is fine');

  const csv = toCsv([describeRow({ kind: 'validator', atMs: T0, issueKey: 'PAY-12', actorKind: 'agent', actorId: BOT.accountId, outcome: 'overridden', approvedBy: PERSON.accountId, score: null, reason: '=cmd|"/c calc"!A1, then\nmore' }, new Map([[BOT.accountId, 'Agent, "the" bot'], [PERSON.accountId, 'Dewi']]))]);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'Time (UTC),Work item,Actor,Actor account,What happened,Approved by account,Score,Reason');
  assert.equal(lines[1], `2026-12-16T03:00:00.000Z,PAY-12,"Agent, ""the"" bot",${BOT.accountId},"Validator: overridden, approved by Dewi",${PERSON.accountId},,"'=cmd|""/c calc""!A1, then\nmore"`);
  assert.ok(csv.endsWith('\r\n'));
});

// ---------- override approver ----------

/** The seeded demo plus the changelog the validator reads, as in test/validator.test.js. */
async function siteWithChangelog() {
  const f = fakeJira({});
  await seedDemo(f.jira, {});
  for (const i of f.issues.values()) i.fields.updated = '2026-12-16T09:00:00.000+0700';
  const changelog = new Map();
  const jira = async (path, opts = {}) => {
    const m = /^\/rest\/api\/3\/issue\/([\w-]+)\/changelog\?startAt=(\d+)&maxResults=(\d+)$/.exec(path);
    if (m) {
      const all = changelog.get(m[1]) || [];
      return { startAt: 0, total: all.length, values: all.slice(Number(m[2]), Number(m[2]) + Number(m[3])) };
    }
    return f.jira(path, opts);
  };
  const addLabel = (key, label, author) => {
    const fields = f.issues.get(key).fields;
    const from = fields.labels.join(' ');
    fields.labels = [...fields.labels, label];
    changelog.set(key, [...(changelog.get(key) || []), { author, items: [{ field: 'labels', fromString: from, toString: fields.labels.join(' ') }] }]);
  };
  return { ...f, jira, addLabel };
}

test('override: the person who approved in the panel is recorded at decision time and shown on the page', async () => {
  const f = await siteWithChangelog();
  f.setAssignee('PAY-12', BOT);
  f.addLabel('PAY-12', OVERRIDE_LABEL, PERSON);
  const approvals = memApprovals();
  await approvals.add({ issueKey: 'PAY-12', agentId: BOT.accountId, approvedBy: PERSON.accountId, atMs: T0 - 1000 });
  const decisions = [];
  const r = await validateTransition({ issue: { key: 'PAY-12' }, transition: { to: { id: '31' } } }, f.jira, { now: () => T0, approvalsFor: approvals.list, recordDecision: async (d) => decisions.push(d) });
  assert.equal(r.result, true);
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].decision, 'overridden');
  assert.equal(decisions[0].approvedBy, PERSON.accountId);

  // What index.js would store, read back by the page.
  const t = tables({ decisions: [{ id: 1, issue_key: 'PAY-12', actor_id: decisions[0].accountId, decision: 'overridden', verdict: null, source: 'override', score: null, approved_by: decisions[0].approvedBy, message: null, ts: sec(T0 - 1000) }] });
  const page = await listActivity(req(), t.deps(adminJira({ assignees: { 'PAY-12': BOT } }).jira));
  assert.equal(page.rows[0].approvedBy, PERSON.accountId);
  assert.equal(page.rows[0].what, 'Validator: overridden, approved by a person');
  assert.equal(describeRow(toRows(t)[0], new Map([[PERSON.accountId, 'Dewi']])).what, 'Validator: overridden, approved by Dewi');
  assert.equal(page.rows[0].reason, 'A person approved it in the Ouch panel');
  // The panel's simulated agent move: shown with who tried it.
  const sim = toRows({ decisions: [{ id: 2, issue_key: 'PAY-12', actor_id: '557058:ouch', decision: 'blocked', verdict: null, source: 'simulated', score: null, approved_by: null, simulated_by: PERSON.accountId, message: 'Ouch stopped this: PAY-12 → PAY-11 (a decision outside the agent\'s clearance). A person can approve it in the Ouch panel on this work item.', ts: sec(T0) }] });
  const simRow = describeRow(sim[0], new Map([[PERSON.accountId, 'Dewi']]));
  assert.equal(simRow.what, 'Validator: blocked (simulated AI agent move, tried by Dewi)');
  assert.equal(simRow.reason, 'Ouch stopped this: PAY-12 → PAY-11 (a decision outside the agent\'s clearance).', 'the approve hint is left out');

  // Blocked and allowed decisions carry no approver.
  const f2 = await siteWithChangelog();
  f2.setAssignee('PAY-12', BOT);
  const d2 = [];
  await validateTransition({ issue: { key: 'PAY-12' }, transition: { to: { id: '31' } } }, f2.jira, { now: () => T0, recordDecision: async (d) => d2.push(d) });
  assert.equal(d2[0].decision, 'blocked');
  assert.equal(d2[0].approvedBy, undefined);
  assert.equal(d2[0].score, 55);
});

// ---------- kill switch ----------

test('kill switch: pause and resume are recorded with who and when; repeating a request records nothing', async () => {
  const t = tables();
  const deps = t.deps(adminJira().jira);
  const p = await setPause(req({ accountId: BOT.accountId, paused: true }), deps);
  assert.deepEqual(p, { ok: true, accountId: BOT.accountId, paused: true, changed: true, by: ADMIN, atMs: T0 });
  assert.deepEqual(t.pauses, [{ id: 1, account_id: BOT.accountId, action: 'pause', by_account: ADMIN, at_ms: T0 }]);
  assert.equal((await setPause(req({ accountId: BOT.accountId, paused: true }), deps)).changed, false);
  assert.equal(t.pauses.length, 1);
  await setPause(req({ accountId: BOT.accountId, paused: false }), deps);
  assert.equal(t.pauses.length, 2);
  assert.equal(pauseState(t.pauses).get(BOT.accountId).paused, false);
  for (const bad of [{ accountId: 'x" OR 1', paused: true }, { accountId: '', paused: true }, { accountId: BOT.accountId, paused: 'yes' }, { accountId: BOT.accountId }]) {
    const r = await setPause(req(bad), deps);
    assert.equal(r.ok, false, JSON.stringify(bad));
  }
  assert.equal(t.pauses.length, 2);
  // The page lists pause events in the period.
  const page = await listActivity(req(), deps);
  assert.deepEqual(page.rows.map((x) => x.what), ['Resumed by a person', 'Paused by a person'], 'same time: the later event first');
  assert.deepEqual(page.paused, []);
});

test('pause state: the latest event wins, in any order', () => {
  const ev = [
    { id: 2, account_id: 'a', action: 'resume', by_account: ADMIN, at_ms: 20 },
    { id: 1, account_id: 'a', action: 'pause', by_account: ADMIN, at_ms: 10 },
    { id: 3, account_id: 'b', action: 'pause', by_account: ADMIN, at_ms: 30 },
  ];
  const s = pauseState(ev);
  assert.equal(s.get('a').paused, false);
  assert.equal(s.get('b').paused, true);
  assert.deepEqual(pausedFrom({ action: 'pause', by_account: ADMIN, at_ms: '30' }), { paused: true, by: ADMIN, atMs: 30 });
  assert.equal(pausedFrom({ action: 'resume' }), null);
  assert.equal(pausedFrom(null), null);
});

const pausedSet = (...ids) => async (id) => (ids.includes(id) ? { paused: true, by: ADMIN, atMs: T0 } : null);

test('kill switch: the validator blocks every guarded transition of a paused agent, before the override and the graph', async () => {
  const f = await siteWithChangelog();
  f.setAssignee('PAY-12', BOT);
  const approvals = memApprovals();
  await approvals.add({ issueKey: 'PAY-12', agentId: BOT.accountId, approvedBy: PERSON.accountId, atMs: T0 - 1000 }); // an approval does not lift a pause
  f.calls.length = 0;
  const decisions = [];
  const r = await validateTransition({ issue: { key: 'PAY-12' }, transition: { to: { id: '31' } } }, f.jira, { now: () => T0, approvalsFor: approvals.list, pausedFor: pausedSet(BOT.accountId), recordDecision: async (d) => decisions.push(d) });
  assert.equal(r.result, false);
  assert.equal(r.source, 'paused');
  assert.match(r.errorMessage, /^Ouch: this agent is paused by an admin\./);
  assert.ok(!f.calls.includes('POST /rest/api/3/search/jql'), 'no graph walk');
  assert.deepEqual(decisions.map((d) => [d.decision, d.source, d.accountId]), [['blocked', 'paused', BOT.accountId]]);

  // A pass-level item of the same agent is blocked too; another agent and people are not affected.
  f.setAssignee('PAY-13', BOT);
  assert.equal((await validateTransition({ issue: { key: 'PAY-13' } }, f.jira, { now: () => T0, pausedFor: pausedSet(BOT.accountId) })).result, false);
  f.setAssignee('PAY-13', PERSON);
  assert.equal((await validateTransition({ issue: { key: 'PAY-13' } }, f.jira, { now: () => T0, pausedFor: pausedSet(PERSON.accountId) })).result, true, 'Ouch never blocks people');
  // An unreadable pause state holds the agent's move (it is not checked as usual).
  const f2 = await siteWithChangelog();
  f2.setAssignee('PAY-12', BOT);
  const broken = await validateTransition({ issue: { key: 'PAY-12' } }, f2.jira, { now: () => T0, pausedFor: async () => { throw new Error('sql down'); } });
  assert.equal(broken.result, false);
  assert.equal(broken.source, 'pause-unreadable');
});

test('kill switch: MCP and Rovo checks return stop for a paused caller; others are unchanged', async () => {
  const f = await siteWithChangelog();
  // The tasks are assigned to the calling user (an MCP client or Rovo acts as that user).
  for (const k of ['PAY-12', 'PAY-7']) f.setAssignee(k, { accountId: f.currentUser, displayName: 'Me', accountType: 'atlassian' });
  const opts = { pausedFor: pausedSet(BOT.accountId), callerId: BOT.accountId };
  const free = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-12', taskKey: 'PAY-12' }, 'mcp', { ...opts, callerId: BOT2.accountId }));
  assert.equal(free.paused, undefined);
  for (const via of ['mcp', 'rovo']) {
    const s = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-12', taskKey: 'PAY-12', actorKind: 'agent' }, via, opts));
    assert.equal(s.verdict, 'stop', via);
    assert.equal(s.paused, PAUSED_MESSAGE);
    assert.equal(s.reasons[0], `${PAUSED_MESSAGE}.`);
    assert.equal(s.score, 55, 'the score of the graph stays');
  }
  // A paused caller whose change would pass is still stopped.
  const low = await checkChangeVia(f.jira, { issueKey: 'PAY-7', taskKey: 'PAY-7' }, 'mcp', { ...opts, callerId: BOT2.accountId });
  const lowPaused = await checkChangeVia(f.jira, { issueKey: 'PAY-7', taskKey: 'PAY-7' }, 'mcp', opts);
  assert.equal(low.result.verdict, 'pass');
  assert.equal(lowPaused.result.verdict, 'stop');
  assert.equal(lowPaused.rawResult.verdict, low.result.verdict, 'the verdict before the pause is kept for the cache');
  // A person checking through Rovo is never paused.
  const human = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-12', actorKind: 'human' }, 'rovo', opts));
  assert.equal(human.verdict, 'warn');
  assert.equal(human.paused, undefined);
  const pack = await contextPackVia(f.jira, { issueKey: 'PAY-12', taskKey: 'PAY-12' }, 'mcp', opts);
  assert.equal(pack.paused, PAUSED_MESSAGE);
  assert.match(pack.rule, /paused by an admin\. Make no changes/);
  // A pause state that cannot be read is treated as paused, with its own reason (index.js pausedOrStop).
  const unreadable = { pausedFor: async () => ({ paused: true, unreadable: true }), callerId: BOT2.accountId };
  const u = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-7', taskKey: 'PAY-7' }, 'mcp', unreadable));
  assert.equal(u.verdict, 'stop');
  assert.equal(u.paused, PAUSE_UNREADABLE);
  assert.equal(u.reasons[0], `${PAUSE_UNREADABLE}.`);
});

test('kill switch: the panel agent view and the trigger stop for the paused agent assigned the item', async () => {
  const f = await siteWithChangelog();
  f.setAssignee('PAY-7', BOT);
  const clearance = await clearanceFor(f.jira, 'panel', { issueKey: 'PAY-7' });
  const panel = await runAssessment(f.jira, 'PAY-7', { actor: resolveActor({ via: 'panel', actorKind: 'agent' }), clearance, pausedFor: pausedSet(BOT.accountId) });
  assert.equal(panel.result.verdict, 'stop');
  assert.equal(panel.result.paused, true);
  const trig = await clearanceFor(f.jira, 'trigger', { issueKey: 'PAY-7', agentAccountId: BOT.accountId });
  const walker = await runAssessment(f.jira, 'PAY-7', { actor: { ...resolveActor({ via: 'trigger', actorKind: 'agent' }), accountId: BOT.accountId }, clearance: trig, pausedFor: pausedSet(BOT.accountId) });
  assert.equal(walker.result.verdict, 'stop');
  const other = await runAssessment(f.jira, 'PAY-7', { actor: resolveActor({ via: 'panel', actorKind: 'agent' }), clearance, pausedFor: pausedSet(BOT2.accountId) });
  assert.equal(other.result.verdict, 'pass', 'another agent paused: the item passes as before');
  assert.equal(panel.rawResult.verdict, 'pass');
});

// ---------- settings on the page ----------

test('settings: the page saves valid settings with who and when, and refuses bad input', async () => {
  const t = tables();
  const deps = t.deps(adminJira().jira);
  const g = await getSettings(req(), deps);
  assert.equal(g.ok, true);
  assert.deepEqual(g.builtIn.denyTypes, ['decision', 'customer', 'incident', 'goal']);
  assert.equal(g.default, null);
  for (const [payload, msg] of [
    [{ scope: 'PAY', reach: 9, guardHops: 2, denyTypes: [] }, /Reach must be a whole number from 0 to 3/],
    [{ scope: 'PAY', reach: 1, guardHops: 2, denyTypes: ['service'] }, /Unknown item type: service/],
    [{ scope: 'PAY-12', reach: 1, guardHops: 2, denyTypes: [] }, /Not a valid Jira project key/],
    [{ scope: "x'); DROP TABLE", reach: 1, guardHops: 2, denyTypes: [] }, /Not a valid Jira project key/],
    [{ scope: '', reach: 1, guardHops: 2, denyTypes: [] }, /Not a valid Jira project key/],
  ]) {
    const r = await saveSettings(req(payload), deps);
    assert.equal(r.ok, false);
    assert.match(r.error, msg);
  }
  assert.equal(t.settings.length, 0);
  const s = await saveSettings(req({ scope: 'pay', reach: 1, guardHops: 2, denyTypes: ['customer', 'decision'] }), deps);
  assert.equal(s.text, 'project PAY settings: reach 1, guard 2 hops, protects decision, customer');
  await saveSettings(req({ scope: '*', reach: 2, guardHops: 3, denyTypes: ['goal'] }), deps);
  const after = await getSettings(req(), deps);
  assert.deepEqual(after.projects, [{ scope: 'PAY', reach: 1, guardHops: 2, denyTypes: ['decision', 'customer'], hubCap: false, maxServiceChanges: 5, maxHighRisk: 20, enforce: true, updatedBy: ADMIN, updatedAtMs: T0 }]);
  assert.equal(after.default.reach, 2);
  assert.deepEqual(await removeSettings(req({ scope: 'PAY' }), deps), { ok: true, scope: 'PAY' });
  assert.equal((await getSettings(req(), deps)).projects.length, 0);
  assert.equal((await removeSettings(req({ scope: 'bad key!' }), deps)).ok, false);
});

test('settings: observe only is stored per scope, kept when a page leaves it out, and NULL (older rows) enforces', async () => {
  let rows = [{ scope: 'OLD', reach: 1, guard_hops: 2, deny_types: 'customer', updated_by: ADMIN, updated_at_ms: T0 }];
  const saved = [];
  const deps = {
    jira: adminJira().jira, now: () => T0, log: () => {},
    readSettings: async () => rows,
    saveSettings: async (v) => {
      saved.push(v);
      rows = [...rows.filter((r) => r.scope !== v.scope), { scope: v.scope, reach: v.reach, guard_hops: v.guardHops, deny_types: v.denyTypes.join(','), hub_cap: v.hubCap ? 1 : 0, max_service_changes: v.maxServiceChanges, max_high_risk: v.maxHighRisk, enforce: v.enforce ? 1 : 0, updated_by: v.by, updated_at_ms: v.atMs }];
    },
  };
  assert.equal((await getSettings(req(), deps)).projects[0].enforce, true, 'a row saved before the column enforces');
  const s = await saveSettings(req({ scope: '*', reach: 1, guardHops: 2, denyTypes: ['customer'], enforce: false }), deps);
  assert.equal(s.ok, true);
  assert.equal(s.enforce, false);
  assert.match(s.text, /observe only/);
  assert.equal(saved.at(-1).enforce, false);
  assert.equal((await getSettings(req(), deps)).default.enforce, false);
  // A page that does not send enforce (the project form) keeps the saved value.
  await saveSettings(req({ scope: '*', reach: 0, guardHops: 3, denyTypes: ['goal'] }), deps);
  assert.equal(saved.at(-1).enforce, false);
  assert.equal((await getSettings(req(), deps)).default.enforce, false);
  await saveSettings(req({ scope: '*', reach: 0, guardHops: 3, denyTypes: ['goal'], enforce: true }), deps);
  assert.equal((await getSettings(req(), deps)).default.enforce, true);
  assert.equal((await saveSettings(req({ scope: '*', reach: 1, guardHops: 2, denyTypes: [], enforce: 'no' }), deps)).ok, false);
  // enforce 0 stored as a string by the driver still reads as observe only
  rows = [{ scope: 'PAY', reach: 1, guard_hops: 2, deny_types: '', enforce: '0', updated_at_ms: T0 }];
  assert.equal((await getSettings(req(), deps)).projects[0].enforce, false);
});

test('observe only is stored: v030 adds clearance_settings.enforce, and index.js reads, maps and upserts it', async () => {
  const { MIGRATIONS } = await import('../forge/src/migrations.js');
  assert.deepEqual(MIGRATIONS.find(([name]) => name === 'v030_settings_enforce'), ['v030_settings_enforce', 'ALTER TABLE clearance_settings ADD COLUMN enforce TINYINT']);
  const index = readFileSync(new URL('../forge/src/index.js', import.meta.url), 'utf8');
  assert.match(index, /SELECT reach, guard_hops, deny_types, hub_cap, max_service_changes, max_high_risk, enforce FROM clearance_settings WHERE scope = \?/);
  assert.match(index, /r\.enforce == null \? \{\} : \{ enforce: Number\(r\.enforce\) !== 0 \}/);
  assert.match(index, /SELECT scope, [^']*\benforce\b[^']* FROM clearance_settings'/);
  assert.match(index, /max_high_risk, enforce, updated_by, updated_at_ms\)\s*VALUES \((\?, ){9}\?\)/);
  assert.match(index, /enforce = VALUES\(enforce\)/);
  assert.match(index, /maxHighRisk, enforce \? 1 : 0, by, atMs\)/);
  // The guard marker and the demo loader's guard install are wired.
  assert.match(index, /tryAgentMove\(req, asUser, \{[^}]*\bguardSeen\b[^}]*\}\)/);
  assert.match(index, /loadDemo\(req, asUser, \{ appContext: getAppContext, rawJira: rawAsUser \}\)/);
  assert.match(index, /source = \? AND actor_id IS NULL/);
});

test('would-block: an observe-only hold reads like a stop with its reason, is counted, and never needs attention', () => {
  const msg = stopMessage('PAY-12 → PAY-11 Decision: retries max 3', '', 'PAY-12');
  const rows = toRows({ decisions: [
    { id: 1, issue_key: 'PAY-12', actor_id: BOT.accountId, decision: 'would-block', source: 'stale', message: msg, ts: 100 },
    { id: 2, issue_key: 'PAY-12', actor_id: null, decision: 'would-block', source: 'guard-check', message: msg, ts: 101 },
    { id: 3, issue_key: 'PAY-13', actor_id: BOT.accountId, decision: 'blocked', source: 'stale', message: msg, ts: 99 },
  ] });
  assert.deepEqual(rows.map((r) => r.id), ['v1', 'v3'], 'the guard marker (no actor) is not a log row');
  assert.equal(rows[0].outcome, 'would-block');
  assert.equal(rows[0].reason, toRows({ decisions: [{ id: 3, actor_id: 'x', decision: 'blocked', message: msg, ts: 1 }] })[0].reason);
  assert.ok(rows[0].reason && !/Approve it in the Ouch panel/.test(rows[0].reason));
  assert.equal(summarize(rows, 7), 'Last 7 days: 0 agent checks, 1 stopped, 0 approved by a person, 1 would have been stopped (observe only).');
  assert.deepEqual(needsAttention(rows).map((r) => r.issueKey), ['PAY-13']);
  assert.equal(displayWhat(describeRow(rows[0])), 'Would stop');
});

test('oneLine picks the pause, then the clearance breach, then the first reason', () => {
  assert.equal(oneLine(JSON.stringify(['a', 'Outside clearance: x', `${PAUSED_MESSAGE}.`])), `${PAUSED_MESSAGE}.`);
  assert.equal(oneLine(['a', 'Outside clearance: x']), 'Outside clearance: x');
  assert.equal(oneLine('not json'), 'not json');
  assert.equal(oneLine(null), '');
  assert.equal(oneLine([`${'x'.repeat(300)}`]).length, 200);
  assert.deepEqual(filterRows(toRows({ checks: [{ id: 1, actor_kind: 'agent', actor_id: 'a', verdict: 'stop', ts: 1 }] }), { blockedOnly: true }), []);
  assert.equal(summarize([], 90), 'Last 90 days: 0 agent checks, 0 stopped, 0 approved by a person.');
});

// ---------- which apps are AI agents ----------

test('app accounts: admins list apps that are (or are not) AI agents; ids are validated; one list per account', async () => {
  let rows = [];
  const deps = {
    jira: adminJira().jira, now: () => T0, log: () => {},
    readAppAccounts: async () => rows,
    saveAppAccount: async ({ accountId, kind, by, atMs }) => { rows = [...rows.filter((r) => r.account_id !== accountId), { account_id: accountId, kind, updated_by: by, updated_at_ms: atMs }]; },
    deleteAppAccount: async (id) => { rows = rows.filter((r) => r.account_id !== id); },
  };
  const AUTOMATION = '557058:f58131cb-b67d-43c7-b30d-6b58d40bd077';
  assert.deepEqual(await setAppAccount(req({ accountId: AUTOMATION, kind: 'not-agent' }), deps), { ok: true, accountId: AUTOMATION, kind: 'not-agent', by: ADMIN, atMs: T0 });
  await setAppAccount(req({ accountId: BOT.accountId, kind: 'agent' }), deps);
  const got = await getAppAccounts(req(), deps);
  assert.deepEqual([got.agents.map((a) => a.accountId), got.notAgents.map((a) => a.accountId), got.max], [[BOT.accountId], [AUTOMATION], MAX_APP_ACCOUNTS]);
  assert.deepEqual(appListsFrom(rows), { agents: [BOT.accountId], notAgents: [AUTOMATION] });
  // Moving an account to the other list, and taking it off.
  await setAppAccount(req({ accountId: AUTOMATION, kind: 'agent' }), deps);
  assert.deepEqual(appListsFrom(rows).notAgents, []);
  await setAppAccount(req({ accountId: AUTOMATION, kind: null }), deps);
  assert.deepEqual(appListsFrom(rows).agents, [BOT.accountId]);
  for (const bad of [{ accountId: 'x" OR 1', kind: 'agent' }, { accountId: '', kind: 'agent' }, { accountId: BOT.accountId, kind: 'robot' }]) {
    assert.equal((await setAppAccount(req(bad), deps)).ok, false, JSON.stringify(bad));
  }
  assert.equal((await setAppAccount(req({ accountId: BOT.accountId, kind: 'agent' }), { ...deps, jira: adminJira({ admin: false }).jira })).error, 'Only Jira admins can use this page.');
  assert.equal((await getAppAccounts(req({}, { moduleKey: 'ouch-panel' }), deps)).ok, false);
  assert.deepEqual(appListsFrom([{ account_id: 'bad id!', kind: 'agent' }]), { agents: [], notAgents: [] }, 'a stored id that is not valid is ignored');
});
