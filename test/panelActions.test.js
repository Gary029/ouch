// Issue panel actions: ask the next expert to review, and a person's approval (ouch-approved) for an agent's item.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeJira } from './fakeJira.js';
import { seedDemo } from '../forge/src/seed.js';
import { askReview, approval, tryAgentMove, agentPause, transitionError, reviewerOf, reviewComment, OVERRIDE_LABEL, PANEL_MODULE } from '../forge/src/panelActions.js';
import { validateTransition } from '../forge/src/validator.js';
import { memApprovals } from './memStores.js';

// fakeJira plus the endpoints the panel actions use: /myself, issue comments and label updates.
// fail: { [`${METHOD} ${path}`]: status } makes that request fail as Jira would.
async function site({ me = { accountId: 'me', accountType: 'atlassian' }, fail = {} } = {}) {
  const f = fakeJira();
  const approvals = memApprovals();
  const { keys } = await seedDemo(f.jira, {});
  const comments = [];
  const calls = [];
  const jira = async (path, opts = {}) => {
    const method = opts.method || 'GET';
    const p = path.split('?')[0];
    calls.push(`${method} ${p}`);
    const status = fail[`${method} ${p}`];
    if (status) throw new Error(`Jira request failed (${status})`);
    let m;
    if (method === 'GET' && p === '/rest/api/3/myself') return structuredClone(me);
    if (method === 'GET' && /\/changelog$/.test(p)) return { startAt: 0, total: 0, values: [] };
    if (method === 'POST' && (m = /^\/rest\/api\/3\/issue\/([\w-]+)\/comment$/.exec(p))) {
      comments.push({ key: m[1], body: opts.body.body });
      return { id: String(comments.length) };
    }
    if (method === 'PUT' && (m = /^\/rest\/api\/3\/issue\/([\w-]+)$/.exec(p)) && opts.body?.update?.labels) {
      const issue = f.issues.get(m[1]);
      if (!issue) throw new Error('Jira request failed (404)');
      for (const op of opts.body.update.labels) {
        if (op.add && !issue.fields.labels.includes(op.add)) issue.fields.labels.push(op.add);
        if (op.remove) issue.fields.labels = issue.fields.labels.filter((l) => l !== op.remove);
      }
      return {};
    }
    return f.jira(path, opts);
  };
  return { ...f, jira, keys, comments, calls, approvals, deps: { approvals, now: () => 1000 } };
}

const ctx = (key, extra = {}) => ({ moduleKey: PANEL_MODULE, extension: { issue: { key } }, ...extra });
const textOf = (doc) => doc.content[0].content.map((n) => n.text ?? n.attrs?.text).join('');

test('askReview comments on the panel item, naming the reviewer Ouch picks, with the top reason', async () => {
  const s = await site();
  const key = s.keys.pay301;
  const r = await askReview({ payload: { actorKind: 'agent' }, context: ctx(key) }, s.jira);
  assert.equal(r.ok, true, r.error);
  assert.equal(typeof r.reviewer, 'string');
  assert.equal(s.comments.length, 1);
  assert.equal(s.comments[0].key, key);
  const text = textOf(s.comments[0].body);
  assert.ok(text.startsWith(r.reviewer), text);
  assert.match(text, /could you take a look before this goes ahead\? Ouch flagged this as risky\. It's linked to the team decision "retries max 3"( \(PAY-\d+\))?, 1 link away, which is outside the AI agent's work\.$/);
  assert.doesNotMatch(text, /hop|clearance|\/100/);
  assert.doesNotMatch(text, /\(s\)/);
});

test('askReview @mentions a real Jira user by account id', () => {
  const graph = { node: (id) => ({ 'user:acc-9': { type: 'person', label: 'Budi' } })[id] };
  const result = { verdict: 'warn', score: 43, reasons: ['Reaches 14 open customer tickets in 4 hop(s)'], hits: [{ id: 'user:acc-9', type: 'person', label: 'Budi', hops: 1 }] };
  const reviewer = reviewerOf({ graph, result, extras: { singlePoints: [] } });
  assert.deepEqual(reviewer, { id: 'user:acc-9', label: 'Budi', accountId: 'acc-9' });
  const doc = reviewComment(reviewer, result);
  assert.deepEqual(doc.content[0].content[0], { type: 'mention', attrs: { id: 'acc-9', text: '@Budi' } });
  assert.equal(textOf(doc), '@Budi, could you take a look before this goes ahead? Ouch suggests a second pair of eyes. It can affect 14 open customer tickets (4 links away).');
});

test('reviewerOf never picks an agent and returns null when nobody is in the radius', () => {
  const graph = { node: (id) => ({ 'user:bot': { type: 'agent', label: 'Coding agent' } })[id] };
  assert.equal(reviewerOf({ graph, result: { hits: [] }, extras: { singlePoints: [] } }), null);
  const sp = [{ id: 'x', sole: [{ id: 'h' }], next: { id: 'user:bot', label: 'Coding agent' } }];
  assert.equal(reviewerOf({ graph, result: { hits: [{ id: 'h', type: 'code', hops: 1 }] }, extras: { singlePoints: sp } }), null);
});

test('panel actions take the key from the panel context only, never from the payload', async () => {
  const s = await site();
  const other = s.keys['dec-retries'];
  for (const context of [undefined, {}, { ...ctx(s.keys.pay301), moduleKey: 'ouch-admin' }, ctx('not a key'), ctx('PAY-1"; DROP')]) {
    const a = await askReview({ payload: { issueKey: other }, context }, s.jira);
    const b = await approval({ payload: { action: 'approve', issueKey: other }, context }, s.jira, s.deps);
    assert.equal(a.ok, false);
    assert.equal(b.ok, false);
  }
  assert.deepEqual(s.comments, []);
  assert.ok(!s.calls.some((c) => c.startsWith('PUT ')));
  // A payload key is ignored: the approval lands on the panel's item.
  const r = await approval({ payload: { action: 'approve', issueKey: other }, context: ctx(s.keys.pay301) }, s.jira, s.deps);
  assert.equal(r.ok, true);
  assert.ok(s.issues.get(s.keys.pay301).fields.labels.includes(OVERRIDE_LABEL));
  assert.ok(!s.issues.get(other).fields.labels.includes(OVERRIDE_LABEL));
});

test('approve records the approval for the assigned agent and mirrors it in the label; status reads it back; undo revokes it', async () => {
  const s = await site();
  const key = s.keys.pay301;
  s.setAssignee(key, { accountId: 'bot', displayName: 'Coding agent', accountType: 'app' });
  assert.deepEqual(await approval({ payload: { action: 'status' }, context: ctx(key) }, s.jira, s.deps), { ok: true, approved: false, assignedToAgent: true, agentName: 'Coding agent' });
  // A label added some other way (REST, an automation) is not an approval.
  s.issues.get(key).fields.labels.push(OVERRIDE_LABEL);
  assert.equal((await approval({ payload: { action: 'status' }, context: ctx(key) }, s.jira, s.deps)).approved, false);
  assert.deepEqual(await approval({ payload: { action: 'approve' }, context: ctx(key, { accountId: 'me' }) }, s.jira, s.deps), { ok: true, approved: true });
  assert.deepEqual(s.approvals.rows, [{ issueKey: key, agentId: 'bot', approvedBy: 'me', atMs: 1000, revokedAtMs: null }]);
  // Read by someone else: approvedByYou false (no name: the fake site has no user lookup); by the approver: true.
  assert.deepEqual(await approval({ payload: { action: 'status' }, context: ctx(key) }, s.jira, s.deps), { ok: true, approved: true, assignedToAgent: true, agentName: 'Coding agent', approvedByYou: false });
  assert.equal((await approval({ payload: { action: 'status' }, context: ctx(key, { accountId: 'me' }) }, s.jira, s.deps)).approvedByYou, true);
  assert.deepEqual(await approval({ payload: { action: 'undo' }, context: ctx(key) }, s.jira, s.deps), { ok: true, approved: false });
  assert.ok(!s.issues.get(key).fields.labels.includes(OVERRIDE_LABEL));
  assert.equal(s.approvals.rows[0].revokedAtMs, 1000, 'undo revokes');
  assert.equal((await approval({ payload: { action: 'status' }, context: ctx(key) }, s.jira, s.deps)).approved, false);
  assert.ok(s.calls.includes('GET /rest/api/3/myself'));
  // No AI agent holds the item: the approval is for any agent ('*') until the item is reassigned.
  s.setAssignee(key, null);
  await approval({ payload: { action: 'approve' }, context: ctx(key) }, s.jira, s.deps);
  assert.equal(s.approvals.rows.at(-1).agentId, '*');
});

test('only an atlassian account is a person: customers and accounts that do not match the panel session cannot approve', async () => {
  for (const me of [{ accountId: 'c1', accountType: 'customer' }, { accountId: 'x', accountType: undefined }]) {
    const s = await site({ me });
    const r = await approval({ payload: { action: 'approve' }, context: ctx(s.keys.pay301) }, s.jira, s.deps);
    assert.equal(r.ok, false, me.accountType);
    assert.equal(r.error, 'Only a signed-in person can approve this work item.');
    assert.equal(s.approvals.rows.length, 0);
  }
  const s = await site();
  const other = await approval({ payload: { action: 'approve' }, context: ctx(s.keys.pay301, { accountId: 'someone-else' }) }, s.jira, s.deps);
  assert.equal(other.ok, false);
  assert.equal(s.approvals.rows.length, 0);
});

test('an app account (an AI agent) cannot approve or undo, and nothing is written', async () => {
  const s = await site({ me: { accountId: 'bot', accountType: 'app' } });
  for (const action of ['approve', 'undo']) {
    const r = await approval({ payload: { action }, context: ctx(s.keys.pay301) }, s.jira, s.deps);
    assert.equal(r.ok, false);
    assert.match(r.error, /An AI agent cannot approve its own changes/);
  }
  assert.ok(!s.calls.some((c) => c.startsWith('PUT ')));
  assert.equal(s.approvals.rows.length, 0);
});

test('Jira refusals become plain messages; details stay in the log', async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    const key = (await site()).keys.pay301;
    const s403 = await site({ fail: { [`PUT /rest/api/3/issue/${key}`]: 403 } });
    assert.deepEqual(await approval({ payload: { action: 'approve' }, context: ctx(key) }, s403.jira, s403.deps), { ok: false, error: 'You need permission to edit this work item to approve it.' });
    const s500 = await site({ fail: { [`PUT /rest/api/3/issue/${key}`]: 500 } });
    const r = await approval({ payload: { action: 'undo' }, context: ctx(key) }, s500.jira, s500.deps);
    assert.equal(r.error, 'Could not save the approval. Try again.');
    assert.doesNotMatch(r.error, /500|Jira request/);
    const c403 = await site({ fail: { [`POST /rest/api/3/issue/${key}/comment`]: 403 } });
    assert.deepEqual(await askReview({ payload: {}, context: ctx(key) }, c403.jira), { ok: false, error: 'You can\'t comment on this work item, so Ouch can\'t ask for a review for you.' });
    assert.equal((await approval({ payload: { action: 'delete' }, context: ctx(key) }, s403.jira, s403.deps)).ok, false);
  } finally {
    console.error = quiet;
  }
});

test('a consent error is rethrown so Forge can ask the user for access', async () => {
  const consent = async () => {
    const e = new Error('needs consent');
    e.name = 'NEEDS_AUTHENTICATION_ERR';
    throw e;
  };
  const deps = { approvals: memApprovals() };
  await assert.rejects(approval({ payload: { action: 'approve' }, context: ctx('PAY-12') }, consent, deps), { name: 'NEEDS_AUTHENTICATION_ERR' });
  await assert.rejects(approval({ payload: { action: 'status' }, context: ctx('PAY-12') }, consent, deps), { name: 'NEEDS_AUTHENTICATION_ERR' });
  await assert.rejects(askReview({ payload: {}, context: ctx('PAY-12') }, consent), { name: 'NEEDS_AUTHENTICATION_ERR' });
});

// agentPause: the panel's kill switch, for Jira admins only (the same ADMINISTER check as the activity page).
function pauseSite(s, { admin }) {
  const events = [];
  const jira = async (path, opts) => {
    if (path.startsWith('/rest/api/3/mypermissions')) return { permissions: { ADMINISTER: { havePermission: admin } } };
    return s.jira(path, opts);
  };
  const deps = {
    readPauseEvents: async (id) => events.filter((e) => e.account_id === id).map((e, i) => ({ id: i + 1, ...e })),
    recordPause: async ({ accountId, action, by, atMs }) => { events.push({ account_id: accountId, action, by_account: by, at_ms: atMs }); },
    now: () => 5000,
  };
  return { jira, deps, events };
}

test('agentPause: a non-admin sees the state but cannot pause or resume, and nothing is recorded', async () => {
  const s = await site();
  const key = s.keys.pay301;
  s.setAssignee(key, { accountId: 'bot', displayName: 'Coding agent', accountType: 'app' });
  const { jira, deps, events } = pauseSite(s, { admin: false });
  const st = await agentPause({ payload: { action: 'status' }, context: ctx(key, { accountId: 'me' }) }, jira, deps);
  assert.deepEqual(st, { ok: true, admin: false, assignedToAgent: true, paused: false });
  for (const action of ['pause', 'resume']) {
    const r = await agentPause({ payload: { action, accountId: 'bot' }, context: ctx(key, { accountId: 'me' }) }, jira, deps);
    assert.equal(r.ok, false);
    assert.match(r.error, /Only Jira admins/);
  }
  assert.deepEqual(events, []);
});

test('agentPause: an admin pauses and resumes the assigned agent; the account comes from the assignee, never the payload', async () => {
  const s = await site();
  const key = s.keys.pay301;
  s.setAssignee(key, { accountId: 'bot', displayName: 'Coding agent', accountType: 'app' });
  const { jira, deps, events } = pauseSite(s, { admin: true });
  const c = ctx(key, { accountId: 'admin-1' });
  const r = await agentPause({ payload: { action: 'pause', accountId: 'someone-else' }, context: c }, jira, deps);
  assert.deepEqual(r, { ok: true, paused: true, changed: true });
  assert.deepEqual(events, [{ account_id: 'bot', action: 'pause', by_account: 'admin-1', at_ms: 5000 }]);
  assert.deepEqual(await agentPause({ payload: { action: 'status' }, context: c }, jira, deps), { ok: true, admin: true, assignedToAgent: true, paused: true });
  assert.equal((await agentPause({ payload: { action: 'pause' }, context: c }, jira, deps)).changed, false);
  assert.equal((await agentPause({ payload: { action: 'resume' }, context: c }, jira, deps)).paused, false);
  assert.equal(events.length, 2);
  // No agent assigned: nothing to pause. Outside the panel: refused.
  s.setAssignee(key, { accountId: 'me', displayName: 'Me', accountType: 'atlassian' });
  assert.equal((await agentPause({ payload: { action: 'pause' }, context: c }, jira, deps)).ok, false);
  assert.equal((await agentPause({ payload: { action: 'pause' }, context: { ...c, moduleKey: 'ouch-activity' } }, jira, deps)).ok, false);
  assert.equal(events.length, 2);
});
