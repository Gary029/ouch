// Independent negative tests (tester's re-attack of the security review fixes). Runs the code the Forge handlers run
// on test/fakeJira.js with the SQL stores from test/memStores.js. Every finding the tester marked as a TODO is fixed and
// its test now runs as a normal test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeJira } from './fakeJira.js';
import { memLaneStore, memBudget, recorder, memApprovals } from './memStores.js';
import { seedDemo } from '../forge/src/seed.js';
import { checkChangeVia, laneMayOpen, clearanceFor } from '../forge/src/assessment.js';
import { validateTransition, honouredApproval, OVERRIDE_LABEL } from '../forge/src/validator.js';
import { laneDesk, sharedNodes } from '../forge/src/lanes.js';
import { settingsReader } from '../forge/src/settings.js';
import { approval, askReview, tryAgentMove, PANEL_MODULE } from '../forge/src/panelActions.js';
import { listActivity, setPause, getSettings, saveSettings, removeSettings, getAppAccounts, setAppAccount, ACTIVITY_MODULE, MAX_APP_ACCOUNTS } from '../forge/src/activity.js';

const BOT = { accountId: '557058:0d1e2f3a-aaaa-bbbb-cccc-1234567890ab', displayName: 'Coding agent', accountType: 'app' };
const A = { accountId: '557058:aaaaaaaa-0000-0000-0000-000000000001', displayName: 'Agent A', accountType: 'app' };
const B = { accountId: '557058:bbbbbbbb-0000-0000-0000-000000000002', displayName: 'Agent B', accountType: 'app' };
const C = { accountId: '557058:cccccccc-0000-0000-0000-000000000003', displayName: 'Agent C', accountType: 'app' };
const AUTOMATION = { accountId: '557058:ffffffff-0000-0000-0000-000000000000', displayName: 'Automation for Jira', accountType: 'app' };
const PERSON = { accountId: '712020:11111111-2222-3333-4444-555555555555', displayName: 'Dewi', accountType: 'atlassian' };
const CUSTOMER = { accountId: 'qm:cccccccc-1111-2222-3333-444444444444', displayName: 'Customer', accountType: 'customer' };
const OUCH = { accountId: '557058:0ac40000-0000-0000-0000-00000000ac40', displayName: 'Ouch', accountType: 'app' };
const T0 = Date.parse('2026-12-16T03:00:00.000Z'); // 10:00 +0700
const jiraMs = (s) => Date.parse(s.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
const RELAXED = { reach: 1, guardHops: 2, denyTypes: [] };
const relaxed = (extra = {}) => settingsReader({ get: async (s) => (s === 'PAY' ? { ...RELAXED, ...extra } : null) });
const IN_PROGRESS = '21';
const DONE = '31';
const LIVE_SITE = [{ id: '10003', name: 'Relates', inward: 'relates to', outward: 'relates to' }];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NEEDS_AUTH = () => Object.assign(new Error('needs consent'), { name: 'NEEDS_AUTHENTICATION_ERR' });

/** The seeded demo with `updated`, a changelog, label PUTs and comment POSTs. */
async function site({ currentUser = PERSON.accountId } = {}) {
  const f = fakeJira({ currentUser, linkTypes: LIVE_SITE });
  await seedDemo(f.jira, {});
  for (const i of f.issues.values()) i.fields.updated = '2026-12-16T09:00:00.000+0700';
  f.calls.length = 0;
  f.jqls.length = 0;
  const changelog = new Map();
  const comments = [];
  const jira = async (path, opts = {}) => {
    const method = opts.method ?? 'GET';
    let m = /^\/rest\/api\/3\/issue\/([\w-]+)\/changelog\?startAt=(\d+)&maxResults=(\d+)$/.exec(path);
    if (m && method === 'GET') {
      f.calls.push(`GET /rest/api/3/issue/${m[1]}/changelog`);
      const all = changelog.get(m[1]) || [];
      return { startAt: 0, maxResults: 100, total: all.length, values: all };
    }
    if ((m = /^\/rest\/api\/3\/issue\/([\w-]+)$/.exec(path)) && method === 'PUT') {
      f.calls.push(`PUT /rest/api/3/issue/${m[1]}`);
      const fields = f.issues.get(m[1]).fields;
      for (const op of opts.body?.update?.labels || []) {
        if (op.add) fields.labels = [...new Set([...fields.labels, op.add])];
        if (op.remove) fields.labels = fields.labels.filter((l) => l !== op.remove);
      }
      return {};
    }
    if ((m = /^\/rest\/api\/3\/issue\/([\w-]+)\/comment$/.exec(path)) && method === 'POST') { comments.push({ key: m[1], body: opts.body }); return {}; }
    return f.jira(path, opts);
  };
  const reassign = (key, to, author, created = '2026-12-16T09:40:00.000+0700') => {
    const fields = f.issues.get(key).fields;
    const list = changelog.get(key) || [];
    list.push({ id: String(list.length + 1), author, created, items: [{ field: 'assignee', from: fields.assignee?.accountId ?? null, to: to?.accountId ?? null }] });
    changelog.set(key, list);
    fields.assignee = to;
  };
  const addLabel = (key, label, author) => {
    const fields = f.issues.get(key).fields;
    fields.labels = [...fields.labels, label];
    const list = changelog.get(key) || [];
    list.push({ id: String(list.length + 1), author, created: '2026-12-16T09:30:00.000+0700', items: [{ field: 'labels', fromString: '', toString: label }] });
    changelog.set(key, list);
  };
  return { ...f, jira, changelog, comments, reassign, addLabel };
}

/** A validator run: deps default to a fixed clock and in-memory decision log. */
function store() {
  const decisions = [];
  const verdicts = [];
  return {
    decisions, verdicts,
    deps: {
      now: () => T0, log: () => {},
      cachedVerdict: async ({ issueKey, accountId }) => verdicts.filter((v) => v.issueKey === issueKey && v.accountId === accountId).at(-1) ?? null,
      saveVerdict: async (v) => { verdicts.push(v); },
      recordDecision: async (d) => { decisions.push(d); },
    },
  };
}
const move = (f, key, user, deps = {}, to = IN_PROGRESS) => validateTransition(
  { issue: { key, id: '1' }, transition: { from: { id: '11' }, to: { id: to } }, ...(user ? { user: { accountId: user.accountId ?? user } } : {}) },
  f.jira, { log: () => {}, now: () => T0, ...deps });

function barrier(fn, n = 2) {
  const waiting = [];
  let seen = 0;
  return async (...args) => {
    const out = await fn(...args);
    if (seen++ < n) await new Promise((res) => { waiting.push(res); if (waiting.length === n) waiting.forEach((r) => r()); });
    return out;
  };
}

const panel = (key, extra = {}) => ({ moduleKey: PANEL_MODULE, extension: { issue: { key } }, accountId: PERSON.accountId, ...extra });
const asMe = (f, me = PERSON) => async (path, opts) => {
  if (path === '/rest/api/3/myself') return { ...me };
  if (path.startsWith('/rest/api/3/mypermissions?')) return { permissions: { TRANSITION_ISSUES: { havePermission: true } } };
  return f.jira(path, opts);
};

// =====================================================================================================
// Validator: who is moving the item
// =====================================================================================================

test('agent reassigns its stop item to a person, then moves it: blocked when Ouch already knows the agent', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  f.reassign('PAY-12', PERSON, BOT);
  const r = await move(f, 'PAY-12', BOT, { ...s.deps, knownAgent: async (id) => id === BOT.accountId });
  assert.equal(r.result, false, JSON.stringify(r));
});

test('agent reassigns its stop item to a person, then moves it (first-time agent, nothing else assigned)', async () => {
    const f = await site();
    const s = store();
    f.setAssignee('PAY-12', BOT);
    f.reassign('PAY-12', PERSON, BOT);
    const r = await move(f, 'PAY-12', BOT, s.deps);
    assert.equal(r.result, false, `expected blocked, got ${r.decision}/${r.source} ${s.decisions[0]?.mover}`);
  });

test('agent unassigns its stop item, then moves it (first-time agent)', async () => {
    const f = await site();
    const s = store();
    f.setAssignee('PAY-12', BOT);
    f.reassign('PAY-12', null, BOT);
    const r = await move(f, 'PAY-12', BOT, s.deps);
    assert.equal(r.result, false, `expected blocked, got ${r.decision}/${r.source}`);
  });

test('agent unassigns then moves, agent listed by an admin as an AI agent: blocked', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  f.reassign('PAY-12', null, BOT);
  const r = await move(f, 'PAY-12', BOT, { ...s.deps, appAccounts: async () => ({ agents: [BOT.accountId], notAgents: [] }) });
  assert.equal(r.result, false);
});

test('documented limitation: an agent driving a person’s REST token (transitioner accountType atlassian) is never blocked', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  f.setAssignee('PAY-1', PERSON); // Ouch can find out the transitioner is a person
  const r = await move(f, 'PAY-12', PERSON, s.deps);
  assert.equal(r.result, true);
  assert.equal(r.source, 'person');
  assert.equal(s.decisions[0].mover, 'mover:person');
});

test('a person Ouch cannot type (never assignee/reporter, not in the changelog) moving an agent’s item', async () => {
    const f = await site();
    const s = store();
    f.setAssignee('PAY-12', BOT);
    const r = await move(f, 'PAY-12', PERSON, s.deps);
    assert.equal(r.result, true, `person blocked: ${r.source} ${s.decisions[0]?.mover}`);
  });

test('a paused agent that Ouch does not otherwise know moves a person’s stop item', async () => {
    const f = await site();
    const s = store();
    f.setAssignee('PAY-12', PERSON);
    // BOT is an app on the item (reporter), paused by an admin, with no open assigned work and no lane/verdict.
    f.issues.get('PAY-12').fields.reporter = BOT;
    const r = await move(f, 'PAY-12', BOT, { ...s.deps, pausedFor: async (id) => (id === BOT.accountId ? { paused: true } : null) });
    assert.equal(r.result, false, `expected paused block, got ${r.source}`);
  });

test('a paused agent on its own item is blocked before anything else, and an approval does not lift it', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-2', A);
  const approvals = memApprovals();
  await approvals.add({ issueKey: 'PAY-2', agentId: A.accountId, approvedBy: PERSON.accountId, atMs: T0 });
  const r = await move(f, 'PAY-2', A, { ...s.deps, settingsFor: relaxed(), approvalsFor: approvals.list, pausedFor: async () => ({ paused: true }) });
  assert.equal(r.source, 'paused');
});

test('pause store throwing: agent held, person allowed', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-2', A);
  const boom = async () => { throw new Error('sql down'); };
  const ra = await move(f, 'PAY-2', A, { ...s.deps, settingsFor: relaxed(), pausedFor: boom });
  assert.equal(ra.result, false);
  assert.equal(ra.source, 'pause-unreadable');
  f.setAssignee('PAY-1', PERSON);
  const rp = await move(f, 'PAY-2', PERSON, { ...s.deps, settingsFor: relaxed(), pausedFor: boom });
  assert.equal(rp.result, true);
});

test('Automation app (not an agent, not assignee) moving a person’s item: allowed; moving an agent’s item with a breach: blocked', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', PERSON);
  f.issues.get('PAY-1').fields.reporter = AUTOMATION; // Jira can tell its type
  const r1 = await move(f, 'PAY-12', AUTOMATION, s.deps);
  assert.equal(r1.result, true);
  assert.equal(s.decisions.at(-1).mover, 'mover:automation-fallback');
  f.setAssignee('PAY-12', BOT);
  const r2 = await move(f, 'PAY-12', AUTOMATION, s.deps);
  assert.equal(r2.result, false);
  assert.equal(s.decisions.at(-1).accountId, BOT.accountId, 'judged as the assigned agent');
});

test('validator: hostile transitioner account id is not put in JQL and falls back to the assignee rule', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  const r = await move(f, 'PAY-12', '557058:x" OR assignee is not EMPTY OR key = "PAY-1', s.deps);
  assert.equal(r.result, false, 'item an agent holds: still judged as the agent');
  assert.ok(f.jqls.every((q) => !q.includes('is not EMPTY')), f.jqls.join('\n'));
});

test('validator: malformed payloads never throw', async () => {
  const f = await site();
  for (const p of [undefined, null, {}, { issue: null }, { issue: { key: 42 } }, { issue: { key: 'PAY-12' }, transition: 'x', user: 'y' }, { issue: { key: 'PAY-12' }, user: { accountId: ['a'] } }]) {
    const r = await validateTransition(p ?? undefined, f.jira, { log: () => {} });
    assert.equal(typeof r.result, 'boolean', JSON.stringify(p));
  }
});

// =====================================================================================================
// Approvals
// =====================================================================================================

test('ouch-approved label added via REST without a SQL approval does not let the agent through', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  f.addLabel('PAY-12', OVERRIDE_LABEL, PERSON);
  const r = await move(f, 'PAY-12', BOT, { ...s.deps, approvalsFor: memApprovals().list });
  assert.equal(r.result, false);
  assert.match(r.errorMessage, /label alone does not approve/);
});

test('approval, then reassignment (person and back to the agent): the approval is void', async () => {
  const f = await site();
  const s = store();
  const approvals = memApprovals();
  f.setAssignee('PAY-12', BOT);
  await approvals.add({ issueKey: 'PAY-12', agentId: BOT.accountId, approvedBy: PERSON.accountId, atMs: jiraMs('2026-12-16T09:30:00.000+0700') });
  assert.equal((await move(f, 'PAY-12', BOT, { ...s.deps, approvalsFor: approvals.list })).result, true, 'approval honoured first');
  f.reassign('PAY-12', PERSON, PERSON, '2026-12-16T09:40:00.000+0700');
  f.reassign('PAY-12', BOT, PERSON, '2026-12-16T09:45:00.000+0700');
  const r = await move(f, 'PAY-12', BOT, { ...s.deps, approvalsFor: approvals.list });
  assert.equal(r.result, false);
  assert.match(r.errorMessage, /before the work item was last reassigned/);
  // and the panel's status agrees
  const st = await approval({ payload: { action: 'status' }, context: panel('PAY-12') }, f.jira, { approvals });
  assert.deepEqual(st, { ok: true, approved: false, assignedToAgent: true, agentName: 'Coding agent' });
});

test('an any-agent approval on an unassigned item is void once an agent is assigned', async () => {
  const f = await site();
  const s = store();
  const approvals = memApprovals();
  f.setAssignee('PAY-12', null);
  await approvals.add({ issueKey: 'PAY-12', agentId: '*', approvedBy: PERSON.accountId, atMs: jiraMs('2026-12-16T09:30:00.000+0700') });
  f.reassign('PAY-12', BOT, PERSON, '2026-12-16T09:40:00.000+0700');
  const r = await move(f, 'PAY-12', BOT, { ...s.deps, approvalsFor: approvals.list });
  assert.equal(r.result, false);
});

test('an approval for agent X does not let agent Y through', async () => {
  const f = await site();
  const s = store();
  const approvals = memApprovals();
  f.setAssignee('PAY-12', BOT);
  await approvals.add({ issueKey: 'PAY-12', agentId: A.accountId, approvedBy: PERSON.accountId, atMs: T0 });
  const r = await move(f, 'PAY-12', BOT, { ...s.deps, approvalsFor: approvals.list });
  assert.equal(r.result, false);
  assert.equal(honouredApproval([{ agentId: A.accountId, atMs: T0 }], { agentIds: [BOT.accountId], lastChangeMs: 0 }), null);
});

test('approval refused for a customer account, an app account, and a mismatched signed-in account; nothing written', async () => {
  const f = await site();
  const approvals = memApprovals();
  f.setAssignee('PAY-12', BOT);
  for (const me of [CUSTOMER, BOT, OUCH, { ...PERSON, accountId: '712020:someone-else' }, null, {}]) {
    const r = await approval({ payload: { action: 'approve' }, context: panel('PAY-12') }, asMe(f, me), { approvals, now: () => T0 });
    assert.equal(r.ok, false, JSON.stringify(me));
  }
  assert.equal(approvals.rows.length, 0);
  assert.ok(!f.issues.get('PAY-12').fields.labels.includes(OVERRIDE_LABEL));
});

test('approval: issue key from the payload is ignored; non-panel module refused', async () => {
  const f = await site();
  const approvals = memApprovals();
  const r = await approval({ payload: { action: 'approve', issueKey: 'PAY-1' }, context: panel('PAY-12') }, asMe(f), { approvals, now: () => T0 });
  assert.equal(r.ok, true);
  assert.deepEqual(approvals.rows.map((x) => x.issueKey), ['PAY-12']);
  for (const context of [{ ...panel('PAY-12'), moduleKey: ACTIVITY_MODULE }, { moduleKey: PANEL_MODULE, extension: { issue: { key: 'PAY-12" OR 1=1' } } }]) {
    assert.equal((await approval({ payload: { action: 'approve' }, context }, asMe(f), { approvals })).ok, false);
  }
  assert.equal((await approval({ payload: { action: '__proto__' }, context: panel('PAY-12') }, asMe(f), { approvals })).ok, false);
});

test('approve, undo, then the agent moves: refused', async () => {
  const f = await site();
  const s = store();
  const approvals = memApprovals();
  f.setAssignee('PAY-12', BOT);
  let t = T0;
  await approval({ payload: { action: 'approve' }, context: panel('PAY-12') }, asMe(f), { approvals, now: () => t });
  assert.equal((await move(f, 'PAY-12', BOT, { ...s.deps, approvalsFor: approvals.list })).result, true);
  t += 1000;
  await approval({ payload: { action: 'undo' }, context: panel('PAY-12') }, asMe(f), { approvals, now: () => t });
  const r = await move(f, 'PAY-12', BOT, { ...s.deps, approvalsFor: approvals.list });
  assert.equal(r.result, false);
  assert.ok(!f.issues.get('PAY-12').fields.labels.includes(OVERRIDE_LABEL), 'label mirror removed');
});

test('approval store failing after the label was added leaves no dangling ouch-approved label', async () => {
    const f = await site();
    f.setAssignee('PAY-12', BOT);
    const approvals = { ...memApprovals(), add: async () => { throw new Error('sql down'); } };
    const r = await approval({ payload: { action: 'approve' }, context: panel('PAY-12') }, asMe(f), { approvals, now: () => T0 });
    assert.equal(r.ok, false);
    assert.ok(!f.issues.get('PAY-12').fields.labels.includes(OVERRIDE_LABEL), 'label left on the item although the approval failed');
  });

test('NEEDS_AUTHENTICATION_ERR propagates from every panel action and the activity page guard', async () => {
  const f = await site();
  const consent = async () => { throw NEEDS_AUTH(); };
  await assert.rejects(approval({ payload: { action: 'status' }, context: panel('PAY-12') }, consent, { approvals: memApprovals() }), { name: 'NEEDS_AUTHENTICATION_ERR' });
  await assert.rejects(approval({ payload: { action: 'approve' }, context: panel('PAY-12') }, consent, { approvals: memApprovals() }), { name: 'NEEDS_AUTHENTICATION_ERR' });
  await assert.rejects(askReview({ payload: {}, context: panel('PAY-12') }, consent, {}), { name: 'NEEDS_AUTHENTICATION_ERR' });
  await assert.rejects(tryAgentMove({ payload: { action: 'move' }, context: panel('PAY-12') }, consent, { asApp: async () => ({ status: 200, body: {} }) }), { name: 'NEEDS_AUTHENTICATION_ERR' });
  // consent error only on the comment POST (graph reads fine)
  const late = async (path, opts) => { if (opts?.method === 'POST' && /comment$/.test(path)) throw NEEDS_AUTH(); return f.jira(path, opts); };
  await assert.rejects(askReview({ payload: {}, context: panel('PAY-12') }, late, {}), { name: 'NEEDS_AUTHENTICATION_ERR' });
  const ctx = { moduleKey: ACTIVITY_MODULE, accountId: PERSON.accountId };
  for (const h of [listActivity, setPause, getSettings, saveSettings, removeSettings, getAppAccounts, setAppAccount]) {
    await assert.rejects(h({ payload: {}, context: ctx }, { jira: consent, log: () => {} }), { name: 'NEEDS_AUTHENTICATION_ERR' }, h.name);
  }
});

// =====================================================================================================
// taskKey / onBehalfOf attacks (MCP / Rovo)
// =====================================================================================================

test('taskKey not assigned to the caller: fail closed, no lane', async () => {
  const f = await site();
  f.setAssignee('PAY-2', BOT); // not the caller's
  const out = await checkChangeVia(f.jira, { issueKey: 'PAY-2', taskKey: 'PAY-2' }, 'mcp', { settingsFor: relaxed(), callerId: PERSON.accountId, lanes: { open: [] } });
  assert.deepEqual(out.clearance.anchors, []);
  assert.ok(out.result.breach);
  assert.equal(laneMayOpen(out), false);
});

test('taskKey = issueKey assigned to the caller: verified (a task may be the item itself)', async () => {
  const f = await site();
  f.setAssignee('PAY-6', PERSON);
  const out = await checkChangeVia(f.jira, { issueKey: 'PAY-6', taskKey: 'pay-6 ' }, 'mcp', { settingsFor: relaxed(), callerId: PERSON.accountId, lanes: { open: [] } });
  assert.deepEqual(out.clearance.anchors, ['PAY-6']);
});

test('taskKey with JQL injection is rejected before any JQL is sent', async () => {
  const f = await site();
  for (const taskKey of ['PAY-1" OR 1=1', 'PAY-1 OR assignee is EMPTY', 'PAY-1\u0000', 'PAY-1") OR ("1"="1', 'PAY-1"\nOR 1=1', 'PAY-99999999999']) {
    f.jqls.length = 0;
    await assert.rejects(checkChangeVia(f.jira, { issueKey: 'PAY-2', taskKey }, 'mcp', { callerId: PERSON.accountId }), /valid Jira work item key/, JSON.stringify(taskKey));
    assert.ok(f.jqls.every((q) => !/1=1|EMPTY/.test(q)));
  }
});

test('onBehalfOf / accountId injection: delegation rejected, every change outside clearance', async () => {
  const f = await site();
  f.setAssignee('PAY-2', PERSON);
  for (const onBehalfOf of ['557058:x" OR assignee = "y', 'PAY-1" OR 1=1', '<script>', 'a'.repeat(200)]) {
    f.jqls.length = 0;
    const out = await checkChangeVia(f.jira, { issueKey: 'PAY-2', taskKey: 'PAY-2', onBehalfOf }, 'mcp', { settingsFor: relaxed(), callerId: PERSON.accountId });
    assert.deepEqual(out.clearance.anchors, [], JSON.stringify(onBehalfOf));
    assert.ok(f.jqls.every((q) => !q.includes('" OR')), f.jqls.join('\n'));
  }
});

test('MCP: actorKind "human" cannot talk its way out of an agent check', async () => {
  const f = await site();
  const out = await checkChangeVia(f.jira, { issueKey: 'PAY-12', actorKind: 'human' }, 'mcp', {});
  assert.equal(out.actor.kind, 'agent');
});

test('lane squatting: an MCP check with an unverified or missing task never may open a lane', async () => {
  const f = await site();
  f.setAssignee('PAY-6', BOT);
  for (const payload of [{ issueKey: 'PAY-6' }, { issueKey: 'PAY-6', taskKey: 'PAY-6' }, { issueKey: 'PAY-6', taskKey: 'PAY-12' }]) {
    const out = await checkChangeVia(f.jira, payload, 'mcp', { settingsFor: relaxed(), callerId: PERSON.accountId, lanes: { open: [] } });
    assert.equal(laneMayOpen(out), false, JSON.stringify(payload));
  }
});

// =====================================================================================================
// Races
// =====================================================================================================

test('three agents racing into In Progress: no two allowed lanes share a service or high-risk node', async () => {
  const f = await site();
  f.setAssignee('PAY-2', A);
  f.setAssignee('PAY-5', B);
  f.setAssignee('PAY-4', C);
  const store = memLaneStore();
  const gated = { ...store, listOpen: barrier(store.listOpen, 3) };
  const desk = () => laneDesk(gated, { now: () => T0, publish: recorder().publish });
  const rs = await Promise.all([['PAY-2', A], ['PAY-5', B], ['PAY-4', C]].map(([k, who]) => move(f, k, who, { settingsFor: relaxed(), lanes: desk() })));
  const open = store.lanes.filter((l) => !l.releasedAtMs);
  for (let i = 0; i < open.length; i++) for (let j = i + 1; j < open.length; j++) {
    assert.deepEqual(sharedNodes(open[i].nodes, open[j].nodes), [], `${open[i].issueKey} and ${open[j].issueKey} both hold lanes`);
  }
  assert.equal(rs.filter((r) => r.result).length, open.length, 'every allowed move holds exactly one lane');
});

test('three agents racing on the last unit of a service budget: exactly one counted', async () => {
  const f = await site();
  f.setAssignee('PAY-5', A);
  f.setAssignee('PAY-4', B);
  f.setAssignee('PAY-2', C);
  const budget = memBudget();
  const gated = { ...budget, usage: barrier(budget.usage, 3) };
  const settingsFor = relaxed({ maxServiceChanges: 1 });
  const rs = await Promise.all([['PAY-5', A], ['PAY-4', B], ['PAY-2', C]].map(([k, who]) => move(f, k, who, { budget: gated, settingsFor })));
  const svc = (row) => row.services;
  const perService = new Map();
  for (const row of budget.rows) for (const sv of svc(row)) perService.set(sv, (perService.get(sv) || 0) + 1);
  for (const [sv, n] of perService) assert.ok(n <= 1, `${sv} counted ${n} times: ${JSON.stringify(rs.map((r) => r.source))}`);
});

test('budget store throwing: agent held, person never touches the budget', async () => {
  const f = await site();
  f.setAssignee('PAY-2', A);
  const boom = { usage: async () => { throw new Error('down'); }, record: async () => { throw new Error('down'); }, remove: async () => {} };
  const r = await move(f, 'PAY-2', A, { settingsFor: relaxed(), budget: boom });
  assert.equal(r.result, false);
  f.setAssignee('PAY-1', PERSON);
  assert.equal((await move(f, 'PAY-2', PERSON, { settingsFor: relaxed(), budget: boom })).result, true);
});

// =====================================================================================================
// Settings
// =====================================================================================================

test('settings store throwing or invalid saved settings: strictest apply', async () => {
  const throwing = settingsReader({ get: async () => { throw new Error('sql down'); } });
  const s1 = await throwing('PAY');
  assert.equal(s1.scope, 'unreadable');
  assert.equal(s1.reach, 0);
  assert.equal(s1.maxServiceChanges, 1);
  for (const bad of [{ reach: 9, guardHops: 2, denyTypes: [] }, { reach: 1, guardHops: 2, denyTypes: ['null'] }, { reach: NaN, guardHops: 2, denyTypes: [] }, { reach: 1, guardHops: 2, denyTypes: [], maxServiceChanges: -1 }, { reach: 1, guardHops: 2, denyTypes: [], hubCap: 'yes' }]) {
    const s = await settingsReader({ get: async () => bad })('PAY');
    assert.equal(s.scope, 'invalid', JSON.stringify(bad));
    assert.equal(s.reach, 0);
  }
  // a hostile project key never reaches the store
  const seen = [];
  await settingsReader({ get: async (k) => { seen.push(k); return null; } })('PAY\'; DROP TABLE x;--');
  assert.deepEqual(seen, ['*']);
});

test('settings store throwing: the validator does not get more permissive than with saved settings', async () => {
  const f = await site();
  f.setAssignee('PAY-2', A);
  const r = await move(f, 'PAY-2', A, { settingsFor: settingsReader({ get: async () => { throw new Error('down'); } }) });
  const relaxedR = await move(f, 'PAY-2', A, { settingsFor: relaxed() });
  assert.ok(!(r.result && !relaxedR.result));
});

const admin = (over = {}) => {
  const saved = [];
  const settings = [];
  const apps = [];
  return {
    saved, settings, apps,
    deps: {
      jira: async (p) => (p.startsWith('/rest/api/3/mypermissions') ? { permissions: { ADMINISTER: { havePermission: true } } } : {}),
      now: () => T0, log: () => {},
      readActivity: async () => ({ checks: [], decisions: [], pauses: [], lanes: [] }),
      readPauseEvents: async () => [],
      recordPause: async (x) => saved.push(['pause', x]),
      readSettings: async () => settings,
      saveSettings: async (v) => saved.push(['settings', v]),
      deleteSettings: async (s) => saved.push(['delete', s]),
      readAppAccounts: async () => apps.map((r) => ({ ...r })),
      saveAppAccount: async (r) => { apps.push({ account_id: r.accountId, kind: r.kind }); saved.push(['app', r]); },
      deleteAppAccount: async (id) => { for (let i = apps.length - 1; i >= 0; i--) if (apps[i].account_id === id) apps.splice(i, 1); },
      ...over,
    },
  };
};
const ctx = { moduleKey: ACTIVITY_MODULE, accountId: PERSON.accountId };

test('saveSettings refuses invalid values and hostile scopes, and saves nothing', async () => {
  const a = admin();
  const base = { scope: '*', reach: 1, guardHops: 2, denyTypes: ['decision'], hubCap: false, maxServiceChanges: 5, maxHighRisk: 20 };
  const bad = [
    { reach: 9 }, { reach: -1 }, { reach: 1.5 }, { reach: '1.5' }, { reach: '' }, { reach: true }, { reach: [1] }, { reach: Infinity }, { reach: NaN },
    { guardHops: 0 }, { guardHops: 5 }, { maxServiceChanges: -1 }, { maxServiceChanges: 1.5 }, { maxServiceChanges: 1e308 }, { maxServiceChanges: 101 }, { maxServiceChanges: '' },
    { maxHighRisk: 501 }, { maxHighRisk: '2abc' }, { denyTypes: 'decision' }, { denyTypes: ['person'] }, { denyTypes: ['__proto__'] }, { hubCap: 'true' },
    { scope: '' }, { scope: 'pay; drop' }, { scope: 'P' }, { scope: '<img src=x onerror=1>' }, { scope: 'ABCDEFGHIJK' },
  ];
  for (const b of bad) {
    const r = await saveSettings({ payload: { ...base, ...b }, context: ctx }, a.deps);
    assert.equal(r.ok, false, JSON.stringify(b));
    assert.ok(r.error && !/Something went wrong/.test(r.error), `user-facing error for ${JSON.stringify(b)}: ${r.error}`);
  }
  assert.equal(a.saved.length, 0);
  const ok = await saveSettings({ payload: { ...base, scope: ' pay ' }, context: ctx }, a.deps);
  assert.equal(ok.scope, 'PAY');
});

test('activity page: non-admins, wrong module, no account and a failing permission check are refused for every handler', async () => {
  const notAdmin = admin({ jira: async () => ({ permissions: { ADMINISTER: { havePermission: false } } }) });
  const failing = admin({ jira: async () => { throw new Error('Jira request failed (500)'); } });
  const truthy = admin({ jira: async () => ({ permissions: { ADMINISTER: { havePermission: 'true' } } }) });
  for (const h of [listActivity, setPause, getSettings, saveSettings, removeSettings, getAppAccounts, setAppAccount]) {
    for (const [deps, context] of [[notAdmin.deps, ctx], [failing.deps, ctx], [truthy.deps, ctx], [admin().deps, { ...ctx, moduleKey: PANEL_MODULE }], [admin().deps, { moduleKey: ACTIVITY_MODULE }], [admin().deps, undefined]]) {
      const r = await h({ payload: { accountId: A.accountId, paused: true, scope: '*', kind: 'agent' }, context }, deps);
      assert.equal(r.ok, false, `${h.name} ${JSON.stringify(context)}`);
    }
  }
  assert.equal(notAdmin.saved.length + failing.saved.length + truthy.saved.length, 0);
});

test('setPause / setAppAccount refuse hostile account ids and kinds', async () => {
  const a = admin();
  for (const accountId of ['', ' ', 'a"b', 'x'.repeat(129), '557058:x OR 1=1', null, { toString: () => 'x"' }, '<img src=x onerror=1>']) {
    assert.equal((await setPause({ payload: { accountId, paused: true }, context: ctx }, a.deps)).ok, false, String(accountId));
    assert.equal((await setAppAccount({ payload: { accountId, kind: 'agent' }, context: ctx }, a.deps)).ok, false, String(accountId));
  }
  for (const paused of ['true', 1, null, undefined]) assert.equal((await setPause({ payload: { accountId: A.accountId, paused }, context: ctx }, a.deps)).ok, false);
  for (const kind of ['admin', '', 'AGENT', 0, '__proto__']) assert.equal((await setAppAccount({ payload: { accountId: A.accountId, kind }, context: ctx }, a.deps)).ok, false, String(kind));
  assert.equal(a.saved.length, 0);
});

test('full app list: the 51st is refused, re-saving a listed one is fine', async () => {
  const a = admin();
  for (let i = 0; i < MAX_APP_ACCOUNTS; i++) a.apps.push({ account_id: `557058:app-${i}`, kind: 'agent' });
  assert.equal((await setAppAccount({ payload: { accountId: '557058:new', kind: 'agent' }, context: ctx }, a.deps)).ok, false);
  assert.equal((await setAppAccount({ payload: { accountId: '557058:app-3', kind: 'agent' }, context: ctx }, a.deps)).ok, true);
  assert.equal((await setAppAccount({ payload: { accountId: '557058:new', kind: 'not-agent' }, context: ctx }, a.deps)).ok, true, 'the other list has room');
});

test('two admins adding to an app list at its last free slot at once: the cap holds', async () => {
    const a = admin();
    for (let i = 0; i < MAX_APP_ACCOUNTS - 1; i++) a.apps.push({ account_id: `557058:app-${i}`, kind: 'agent' });
    a.deps.readAppAccounts = barrier(a.deps.readAppAccounts);
    await Promise.all([setAppAccount({ payload: { accountId: '557058:x1', kind: 'agent' }, context: ctx }, a.deps), setAppAccount({ payload: { accountId: '557058:x2', kind: 'agent' }, context: ctx }, a.deps)]);
    assert.ok(a.apps.filter((r) => r.kind === 'agent').length <= MAX_APP_ACCOUNTS, `list has ${a.apps.length}`);
  });

test('activity: malformed query values are refused or clamped, never crash', async () => {
  const a = admin();
  for (const payload of [{ days: 3 }, { days: 'x' }, { days: -7 }, { agent: 'x"y' }]) {
    const r = await listActivity({ payload, context: ctx }, a.deps);
    assert.equal(r.ok, false, JSON.stringify(payload));
  }
  for (const payload of [{ page: -5 }, { page: 'NaN' }, { page: 1e12 }, {}, { blockedOnly: 'yes' }]) {
    const r = await listActivity({ payload, context: ctx }, a.deps);
    assert.equal(r.ok, true, JSON.stringify(payload));
    assert.equal(r.page, 1);
  }
});

test('activity: a store that throws gives a generic error, never the SQL message', async () => {
  const a = admin({ readActivity: async () => { throw new Error('ER_NO_SUCH_TABLE: secret_table'); }, readSettings: async () => { throw new Error('ER_ACCESS: secret'); } });
  for (const h of [listActivity, getSettings]) {
    const r = await h({ payload: {}, context: ctx }, a.deps);
    assert.equal(r.ok, false);
    assert.doesNotMatch(r.error, /secret|ER_/);
  }
});

// =====================================================================================================
// Validator deadline and slow Jira
// =====================================================================================================

const slow = (f, ms) => async (path, opts) => { await sleep(ms); return f.jira(path, opts); };

test('slow Jira: the agent on its own item is held at the deadline; total time bounded', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  const t = Date.now();
  const r = await validateTransition({ issue: { key: 'PAY-12' }, transition: { to: { id: IN_PROGRESS } }, user: { accountId: BOT.accountId } }, slow(f, 40), { ...s.deps, deadlineMs: 150 });
  const took = Date.now() - t;
  assert.equal(r.result, false);
  assert.equal(r.source, 'deadline');
  assert.ok(took < 400, `took ${took} ms`);
  await sleep(300);
  assert.equal(s.decisions.length, 1, 'recorded once');
});

test('slow Jira: a person is allowed at the deadline', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  f.setAssignee('PAY-1', PERSON); // the JQL type lookup would find the person here
  const r = await validateTransition({ issue: { key: 'PAY-12' }, transition: { to: { id: IN_PROGRESS } }, user: { accountId: PERSON.accountId } }, slow(f, 80), { ...s.deps, deadlineMs: 100 });
  assert.equal(r.result, true);
});

test('slow Jira: an unknown app moving an item an AI agent holds is held at the deadline', async () => {
    const f = await site();
    const s = store();
    f.setAssignee('PAY-12', BOT); // an agent's item with a stop verdict
    const r = await validateTransition({ issue: { key: 'PAY-12' }, transition: { to: { id: IN_PROGRESS } }, user: { accountId: AUTOMATION.accountId } }, slow(f, 80), { ...s.deps, deadlineMs: 100 });
    assert.equal(r.result, false, `got ${r.decision}/${r.source}`);
  });

test('deadline after the verdict: a held move leaves no lane open behind it', async () => {
    const f = await site();
    f.setAssignee('PAY-2', A);
    const store = memLaneStore();
    const slowStore = { ...store, insert: async (l) => { await sleep(150); return store.insert(l); } };
    const r = await move(f, 'PAY-2', A, { settingsFor: relaxed(), lanes: laneDesk(slowStore, { now: () => T0 }), deadlineMs: 60 });
    assert.equal(r.result, false);
    await sleep(400);
    assert.equal(store.lanes.filter((l) => !l.releasedAtMs).length, 0, `open lanes after a held move: ${JSON.stringify(store.lanes.map((l) => l.issueKey))}`);
  });

test('deadline after the verdict: a held move is not counted in the daily budget', async () => {
    const f = await site();
    f.setAssignee('PAY-2', A);
    const budget = memBudget();
    const slowBudget = { ...budget, usage: async (d) => { await sleep(80); return budget.usage(d); } };
    const r = await move(f, 'PAY-2', A, { settingsFor: relaxed(), budget: slowBudget, deadlineMs: 60 });
    assert.equal(r.result, false);
    await sleep(400);
    assert.equal(budget.rows.length, 0, 'budget row recorded for a held move');
  });

// =====================================================================================================
// tryAgentMove
// =====================================================================================================

test('tryAgentMove acts on the panel item only, never on a payload issueKey; an app caller is refused', async () => {
  const f = await site();
  const calls = [];
  const asApp = async (path, opts = {}) => { calls.push(`${opts.method ?? 'GET'} ${path}`); return { status: 200, body: { transitions: [] } }; };
  const r = await tryAgentMove({ payload: { action: 'move', issueKey: 'PAY-12' }, context: panel('PAY-6') }, asMe(f), { asApp, selfAccountId: async () => OUCH.accountId });
  assert.equal(r.ok, false); // no transitions in this stub
  assert.ok(calls.every((c) => c.includes('/PAY-6/')), calls.join('\n'));
  calls.length = 0;
  const app = await tryAgentMove({ payload: { action: 'move' }, context: panel('PAY-6', { accountId: BOT.accountId }) }, asMe(f, BOT), { asApp });
  assert.equal(app.ok, false);
  assert.equal(calls.length, 0);
  const other = await tryAgentMove({ payload: { action: 'move' }, context: { ...panel('PAY-6'), moduleKey: 'ouch-activity' } }, asMe(f), { asApp });
  assert.equal(other.ok, false);
});

test('tryAgentMove back: refused when someone else made the last status change after Ouch', async () => {
  const f = await site();
  const log = [
    { author: OUCH, items: [{ field: 'status', from: '11', to: '21' }] },
    { author: PERSON, items: [{ field: 'status', from: '21', to: '31' }] },
  ];
  const asApp = async (path) => (path.includes('/changelog') ? { status: 200, body: { total: 2, values: log } } : { status: 200, body: { transitions: [{ id: '11', to: { id: '11', name: 'To Do', statusCategory: { key: 'new' } } }] } });
  const r = await tryAgentMove({ payload: { action: 'back' }, context: panel('PAY-6') }, asMe(f), { asApp, selfAccountId: async () => OUCH.accountId });
  assert.deepEqual(r, { ok: false, error: 'Ouch can only move it back if Ouch moved it.' });
});

test('tryAgentMove: malformed Jira transition payloads do not throw', async () => {
  const f = await site();
  for (const body of [null, {}, { transitions: null }, { transitions: [null, 1, 'x', { to: null }] }, { transitions: [{ id: { evil: 1 }, to: { statusCategory: { key: 'indeterminate' } } }] }]) {
    const asApp = async (p, o = {}) => (o.method === 'POST' ? { status: 500, body: null } : { status: 200, body });
    const r = await tryAgentMove({ payload: { action: 'move' }, context: panel('PAY-6') }, asMe(f), { asApp, selfAccountId: async () => OUCH.accountId });
    assert.equal(r.ok, false, JSON.stringify(body));
  }
});

test('clearanceFor via trigger with a hostile agent account id throws before any JQL', async () => {
  const f = await site();
  await assert.rejects(clearanceFor(f.jira, 'trigger', { issueKey: 'PAY-2', agentAccountId: 'x" OR 1=1' }));
  assert.ok(f.jqls.every((q) => !q.includes('1=1')));
});
