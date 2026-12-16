// Fixes from the independent review: lane squatting through MCP/Rovo, what the automatic comment and the lanes
// block may name, migration races, the lane and budget check-then-write races, the validator's Jira client, and the
// panel's simulated AI agent move (tryAgentMove) end to end through the real validator.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeJira } from './fakeJira.js';
import { memLaneStore, memBudget, recorder, memApprovals } from './memStores.js';
import { seedDemo } from '../forge/src/seed.js';
import { checkChangeVia, summary, laneMayOpen, verdictComment, resolveActor, clearanceFor, runAssessment } from '../forge/src/assessment.js';
import { validateTransition } from '../forge/src/validator.js';
import { laneDesk, lanesOut, LANE_TTL_MS } from '../forge/src/lanes.js';
import { reserveBudget } from '../forge/src/budget.js';
import { settingsReader } from '../forge/src/settings.js';
import { MIGRATIONS, runMigrations, once, alreadyApplied } from '../forge/src/migrations.js';
import { withRetry, VALIDATOR_RETRY } from '../forge/src/retry.js';
import { tryAgentMove, transitionError, PANEL_MODULE } from '../forge/src/panelActions.js';
import { Graph } from '../engine/index.js';

const A = { accountId: '557058:aaaaaaaa-0000-0000-0000-000000000001', displayName: 'Agent A', accountType: 'app' };
const B = { accountId: '557058:bbbbbbbb-0000-0000-0000-000000000002', displayName: 'Agent B', accountType: 'app' };
const PERSON = { accountId: '712020:11111111-2222-3333-4444-555555555555', displayName: 'Dewi', accountType: 'atlassian' };
const OUCH = { accountId: '557058:0ac40000-0000-0000-0000-00000000ac40', displayName: 'Ouch', accountType: 'app' };
const T0 = Date.parse('2026-12-16T03:00:00.000Z');
const RELAXED = { reach: 1, guardHops: 2, denyTypes: [] };
const relaxed = (extra = {}) => settingsReader({ get: async (s) => (s === 'PAY' ? { ...RELAXED, ...extra } : null) });
const IN_PROGRESS = '21';
const LIVE_SITE = [{ id: '10003', name: 'Relates', inward: 'relates to', outward: 'relates to' }];

async function site() {
  const f = fakeJira({ currentUser: PERSON.accountId, linkTypes: LIVE_SITE });
  await seedDemo(f.jira, {});
  for (const i of f.issues.values()) i.fields.updated = '2026-12-16T09:00:00.000+0700';
  const changelog = new Map();
  const jira = async (path, opts = {}) => {
    const m = /^\/rest\/api\/3\/issue\/([\w-]+)\/changelog\?startAt=(\d+)&maxResults=(\d+)$/.exec(path);
    if (m) { const all = changelog.get(m[1]) || []; return { startAt: 0, total: all.length, values: all }; }
    return f.jira(path, opts);
  };
  return { ...f, jira, changelog };
}

/** Lets the first n callers of fn through only once all n have arrived (forces the worst interleaving). */
function barrier(fn, n = 2) {
  const waiting = [];
  let seen = 0;
  return async (...args) => {
    const out = await fn(...args);
    if (seen++ < n) await new Promise((res) => { waiting.push(res); if (waiting.length === n) waiting.forEach((r) => r()); });
    return out;
  };
}

const move = (f, key, user, deps) => validateTransition({ issue: { key }, transition: { to: { id: IN_PROGRESS } }, user: { accountId: user.accountId } }, f.jira, { log: () => {}, now: () => T0, settingsFor: relaxed(), ...deps });

// ---------- #3 lane squatting through MCP/Rovo ----------

test('#3 an MCP/Rovo check opens a lane only for a verified task, inside clearance, not stopped', async () => {
  const f = await site();
  const check = async (payload, settingsFor = relaxed()) => checkChangeVia(f.jira, payload, 'mcp', { callerId: PERSON.accountId, settingsFor, lanes: { open: [], nowMs: T0 } });
  // A task the caller does not hold: no lane, whatever the verdict.
  const unverified = await check({ issueKey: 'PAY-5', taskKey: 'PAY-5' });
  assert.equal(unverified.clearance.basis.verified, undefined);
  assert.equal(laneMayOpen(unverified), false);
  // The caller's own task, a pass inside clearance: a lane may open.
  f.setAssignee('PAY-5', PERSON);
  const ok = await check({ issueKey: 'PAY-5', taskKey: 'PAY-5' });
  assert.equal(ok.clearance.basis.verified, true);
  assert.equal(ok.result.breach, null);
  assert.equal(laneMayOpen(ok), true);
  // The caller's task but the checked item breaches the clearance (protected decision next to PAY-12): no lane.
  f.setAssignee('PAY-12', PERSON);
  const breach = await check({ issueKey: 'PAY-12', taskKey: 'PAY-12' }, settingsReader({ get: async () => null }));
  assert.ok(breach.result.breach);
  assert.equal(laneMayOpen(breach), false);
  // A stop for another reason (paused) or a person's check: no lane.
  assert.equal(laneMayOpen({ ...ok, result: { ...ok.result, verdict: 'stop' } }), false);
  assert.equal(laneMayOpen({ ...ok, actor: { kind: 'human' } }), false);
  // No taskKey (anchored on the caller's items): no lane, there is no task to hold.
  assert.equal(laneMayOpen(await check({ issueKey: 'PAY-5' })), false);
});

test('#3 a lane held on a person’s token (MCP/Rovo) never blocks an app agent in the validator', async () => {
  for (const [via, blocked] of [['mcp', false], ['rovo', false], ['trigger', true]]) {
    const f = await site();
    const store = memLaneStore();
    const desk = () => laneDesk(store, { now: () => T0 });
    // A person's MCP client squats PAY-2's part of the graph (Payments API and more) an hour earlier.
    await laneDesk(store, { now: () => T0 - 3600_000 }).start({ issueKey: 'PAY-2', agentId: via === 'trigger' ? A.accountId : PERSON.accountId, nodes: [{ id: 'PAY-2', type: 'code' }, { id: 'PAY-3', type: 'service' }, { id: 'PAY-5', type: 'service' }], via });
    f.setAssignee('PAY-5', B);
    const r = await move(f, 'PAY-5', B, { lanes: desk() });
    assert.equal(r.result, !blocked, via);
    if (blocked) assert.equal(r.source, 'collision');
  }
});

// ---------- #6 the automatic comment, #7 the lanes block ----------

test('#6 the automatic comment gives counts only: no keys, handoff names or delegation chain', async () => {
  const f = await site();
  f.setAssignee('PAY-12', A);
  const clearance = await clearanceFor(f.jira, 'trigger', { issueKey: 'PAY-12', agentAccountId: A.accountId });
  const out = await runAssessment(f.jira, 'PAY-12', { actor: { ...resolveActor({ via: 'trigger', actorKind: 'agent' }), accountId: A.accountId }, clearance });
  const result = { ...out.result, collision: { with: { agentAccountId: B.accountId, itemKey: 'PAY-2' }, shared: ['PAY-3', 'PAY-4'], severity: 'stop', approved: false } };
  const delegated = { ...clearance, delegation: { links: [{ itemKey: 'PAY-12', accountId: A.accountId }, { itemKey: 'PAY-2', accountId: B.accountId }], parts: [], error: null } };
  const doc = verdictComment(result, out.actor, delegated);
  const text = JSON.stringify(doc);
  assert.equal(/[A-Z]+-\d+/.test(text), false, `no work item keys in ${text}`);
  for (const name of ['Budi', 'Sarah', 'Agent A', 'Agent B', A.accountId, B.accountId]) assert.equal(text.includes(name), false, name);
  assert.ok(text.includes('Overlaps 2 items with another AI agent’s lane.'));
  assert.ok(text.includes('Delegation: this AI agent acts for 1 other AI agent; its clearance is the overlap of theirs.'));
  // With the item's own key: that key only, linked to the item, where the panel's Approve is.
  const linked = JSON.stringify(verdictComment(result, out.actor, delegated, 'PAY-12'));
  assert.deepEqual([...new Set(linked.match(/[A-Z]+-\d+/g))], ['PAY-12'], linked);
  assert.ok(linked.includes('{"type":"text","text":"PAY-12","marks":[{"type":"link","attrs":{"href":"/browse/PAY-12"}}]}'), linked);
  assert.ok(linked.includes('or approve it there.'));
  // A key that is not a work item key is never put in a link.
  assert.equal(/href/.test(JSON.stringify(verdictComment(result, out.actor, delegated, 'javascript:x'))), false);
});

test('#7 the lanes block lists only the holding lane’s nodes the caller’s graph holds', () => {
  const g = new Graph();
  g.addNode({ id: 'PAY-5', type: 'service', label: 'PAY-5 Notifications' });
  const holding = { id: 1, issueKey: 'PAY-5', agentId: A.accountId, nodes: [{ id: 'PAY-5', type: 'service' }, { id: 'OPS-9', type: 'customer' }], openedAtMs: T0, expiresAtMs: T0 + LANE_TTL_MS, shared: false };
  const out = lanesOut({ own: holding, overlapping: [] }, g);
  assert.deepEqual(out.holding.nodes, ['PAY-5']);
});

// ---------- #8 migrations ----------

/** A Forge SQL client over an in-memory schema. ALTER/CREATE INDEX of something that exists fails as MySQL/TiDB does. */
function fakeSql({ failOn = null } = {}) {
  const applied = new Set();
  const recorded = [];
  const tick = () => new Promise((r) => setImmediate(r));
  const ddl = async (q) => {
    await tick();
    if (/^SELECT name FROM __migrations/.test(q)) return { rows: recorded.map((name) => ({ name })) };
    if (/^CREATE TABLE IF NOT EXISTS/.test(q)) { applied.add(q); return { rows: [] }; }
    if (failOn && q.includes(failOn)) throw Object.assign(new Error('Forge SQL request failed'), { code: 'SQL_EXECUTION_ERROR', context: { debug: { message: 'Lost connection' } } });
    if (applied.has(q)) {
      throw Object.assign(new Error(/INDEX/.test(q) ? "Duplicate key name 'idx'" : "Duplicate column name 'x'"), { code: 'SQL_EXECUTION_ERROR', context: { errno: /INDEX/.test(q) ? 1061 : 1060 } });
    }
    applied.add(q);
    return { rows: [] };
  };
  return {
    applied, recorded,
    executeDDL: ddl,
    prepare: (q) => ({ bindParams: (name) => ({ execute: async () => { await tick(); if (/INSERT INTO __migrations/.test(q)) recorded.push(name); return { rows: [] }; } }) }),
  };
}

test('#8 two instances migrating at once both finish; a duplicate column or index counts as applied', async () => {
  const client = fakeSql();
  const logs = [];
  await Promise.all([runMigrations(client, MIGRATIONS, { log: (m) => logs.push(m) }), runMigrations(client, MIGRATIONS, { log: (m) => logs.push(m) })]);
  const names = MIGRATIONS.map(([n]) => n);
  assert.deepEqual([...new Set(client.recorded)].sort(), [...names].sort(), 'every migration recorded');
  assert.ok(logs.some((l) => /already applied/.test(l)), 'the loser saw a duplicate and went on');
  assert.deepEqual(await runMigrations(client), [], 'a later run has nothing to do');
  assert.equal(alreadyApplied({ message: 'x', cause: { message: "Duplicate column name 'via'" } }), true);
  assert.equal(alreadyApplied({ code: 'ER_DUP_KEYNAME' }), true);
  assert.equal(alreadyApplied(new Error('Lost connection')), false);
});

test('#8 any other DDL failure stops the run; one in-flight run per instance, retried after a failure', async () => {
  const broken = fakeSql({ failOn: 'inputs_hash' });
  await assert.rejects(runMigrations(broken), /migration v022_agent_verdicts_inputs failed/);
  assert.equal(broken.recorded.includes('v022_agent_verdicts_inputs'), false);
  let runs = 0;
  let fail = true;
  const migrate = once(async () => { runs++; await new Promise((r) => setImmediate(r)); if (fail) throw new Error('down'); });
  const both = await Promise.allSettled([migrate(), migrate()]);
  assert.equal(runs, 1, 'concurrent callers share one run');
  assert.deepEqual(both.map((x) => x.status), ['rejected', 'rejected']);
  fail = false;
  await migrate();
  assert.equal(runs, 2, 'a failed run is forgotten');
  await migrate();
  assert.equal(runs, 2, 'a finished run is not repeated');
});

test('#8 new tables and columns: approvals, verdict inputs, simulated moves', () => {
  const names = MIGRATIONS.map(([n]) => n);
  assert.deepEqual(names.slice(20), ['v021_approvals', 'v022_agent_verdicts_inputs', 'v023_decisions_simulated_by', 'v024_app_accounts', 'v025_decisions_mover', 'v026_agent_verdicts_breach']);
  assert.match(MIGRATIONS[20][1], /CREATE TABLE IF NOT EXISTS approvals \(/);
});

// ---------- #9 lane race, #10 budget race ----------

test('#9 two agents moving into In Progress at once: exactly one goes through, the other drops the lane it opened', async () => {
  const f = await site();
  f.setAssignee('PAY-2', A);
  f.setAssignee('PAY-5', B);
  const store = memLaneStore();
  // Both validators read the (empty) registry before either writes.
  const gated = { ...store, listOpen: barrier(store.listOpen) };
  const desk = () => laneDesk(gated, { now: () => T0, publish: recorder().publish });
  const [ra, rb] = await Promise.all([move(f, 'PAY-2', A, { lanes: desk() }), move(f, 'PAY-5', B, { lanes: desk() })]);
  const results = [ra, rb].map((r) => [r.result, r.source]);
  assert.equal(results.filter(([ok]) => ok).length, 1, `exactly one allowed: ${JSON.stringify(results)}`);
  const loser = ra.result ? rb : ra;
  assert.equal(loser.source, 'collision');
  const open = store.lanes.filter((l) => !l.releasedAtMs);
  assert.equal(open.length, 1, 'only the winner keeps a lane');
  assert.equal(open[0].issueKey, ra.result ? 'PAY-2' : 'PAY-5');
  assert.ok(store.events.some((e) => e.kind === 'released' && e.via === 'collision'));
});

test('#9 a duplicate open lane of one agent on one item is released, keeping the earliest', async () => {
  const store = memLaneStore();
  const nodes = [{ id: 'PAY-2', type: 'code' }];
  const gated = { ...store, listOpen: barrier(store.listOpen) };
  const d1 = laneDesk(gated, { now: () => T0 });
  const d2 = laneDesk(gated, { now: () => T0 });
  await Promise.all([d1.start({ issueKey: 'PAY-2', agentId: A.accountId, nodes, via: 'validator' }), d2.start({ issueKey: 'PAY-2', agentId: A.accountId, nodes, via: 'validator' })]);
  assert.equal(store.lanes.filter((l) => !l.releasedAtMs).length, 2, 'two inserts at once');
  const kept = await d1.dedupe({ issueKey: 'PAY-2', agentId: A.accountId });
  assert.equal(kept.id, 1);
  assert.deepEqual(store.lanes.filter((l) => !l.releasedAtMs).map((l) => l.id), [1]);
});

test('#10 two agents at once on the last unit of a service budget: one goes through, the other is refused and not counted', async () => {
  const f = await site();
  f.setAssignee('PAY-5', A);
  f.setAssignee('PAY-4', B);
  const budget = memBudget();
  const gated = { ...budget, usage: barrier(budget.usage) };
  const settingsFor = relaxed({ maxServiceChanges: 1 });
  const [ra, rb] = await Promise.all([move(f, 'PAY-5', A, { budget: gated, settingsFor }), move(f, 'PAY-4', B, { budget: gated, settingsFor })]);
  assert.equal([ra, rb].filter((r) => r.result).length, 1, JSON.stringify([ra.source, rb.source]));
  assert.equal((ra.result ? rb : ra).source, 'budget');
  assert.equal(budget.rows.length, 1, 'the refused change’s reserved row was removed');
  // The unit helper: an item already counted today is not counted again.
  const again = await reserveBudget(budget, { issueKey: budget.rows[0].issueKey, agentId: budget.rows[0].agentId, nodes: [], settings: { maxServiceChanges: 1, maxHighRisk: 0 }, nowMs: T0 });
  assert.deepEqual(again, { over: null, counted: false });
});

// ---------- #12 the validator's Jira client ----------

test('#12 the validator’s client retries once and waits at most 1 s', async () => {
  const res = (status, after) => ({ status, headers: { get: (h) => (h === 'Retry-After' ? after : null) } });
  let sends = 0;
  const waits = [];
  const out = await withRetry(async () => { sends++; return res(429, '30'); }, { wait: async (ms) => waits.push(ms), ...VALIDATOR_RETRY });
  assert.equal(out.status, 429);
  assert.equal(sends, 2);
  assert.deepEqual(waits, [1000]);
});

// ---------- the panel's simulated AI agent move ----------

/** Jira as Ouch's app account: transitions run the real validator with Ouch's account as the transitioner. */
function appJira(f, deps = {}) {
  const STATUSES = { 11: { id: '11', name: 'To Do', statusCategory: { key: 'new' } }, 21: { id: '21', name: 'In Progress', statusCategory: { key: 'indeterminate' } }, 31: { id: '31', name: 'Done', statusCategory: { key: 'done' } } };
  const statusId = (key) => ({ 'To Do': '11', 'In Progress': '21', Done: '31' })[f.issues.get(key).fields.status?.name] ?? '11';
  const calls = [];
  const asApp = async (path, { method = 'GET', body } = {}) => {
    calls.push(`${method} ${path.split('?')[0]}`);
    let m;
    if ((m = /^\/rest\/api\/3\/issue\/([\w-]+)\/transitions$/.exec(path))) {
      const key = m[1];
      if (!f.issues.has(key)) return { status: 404, body: { errorMessages: ['Issue does not exist'] } };
      if (method === 'GET') return { status: 200, body: { transitions: ['11', '21', '31'].filter((id) => id !== statusId(key)).map((id) => ({ id, name: STATUSES[id].name, to: STATUSES[id], isAvailable: true })) } };
      const to = STATUSES[body.transition.id];
      const r = await validateTransition({ issue: { key }, transition: { from: { id: statusId(key) }, to: { id: to.id } }, user: { accountId: OUCH.accountId } }, f.jira, { now: () => T0, log: () => {}, selfAccountId: async () => OUCH.accountId, ...deps });
      if (!r.result) return { status: 400, body: { errorMessages: [r.errorMessage], errors: {} } };
      const from = statusId(key);
      f.setStatus(key, to.name);
      f.changelog.set(key, [...(f.changelog.get(key) || []), { author: OUCH, created: '2026-12-16T10:00:00.000+0700', items: [{ field: 'status', from, to: to.id }] }]);
      return { status: 204, body: {} };
    }
    if ((m = /^\/rest\/api\/3\/issue\/([\w-]+)\/changelog/.exec(path))) {
      const all = f.changelog.get(m[1]) || [];
      return { status: 200, body: { startAt: 0, total: all.length, values: all } };
    }
    throw new Error(`unhandled ${method} ${path}`);
  };
  return { asApp, calls };
}

const panel = (key, extra = {}) => ({ moduleKey: PANEL_MODULE, extension: { issue: { key } }, accountId: PERSON.accountId, ...extra });
const asPerson = (f, me = PERSON) => async (path, opts) => (path === '/rest/api/3/myself' ? { ...me } : f.jira(path, opts));

test('tryAgentMove: PAY-12 is refused with the decision path, recorded as a simulated move with who clicked', async () => {
  const f = await site();
  f.setAssignee('PAY-12', PERSON); // a person's item: the person's own move would always pass
  const { asApp } = appJira(f);
  const rec = [];
  const r = await tryAgentMove({ payload: { action: 'move' }, context: panel('PAY-12') }, asPerson(f), { asApp, selfAccountId: async () => OUCH.accountId, recordSimulated: async (x) => rec.push(x) });
  assert.deepEqual(r, { ok: true, refused: true, message: 'Ouch stopped this: PAY-12 → PAY-11 (a decision outside the agent\'s clearance). Approve it in the Ouch panel on PAY-12. Hand it to the person the Ouch panel names on this work item.' });
  assert.equal(f.issues.get('PAY-12').fields.status.name, 'To Do', 'not moved');
  assert.deepEqual(rec, [{ issueKey: 'PAY-12', transitionTo: '21', actorId: OUCH.accountId, decision: 'blocked', message: r.message, simulatedBy: PERSON.accountId }]);
});

test('tryAgentMove: an allowed move goes through, and only an item Ouch moved can be moved back', async () => {
  const f = await site();
  const { asApp } = appJira(f, { settingsFor: relaxed() });
  const deps = { asApp, selfAccountId: async () => OUCH.accountId };
  const back0 = await tryAgentMove({ payload: { action: 'back' }, context: panel('PAY-6') }, asPerson(f), deps);
  assert.deepEqual(back0, { ok: false, error: 'Ouch can only move it back if Ouch moved it.' });
  const r = await tryAgentMove({ payload: { action: 'move' }, context: panel('PAY-6') }, asPerson(f), deps);
  assert.equal(r.ok, true);
  assert.equal(r.refused, false);
  assert.equal(r.moved, true);
  assert.equal(r.to, 'In Progress');
  assert.equal(r.message, 'An AI agent’s move to In Progress went through: Ouch did not stop it.'.replace('’', "'"));
  assert.equal(f.issues.get('PAY-6').fields.status.name, 'In Progress');
  const back = await tryAgentMove({ payload: { action: 'back' }, context: panel('PAY-6') }, asPerson(f), deps);
  assert.deepEqual(back, { ok: true, movedBack: true, to: 'To Do' });
  assert.equal(f.issues.get('PAY-6').fields.status.name, 'To Do');
  // An approval of the item lets the simulated agent through too.
  const approvals = memApprovals();
  await approvals.add({ issueKey: 'PAY-12', agentId: '*', approvedBy: PERSON.accountId, atMs: T0 });
  const app2 = appJira(f, { approvalsFor: approvals.list });
  const approved = await tryAgentMove({ payload: { action: 'move' }, context: panel('PAY-12') }, asPerson(f), { asApp: app2.asApp, selfAccountId: async () => OUCH.accountId });
  assert.equal(approved.moved, true);
});

test('tryAgentMove: panel context only, a person only, and Jira refusals read from errorMessages or errors', async () => {
  const f = await site();
  const { asApp, calls } = appJira(f);
  const deps = { asApp, selfAccountId: async () => OUCH.accountId };
  for (const context of [undefined, {}, { ...panel('PAY-12'), moduleKey: 'ouch-admin' }, panel('PAY-1"; DROP')]) {
    const r = await tryAgentMove({ payload: { action: 'move', issueKey: 'PAY-12' }, context }, asPerson(f), deps);
    assert.equal(r.ok, false);
  }
  for (const me of [{ ...OUCH }, { accountId: 'c1', accountType: 'customer' }, { ...PERSON, accountId: '712020:someone-else' }]) {
    const r = await tryAgentMove({ payload: { action: 'move' }, context: panel('PAY-12') }, asPerson(f, me), deps);
    assert.deepEqual(r, { ok: false, error: 'Only a signed-in person can try an AI agent move.' });
  }
  assert.equal(calls.length, 0, 'nothing done as the app for a refused caller');
  assert.equal((await tryAgentMove({ payload: { action: 'fly' }, context: panel('PAY-12') }, asPerson(f), deps)).ok, false);
  assert.equal(transitionError({ errorMessages: ['Ouch stopped this: x.'], errors: {} }), 'Ouch stopped this: x.');
  assert.equal(transitionError({ errorMessages: [], errors: { workflow: 'Ouch: paused.' } }), 'Ouch: paused.');
  assert.equal(transitionError({}), '');
});

test('the panel’s agent what-if and the simulated move agree, and summary output is unchanged for people', async () => {
  const f = await site();
  const human = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-12', actorKind: 'human' }, 'rovo'));
  assert.equal(human.verdict, 'warn');
  const what = await runAssessment(f.jira, 'PAY-12', { actor: resolveActor({ via: 'panel', actorKind: 'agent' }), clearance: await clearanceFor(f.jira, 'panel', { issueKey: 'PAY-12' }) });
  assert.equal(what.result.verdict, 'stop');
});
