// The Jira workflow validator (upgrade 3: real blocking). Runs forge/src/validator.js, the code the Forge
// handler runs, on the seeded demo in test/fakeJira.js, with the Forge SQL cache replaced by an in-memory one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeJira } from './fakeJira.js';
import { seedDemo } from '../forge/src/seed.js';
import { validateTransition, parseJiraTime, verdictInputs, lastAssigneeChangeMs, knownAgentFrom, OVERRIDE_LABEL, FRESH_MS, ANY_AGENT, GUARD_SEEN, WOULD_BLOCK, removalsIn, tamperMessage } from '../forge/src/validator.js';
import { clearanceFor } from '../forge/src/assessment.js';
import { buildGraph } from '../forge/src/graphSource.js';
import { memApprovals } from './memStores.js';
import { settingsReader } from '../forge/src/settings.js';

const BOT = { accountId: '557058:0d1e2f3a-aaaa-bbbb-cccc-1234567890ab', displayName: 'Coding agent', accountType: 'app' };
const PERSON = { accountId: '712020:11111111-2222-3333-4444-555555555555', displayName: 'Dewi', accountType: 'atlassian' };
const OTHER_APP = { accountId: '557058:ffffffff-0000-0000-0000-000000000000', displayName: 'Automation', accountType: 'app' };
const T0 = Date.parse('2026-12-16T03:00:00.000Z');

/** The seeded fake plus what the validator reads that seed.js never writes: `updated` and the changelog. */
async function site() {
  const f = fakeJira({});
  await seedDemo(f.jira, {});
  f.calls.length = 0; // count only what the validator does
  f.jqls.length = 0;
  const changelog = new Map();
  for (const i of f.issues.values()) i.fields.updated = '2026-12-16T09:00:00.000+0700'; // T0 - 1 h
  const jira = async (path, opts = {}) => {
    const m = /^\/rest\/api\/3\/issue\/([\w-]+)\/changelog\?startAt=(\d+)&maxResults=(\d+)$/.exec(path);
    if (m && (opts.method ?? 'GET') === 'GET') {
      f.calls.push(`GET /rest/api/3/issue/${m[1]}/changelog`);
      if (!f.issues.has(m[1])) throw new Error('Jira request failed (404)');
      const all = changelog.get(m[1]) || [];
      const start = Number(m[2]);
      const values = all.slice(start, start + Number(m[3]));
      return { startAt: start, maxResults: Number(m[3]), total: all.length, isLast: start + values.length >= all.length, values };
    }
    return f.jira(path, opts);
  };
  const addLabel = (key, label, author) => {
    const fields = f.issues.get(key).fields;
    const from = fields.labels.join(' ');
    fields.labels = [...fields.labels, label];
    const list = changelog.get(key) || [];
    list.push({ id: String(list.length + 1), author, created: '2026-12-16T09:30:00.000+0700', items: [{ field: 'labels', fieldtype: 'jira', fromString: from, toString: fields.labels.join(' ') }] });
    changelog.set(key, list);
  };
  // A reassignment by `author` at `created` (Jira time), recorded in the changelog and applied to the item.
  const reassign = (key, to, author, created = '2026-12-16T09:40:00.000+0700') => {
    const fields = f.issues.get(key).fields;
    const list = changelog.get(key) || [];
    list.push({ id: String(list.length + 1), author, created, items: [{ field: 'assignee', fieldtype: 'jira', from: fields.assignee?.accountId ?? null, to: to?.accountId ?? null }] });
    changelog.set(key, list);
    fields.assignee = to;
  };
  const noise = (key, n, author) => {
    const list = changelog.get(key) || [];
    for (let i = 0; i < n; i++) list.push({ id: String(list.length + 1), author, items: [{ field: 'summary', fromString: 'a', toString: 'b' }] });
    changelog.set(key, list);
  };
  return { ...f, jira, addLabel, noise, reassign, changelog };
}

/** In-memory stand-ins for the Forge SQL tables. */
function store({ now = () => T0 } = {}) {
  const verdicts = [];
  const decisions = [];
  return {
    verdicts, decisions,
    deps: {
      now,
      cachedVerdict: async ({ issueKey, accountId }) => verdicts.filter((v) => v.issueKey === issueKey && v.accountId === accountId).sort((a, b) => b.atMs - a.atMs)[0] ?? null,
      saveVerdict: async (v) => { verdicts.push(v); },
      recordDecision: async (d) => { decisions.push(d); },
      log: () => {},
    },
  };
}

const run = (f, s, key, extra = {}, user = BOT) => validateTransition({ issue: { key, id: '1' }, transition: { from: { id: '1' }, to: { id: '31' } }, ...(user ? { user: { accountId: user.accountId } } : {}) }, f.jira, { ...s.deps, ...extra });
/** The inputs hash the validator computes for an agent's verdict on key (the agent is the item's assignee). */
const hashFor = async (f, key, agent = BOT) => verdictInputs(await clearanceFor(f.jira, 'trigger', { issueKey: key, agentAccountId: agent.accountId }));
const STOP_MSG = 'Ouch held this move: PAY-12 is linked to a team decision (PAY-11) that\'s outside the agent\'s work. Ask a person to approve it in the Ouch panel on PAY-12.';
const walked = (f) => f.calls.some((c) => c === 'POST /rest/api/3/search/jql');

test('a work item assigned to a person always passes, even with a stop-level graph', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', PERSON);
  const r = await run(f, s, 'PAY-12', {}, PERSON);
  assert.equal(r.result, true);
  assert.equal(r.decision, 'allowed');
  assert.equal(r.source, 'person');
  assert.equal(walked(f), false, 'no graph walk for a person');
  f.setAssignee('PAY-13', null);
  assert.equal((await run(f, s, 'PAY-13', {}, null)).result, true, 'unassigned, mover unknown: passes too');
  assert.deepEqual(s.decisions.map((d) => d.decision), ['allowed', 'allowed']);
});

test('an agent item with a stop verdict is blocked, and the message names the path by keys', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  const r = await run(f, s, 'PAY-12');
  assert.equal(r.result, false);
  assert.equal(r.decision, 'blocked');
  assert.equal(r.source, 'computed');
  assert.equal(r.errorMessage, STOP_MSG);
  assert.deepEqual(s.decisions, [{ transitionTo: '31', issueKey: 'PAY-12', accountId: BOT.accountId, verdict: 'stop', score: 55, decision: 'blocked', source: 'computed', message: r.errorMessage, mover: 'mover:assignee' }]);
  assert.equal(s.verdicts.length, 1, 'the computed verdict is cached for a retry');
  assert.equal(s.verdicts[0].inputsHash, await hashFor(f, 'PAY-12'), 'with the hash of its inputs');
  assert.ok(f.jqls.some((q) => q.startsWith(`assignee = "${BOT.accountId}"`)), 'clearance anchored on the agent’s own assignments');
});

test('the message and the stored decision carry no summaries and no display names', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  f.setAssignee('PAY-13', BOT); // another assignment of the agent: an anchor, not on the path
  const r = await run(f, s, 'PAY-12');
  const onPath = new Set(['PAY-12', 'PAY-11']);
  for (const text of [r.errorMessage, s.decisions[0].message, s.verdicts[0].reason, s.verdicts[0].handoff]) {
    for (const [k, i] of f.issues) {
      if (!onPath.has(k)) assert.equal(text.includes(`${k} `) || text.includes(`${k})`), false, `${k} not in "${text}"`);
      assert.equal(text.includes(i.fields.summary), false, `summary of ${k} not in "${text}"`);
    }
    for (const name of [BOT.displayName, 'Budi', 'Sarah', 'Dewi']) assert.equal(text.includes(name), false, `${name} not in "${text}"`);
    assert.equal(text.includes(BOT.accountId), false);
  }
});

test('an agent item with a pass verdict is allowed', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-6', BOT);
  const r = await run(f, s, 'PAY-6');
  assert.equal(r.result, true);
  assert.equal(r.verdict, 'pass');
  assert.equal(r.errorMessage, undefined);
  assert.equal(s.decisions[0].decision, 'allowed');
});

test('an agent item with a fresh warn verdict for the same inputs is allowed without walking the graph', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  s.verdicts.push({ issueKey: 'PAY-12', accountId: BOT.accountId, verdict: 'warn', score: 40, reason: null, atMs: T0 - 60_000, inputsHash: await hashFor(f, 'PAY-12'), breach: false });
  f.calls.length = 0;
  const r = await run(f, s, 'PAY-12');
  assert.equal(r.result, true);
  assert.equal(r.source, 'cache');
  assert.equal(r.verdict, 'warn');
  assert.equal(f.calls.some((c) => c === 'GET /rest/api/3/issue/PAY-11'), false, 'no graph walk');
});

test('a fresh cached stop blocks without walking, with the recorded reason', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  s.verdicts.push({ issueKey: 'PAY-12', accountId: BOT.accountId, verdict: 'stop', score: 55, reason: 'PAY-12 → PAY-11 (a decision outside the agent\'s clearance)', atMs: T0 - 60_000, inputsHash: await hashFor(f, 'PAY-12'), breach: true });
  const before = f.calls.length;
  const r = await run(f, s, 'PAY-12');
  assert.equal(r.result, false);
  assert.equal(r.source, 'cache');
  assert.match(r.errorMessage, /^Ouch held this move: PAY-12 → PAY-11 \(a decision/);
  assert.deepEqual(f.calls.slice(before).sort(), ['GET /rest/api/3/user', 'GET /rest/api/3/issue/PAY-12', 'POST /rest/api/3/search/jql', 'GET /rest/api/3/issue/PAY-12'].sort(), 'the mover lookup, the item, the clearance search and the delegation read: no walk');
});

test('a cached verdict is not reused when it is old, belongs to another agent, the item changed, or its inputs differ', async () => {
  const f = await site();
  f.setAssignee('PAY-12', BOT);
  const hash = await hashFor(f, 'PAY-12');
  const cachedPass = (over) => ({ issueKey: 'PAY-12', accountId: BOT.accountId, verdict: 'pass', score: 0, reason: null, atMs: T0 - 60_000, inputsHash: hash, breach: false, ...over });
  assert.equal(FRESH_MS, 2 * 60 * 1000);
  for (const [name, row] of [
    ['too old', cachedPass({ atMs: T0 - FRESH_MS - 1 })],
    ['other agent', cachedPass({ accountId: OTHER_APP.accountId })],
    ['item updated after it', cachedPass({ atMs: parseJiraTime(f.issues.get('PAY-12').fields.updated) - 1 })],
    ['computed with other settings or anchors', cachedPass({ inputsHash: 'something else' })],
    ['saved before inputs were hashed', cachedPass({ inputsHash: null })],
    ['saved before breaches were recorded', cachedPass({ breach: undefined })],
  ]) {
    const s = store();
    s.verdicts.push(row);
    const r = await run(f, s, 'PAY-12');
    assert.equal(r.source, 'computed', name);
    assert.equal(r.result, false, `${name}: the real verdict (stop) applies`);
  }
});

test('verdict inputs: a settings change, another anchor or a delegation changes the hash', async () => {
  const f = await site();
  f.setAssignee('PAY-12', BOT);
  const base = await clearanceFor(f.jira, 'trigger', { issueKey: 'PAY-12', agentAccountId: BOT.accountId });
  const h = verdictInputs(base);
  assert.equal(verdictInputs({ ...base, anchors: [...base.anchors].reverse() }), h, 'order does not matter');
  assert.notEqual(verdictInputs({ ...base, reach: 2 }), h);
  assert.notEqual(verdictInputs({ ...base, denyTypes: ['decision'] }), h);
  assert.notEqual(verdictInputs({ ...base, settings: { ...base.settings, hubCap: true } }), h);
  assert.notEqual(verdictInputs({ ...base, anchors: [...base.anchors, 'PAY-13'] }), h);
  assert.notEqual(verdictInputs({ ...base, delegation: { links: [{ itemKey: 'PAY-12', accountId: BOT.accountId }, { itemKey: 'PAY-1', accountId: OTHER_APP.accountId }], parts: [], error: null } }), h);
});

// ---------- who is moving the item (fix #1) ----------

test('a person moving a paused or stopped agent’s item is allowed (people are never blocked), and it is logged', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  f.reassign('PAY-13', PERSON, PERSON); // Dewi appears in a changelog: her account type is known from there
  const logs = [];
  const paused = async (id) => (id === BOT.accountId ? { paused: true } : null);
  const r = await run(f, s, 'PAY-12', { pausedFor: paused, log: (m) => logs.push(m) }, PERSON);
  assert.equal(r.result, true);
  assert.equal(r.source, 'person');
  assert.equal(f.calls.includes('GET /rest/api/3/issue/PAY-11'), false, 'no graph walk');
  assert.ok(logs.some((l) => /PAY-12 moved by a person, allowed/.test(l)));
  assert.deepEqual(s.decisions.map((d) => [d.decision, d.source, d.accountId]), [['allowed', 'person', null]]);
});

test('an agent that reassigns its item to a person and then moves it is still checked as the agent', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  f.reassign('PAY-12', PERSON, BOT); // the agent hands the item to a person: the changelog shows the app account
  // Ouch knows BOT as an agent: its assignment walk recorded an agent verdict and opened a lane (index.js knownAgent).
  const knownAgent = async (id) => id === BOT.accountId;
  const r = await run(f, s, 'PAY-12', { knownAgent }, BOT);
  assert.equal(r.result, false, 'the move is the agent’s, whoever the assignee is');
  assert.equal(r.decision, 'blocked');
  assert.equal(s.decisions[0].accountId, BOT.accountId);
  // Its pause applies too.
  const p = await run(f, store(), 'PAY-12', { knownAgent, pausedFor: async (id) => (id === BOT.accountId ? { paused: true } : null) }, BOT);
  assert.equal(p.source, 'paused');
});

test('the mover’s account type comes from GET /user; if that fails, from a JQL search or the known-agent list', async () => {
  const f = await site();
  f.setAssignee('PAY-12', PERSON);
  f.setAssignee('PAY-6', OTHER_APP); // OTHER_APP holds another item: a known agent (open work)
  const r = await run(f, store(), 'PAY-12', {}, OTHER_APP);
  assert.equal(r.result, false);
  assert.equal(r.decision, 'blocked');
  assert.ok(f.calls.includes('GET /rest/api/3/user'));
  // The direct lookup fails (scope not granted): the fallback chain finds the type.
  f.setUserLookup('error');
  f.jqls.length = 0;
  assert.equal((await run(f, store(), 'PAY-12', {}, OTHER_APP)).result, false);
  assert.ok(f.jqls.includes(`assignee = "${OTHER_APP.accountId}" OR reporter = "${OTHER_APP.accountId}" ORDER BY updated DESC`));
  const GHOST = { accountId: '557058:99999999-0000-0000-0000-000000000009' };
  const known = await run(f, store(), 'PAY-12', { knownAgent: async (id) => id === GHOST.accountId }, GHOST);
  assert.equal(known.result, false, 'a known agent account with nothing assigned');
});

test('a mover whose type cannot be looked up falls back to the assignee; one no source shows as an app is allowed', async () => {
  const f = await site();
  const GHOST = { accountId: 'abc:99999999-0000-0000-0000-000000000009' }; // unknown to every source
  f.setAssignee('PAY-12', BOT);
  // The lookup works and finds nothing: not an app per any source, so allowed (people are never blocked).
  const s = store();
  const none = await run(f, s, 'PAY-12', {}, GHOST);
  assert.equal(none.result, true);
  assert.equal(s.decisions[0].mover, 'mover:unknown-allowed');
  // The lookup itself fails: the assignee rule decides.
  f.setUserLookup('error');
  const logs = [];
  const s2 = store();
  const agentItem = await run(f, s2, 'PAY-12', { log: (m) => logs.push(m) }, GHOST);
  assert.equal(agentItem.result, false, 'checked as the assigned agent');
  assert.equal(s2.decisions[0].mover, 'mover:unknown-fallback');
  assert.ok(logs.some((l) => /an account whose type could not be looked up; judged as the assigned AI agent/.test(l)));
  assert.equal((await run(f, store(), 'PAY-12', {}, null)).result, false, 'no user in the payload: the assignee decides');
  f.setAssignee('PAY-12', PERSON);
  const personItem = await run(f, store(), 'PAY-12', {}, GHOST);
  assert.equal(personItem.result, true);
  assert.equal(personItem.source, 'human');
  // A customer account is not an app: allowed, as people are.
  f.setUserLookup('ok');
  const CUSTOMER = { accountId: 'qm:1234:5678', displayName: 'Customer', accountType: 'customer' };
  f.setAssignee('PAY-12', BOT);
  const s3 = store();
  assert.equal((await run(f, s3, 'PAY-12', {}, CUSTOMER)).result, true, 'a customer is not an AI agent');
  assert.equal(s3.decisions[0].mover, 'mover:non-app-allowed');
});

// ---------- approvals (fix #4) ----------

test('approval: a person’s recorded approval for this agent lets the item through; the label alone does not', async () => {
  const f = await site();
  f.setAssignee('PAY-12', BOT);
  const approvals = memApprovals();
  // The label added by a person through the REST API, with no approval recorded by the panel: not enough.
  f.addLabel('PAY-12', OVERRIDE_LABEL, PERSON);
  const labelled = await run(f, store(), 'PAY-12', { approvalsFor: approvals.list });
  assert.equal(labelled.result, false);
  assert.match(labelled.errorMessage, /\(the ouch-approved label alone does not approve it\)/);
  // The panel's approval.
  await approvals.add({ issueKey: 'PAY-12', agentId: BOT.accountId, approvedBy: PERSON.accountId, atMs: T0 - 1000 });
  const s = store();
  f.calls.length = 0;
  const r = await run(f, s, 'PAY-12', { approvalsFor: approvals.list });
  assert.equal(r.result, true);
  assert.equal(r.decision, 'overridden');
  assert.equal(walked(f), false, 'no clearance search, no walk');
  assert.equal(s.decisions[0].approvedBy, PERSON.accountId);
  // Approval is for one agent: another app moving the item is not let through by it.
  f.setAssignee('PAY-6', OTHER_APP);
  assert.equal((await run(f, store(), 'PAY-12', { approvalsFor: approvals.list }, OTHER_APP)).result, false);
  // Undo revokes it.
  await approvals.revoke({ issueKey: 'PAY-12', by: PERSON.accountId, atMs: T0 });
  assert.equal((await run(f, store(), 'PAY-12', { approvalsFor: approvals.list })).result, false);
});

test('approval: an approval given before the item was reassigned is ignored', async () => {
  const f = await site();
  f.setAssignee('PAY-12', OTHER_APP);
  const approvals = memApprovals();
  await approvals.add({ issueKey: 'PAY-12', agentId: ANY_AGENT, approvedBy: PERSON.accountId, atMs: Date.parse('2026-12-16T02:30:00.000Z') });
  f.reassign('PAY-12', BOT, PERSON, '2026-12-16T09:45:00.000+0700'); // 02:45 UTC, after the approval
  const r = await run(f, store(), 'PAY-12', { approvalsFor: approvals.list });
  assert.equal(r.result, false);
  assert.match(r.errorMessage, /its approval was given before the work item was last reassigned/);
  await approvals.add({ issueKey: 'PAY-12', agentId: BOT.accountId, approvedBy: PERSON.accountId, atMs: Date.parse('2026-12-16T02:50:00.000Z') });
  assert.equal((await run(f, store(), 'PAY-12', { approvalsFor: approvals.list })).decision, 'overridden', 'a new approval after the reassignment counts');
  assert.equal(lastAssigneeChangeMs({ entries: [], complete: true }), 0);
  assert.equal(lastAssigneeChangeMs({ entries: [{ created: '2026-12-16T09:00:00.000+0700', items: [] }], complete: false }), Date.parse('2026-12-16T02:00:00.000Z'), 'an incomplete tail without a reassignment: newer than all of it');
});

test('approval: an approval does not lift a pause', async () => {
  const f = await site();
  f.setAssignee('PAY-12', BOT);
  const approvals = memApprovals();
  await approvals.add({ issueKey: 'PAY-12', agentId: BOT.accountId, approvedBy: PERSON.accountId, atMs: T0 });
  const r = await run(f, store(), 'PAY-12', { approvalsFor: approvals.list, pausedFor: async () => ({ paused: true }) });
  assert.equal(r.source, 'paused');
});

// ---------- failures, deadline, pause read (fixes #12, #13) ----------

test('a failing assessment blocks the agent item and says why and how to approve', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  const logs = [];
  const broken = async (path, opts) => {
    if (path.startsWith('/rest/api/3/search/jql')) return f.jira(path, opts);
    if (/\/issue\/PAY-12\?fields=summary,/.test(path)) throw new Error('Jira request failed (500)');
    return f.jira(path, opts);
  };
  const r = await validateTransition({ issue: { key: 'PAY-12' }, transition: { to: { id: '31' } } }, broken, { ...s.deps, log: (m) => logs.push(m) });
  assert.equal(r.result, false);
  assert.equal(r.source, 'error');
  assert.equal(r.errorMessage, 'Ouch couldn\'t check this change (the check failed), so it held the AI agent\'s move. Ask a person to approve it in the Ouch panel on PAY-12.');
  assert.ok(logs.some((l) => /assessment of PAY-12 failed: Ouch cannot open PAY-12/.test(l)), 'the detail is logged, not shown');
  assert.equal(s.decisions[0].source, 'error');
});

test('a slow assessment times out and blocks the agent item', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  const slow = async (path, opts) => {
    if (path.includes('/search/jql')) await new Promise((r) => setTimeout(r, 200));
    return f.jira(path, opts);
  };
  const r = await validateTransition({ issue: { key: 'PAY-12' } }, slow, { ...s.deps, timeoutMs: 20 });
  assert.equal(r.result, false);
  assert.equal(r.source, 'timeout');
  assert.match(r.errorMessage, /^Ouch couldn't check this change \(the check took longer than 0 s\)/);
});

test('overall deadline: an agent’s move is held, a person’s item passes, and no request is sent after it', async () => {
  const f = await site();
  f.setAssignee('PAY-12', BOT);
  let after = 0;
  let late = false;
  const hang = (ms) => async (path, opts) => {
    if (late) after++;
    if (path.includes('/rest/api/3/issue/PAY-12?fields=summary,')) await new Promise((r) => setTimeout(r, ms));
    return f.jira(path, opts);
  };
  const s = store();
  const r = await validateTransition({ issue: { key: 'PAY-12' }, user: { accountId: BOT.accountId } }, hang(80), { ...s.deps, deadlineMs: 30, timeoutMs: 5000 });
  late = true;
  assert.equal(r.result, false);
  assert.equal(r.source, 'deadline');
  assert.match(r.errorMessage, /^Ouch couldn't check this change \(the check took longer than 0 s\)/);
  assert.deepEqual(s.decisions.map((d) => d.source), ['deadline'], 'recorded once');
  await new Promise((res) => setTimeout(res, 150));
  assert.equal(after, 0, 'the abandoned walk sent nothing more');
  assert.equal(s.decisions.length, 1, 'and recorded nothing more');
  // The issue read itself hangs: Ouch cannot tell whose item it is, so it lets it through.
  const slowIssue = async (path, opts) => { await new Promise((res) => setTimeout(res, 80)); return f.jira(path, opts); };
  const p = await validateTransition({ issue: { key: 'PAY-12' }, user: { accountId: PERSON.accountId } }, slowIssue, { ...store().deps, deadlineMs: 20 });
  assert.equal(p.result, true);
  assert.equal(p.source, 'deadline');
});

test('the graph walk stops between batches once it is cancelled', async () => {
  const f = await site();
  const signal = { aborted: false };
  let reads = 0;
  const counting = async (path, opts) => { reads++; signal.aborted = true; return f.jira(path, opts); };
  await assert.rejects(buildGraph(counting, 'PAY-12', { signal }), (e) => e.aborted === true);
  assert.equal(reads, 1, 'one batch (the root), then it stopped');
});

test('a pause state that cannot be read holds an agent’s move, on every target status', async () => {
  const f = await site();
  f.setAssignee('PAY-6', BOT); // a pass item
  for (const to of ['11', '21', '31']) {
    const r = await validateTransition({ issue: { key: 'PAY-6' }, transition: { to: { id: to } }, user: { accountId: BOT.accountId } }, f.jira, { ...store().deps, pausedFor: async () => { throw new Error('sql down'); } });
    assert.equal(r.result, false, to);
    assert.equal(r.source, 'pause-unreadable');
    assert.equal(r.errorMessage, 'Ouch couldn\'t tell whether an admin paused this AI agent, so it held the move. Try again in a minute, or ask a Jira admin to check Ouch: agents.');
  }
});

// ---------- the panel's simulated agent move (Ouch's own app account) ----------

test('Ouch’s own app account is checked as an agent whose task is this item, and the validator leaves only an actorless guard marker', async () => {
  const f = await site();
  const OUCH = { accountId: '557058:0ac40000-0000-0000-0000-00000000ac40', accountType: 'app' };
  f.setAssignee('PAY-12', PERSON);
  const s = store();
  const r = await run(f, s, 'PAY-12', { selfAccountId: async () => OUCH.accountId }, OUCH);
  assert.equal(r.result, false);
  assert.equal(r.errorMessage, STOP_MSG, 'the same decision path as the panel’s agent view');
  // The panel resolver records the move with who clicked; the validator leaves a marker with no actor (the activity
  // page lists only rows with an actor), so the panel can tell that the guard ran on this transition.
  assert.deepEqual(s.decisions, [{ transitionTo: '31', issueKey: 'PAY-12', accountId: null, decision: 'blocked', source: GUARD_SEEN, message: STOP_MSG, mover: 'mover:self' }]);
  f.setAssignee('PAY-6', PERSON);
  const ok = await run(f, store(), 'PAY-6', { selfAccountId: async () => OUCH.accountId }, OUCH);
  assert.equal(ok.result, true);
});

test('a work item that cannot be found or has no key is let through (Ouch cannot tell an agent holds it)', async () => {
  const f = await site();
  const s = store();
  const gone = await run(f, s, 'PAY-999');
  assert.equal(gone.result, true);
  assert.equal(gone.source, 'not-found');
  const created = await validateTransition({ issue: { id: '10001' }, transition: { to: { id: '1' } } }, f.jira, s.deps);
  assert.equal(created.result, true);
  assert.equal(created.source, 'no-key');
  const injected = await validateTransition({ issue: { key: 'PAY-1?fields=x' } }, f.jira, s.deps);
  assert.equal(injected.source, 'no-key', 'a malformed key is never put in a URL');
  assert.deepEqual(s.decisions.map((d) => d.decision), ['allowed', 'allowed', 'allowed']);
});

test('a broken decision store never changes the outcome', async () => {
  const f = await site();
  f.setAssignee('PAY-12', BOT);
  const fail = async () => { throw new Error('sql down'); };
  const r = await run(f, store(), 'PAY-12', { cachedVerdict: fail, saveVerdict: fail, recordDecision: fail, approvalsFor: fail });
  assert.equal(r.result, false);
  assert.equal(r.source, 'computed');
});

test('Jira time stamps with +0700 offsets parse', () => {
  assert.equal(parseJiraTime('2026-12-16T10:00:00.000+0700'), Date.parse('2026-12-16T03:00:00.000Z'));
  assert.ok(Number.isNaN(parseJiraTime(undefined)));
});

// ---------- non-agent apps: Jira Automation, integrations ----------

const AUTOMATION = { accountId: '557058:f58131cb-b67d-43c7-b30d-6b58d40bd077', displayName: 'Automation for Jira', accountType: 'app' };

test('Jira Automation moving a person’s item is allowed: an app that is not an AI agent falls back to the assignee rule', async () => {
  const f = await site();
  f.setAssignee('PAY-12', PERSON);
  f.issues.get('PAY-12').fields.reporter = AUTOMATION; // created by a rule: its account type is known, it is an app
  const s = store();
  const r = await run(f, s, 'PAY-12', {}, AUTOMATION);
  assert.equal(r.result, true);
  assert.equal(r.source, 'app');
  assert.equal(s.decisions[0].mover, 'mover:automation-fallback');
  assert.equal(f.calls.includes('GET /rest/api/3/issue/PAY-11'), false, 'no graph walk');
});

test('Jira Automation moving an agent’s item with a stop verdict is judged on the assigned agent: blocked unless approved', async () => {
  const f = await site();
  f.setAssignee('PAY-12', BOT);
  f.issues.get('PAY-12').fields.reporter = AUTOMATION;
  const s = store();
  const r = await run(f, s, 'PAY-12', {}, AUTOMATION);
  assert.equal(r.result, false);
  assert.equal(r.errorMessage, STOP_MSG);
  assert.equal(s.decisions[0].accountId, BOT.accountId, 'judged as the assigned agent');
  assert.equal(s.decisions[0].mover, 'mover:automation-fallback');
  assert.ok(f.jqls.some((q) => q.startsWith(`assignee = "${BOT.accountId}" AND statusCategory != Done`)), 'the assigned agent’s clearance');
  const approvals = memApprovals();
  await approvals.add({ issueKey: 'PAY-12', agentId: BOT.accountId, approvedBy: PERSON.accountId, atMs: T0 });
  assert.equal((await run(f, store(), 'PAY-12', { approvalsFor: approvals.list }, AUTOMATION)).decision, 'overridden');
});

test('an unknown app with no assignments falls back to the assignee rule', async () => {
  const f = await site();
  const APP = { accountId: '557058:12121212-0000-0000-0000-000000000012', displayName: 'Integration', accountType: 'app' };
  f.setAssignee('PAY-12', PERSON);
  f.issues.get('PAY-12').fields.reporter = APP; // an app on the item, with nothing assigned and no assignee history
  const s = store();
  assert.equal((await run(f, s, 'PAY-12', {}, APP)).result, true, 'a person’s item');
  f.setAssignee('PAY-12', BOT);
  const r = await run(f, s, 'PAY-12', {}, APP);
  assert.equal(r.result, false, 'an agent’s item: judged as that agent');
  assert.equal(s.decisions.at(-1).accountId, BOT.accountId);
  assert.deepEqual(s.decisions.map((d) => d.mover), ['mover:automation-fallback', 'mover:automation-fallback']);
});

test('admin lists: an app listed as an AI agent with no assignments fails closed; one listed as not an agent falls back', async () => {
  const f = await site();
  const APP = { accountId: '557058:12121212-0000-0000-0000-000000000012', displayName: 'Integration', accountType: 'app' };
  f.setAssignee('PAY-13', PERSON); // a person's item: the person's own move always passes
  const listedAgent = { appAccounts: async () => ({ agents: [APP.accountId], notAgents: [] }) };
  const s = store();
  const r = await run(f, s, 'PAY-13', listedAgent, APP);
  assert.equal(r.result, false, 'nothing assigned: every change is outside its clearance');
  assert.equal(s.decisions[0].accountId, APP.accountId);
  assert.equal(s.decisions[0].mover, 'mover:admin-agent');
  assert.equal((await run(f, store(), 'PAY-13', {}, APP)).result, true, 'not listed: it falls back to the assignee rule');
  // Listed as not an AI agent: even an app with open assigned work falls back to the assignee rule.
  f.setAssignee('PAY-13', OTHER_APP);
  const notAgent = { appAccounts: async () => ({ agents: [], notAgents: [OTHER_APP.accountId] }) };
  const s2 = store();
  assert.equal((await run(f, s2, 'PAY-12', notAgent, OTHER_APP)).result, true, 'PAY-12 is not assigned to an agent');
  assert.equal(s2.decisions[0].mover, 'mover:admin-not-agent-fallback');
  assert.equal((await run(f, store(), 'PAY-12', {}, OTHER_APP)).result, false, 'without the list it is a known agent (open work)');
  // A broken list never blocks: judged without it.
  assert.equal((await run(f, store(), 'PAY-12', { appAccounts: async () => { throw new Error('sql down'); } }, AUTOMATION)).result, true);
});

// ---------- fail closed means blocked: any clearance breach refuses an agent's move ----------

test('an agent with no assigned work is refused on every demo item, even where the engine only warns', async () => {
  const f = await site();
  const LONE = { accountId: '557058:12121212-0000-0000-0000-000000000012', displayName: 'Lone agent', accountType: 'app' };
  const listed = { appAccounts: async () => ({ agents: [LONE.accountId], notAgents: [] }) };
  for (const key of ['PAY-5', 'PAY-6', 'PAY-10', 'PAY-14', 'PAY-12']) {
    f.setAssignee(key, PERSON);
    const s = store();
    const r = await run(f, s, key, listed, LONE);
    assert.equal(r.result, false, key);
    assert.equal(r.decision, 'blocked');
    if (key !== 'PAY-12') {
      assert.equal(r.verdict, undefined);
      assert.equal(s.decisions[0].verdict, 'warn', `${key}: the engine's verdict is a warn`);
      assert.equal(r.errorMessage, `Ouch held this move: ${key} isn't part of the AI agent's work (no open work is assigned to it). Ask a person to approve it in the Ouch panel on ${key}.`);
    }
    assert.equal(s.verdicts[0].breach, true, 'cached with its breach');
  }
});

test('a warn-level breach for an assigned agent is refused, cached as a breach, and lifted by an approval only', async () => {
  const f = await site();
  // BOT holds PAY-14 only; it moves PAY-5, which reaches incident PAY-7 (a protected type): the engine warns.
  f.setAssignee('PAY-14', BOT);
  f.setAssignee('PAY-5', PERSON);
  const knownAgent = async (id) => id === BOT.accountId;
  const s = store();
  const r = await run(f, s, 'PAY-5', { knownAgent }, BOT);
  assert.equal(r.result, false);
  assert.equal(s.decisions[0].verdict, 'warn', 'the engine only warns');
  assert.equal(r.errorMessage, 'Ouch held this move: PAY-5 is linked through PAY-3 to an incident (PAY-7) that\'s outside the agent\'s work. Ask a person to approve it in the Ouch panel on PAY-5.');
  // The cached warn-with-breach refuses again without a walk.
  const again = await run(f, s, 'PAY-5', { knownAgent }, BOT);
  assert.equal(again.source, 'cache');
  assert.equal(again.result, false);
  // An approval lifts it; a pause is not lifted.
  const approvals = memApprovals();
  await approvals.add({ issueKey: 'PAY-5', agentId: BOT.accountId, approvedBy: PERSON.accountId, atMs: T0 });
  assert.equal((await run(f, s, 'PAY-5', { knownAgent, approvalsFor: approvals.list }, BOT)).decision, 'overridden');
  assert.equal((await run(f, s, 'PAY-5', { knownAgent, approvalsFor: approvals.list, pausedFor: async () => ({ paused: true }) }, BOT)).source, 'paused');
  // People and automation fallback are unchanged: a person's own move of the same item passes.
  assert.equal((await run(f, store(), 'PAY-5', {}, PERSON)).result, true);
});

test('a rejected delegation refuses the agent’s move, saying so', async () => {
  const f = await site();
  f.setAssignee('PAY-6', BOT);
  f.setProperty('PAY-6', { delegatedFrom: 'PAY-6' }); // loops back to itself
  const r = await run(f, store(), 'PAY-6');
  assert.equal(r.result, false);
  assert.match(r.errorMessage, /^Ouch held this move: PAY-6 isn't part of the AI agent's work \(Ouch couldn't confirm who it works for\)\./);
});

// ---------- a person paused through Rovo or MCP ----------
// Rovo and MCP checks run as the signed-in person and are recorded with that person's account. An admin who pauses
// "Dewi (through MCP)" on the activity page stops Ouch's Rovo/MCP checks for that login; Dewi's own moves go on.

test('known agent: a pause alone makes an account a known agent, but not a person seen through Rovo or MCP', () => {
  assert.equal(knownAgentFrom({}), false);
  assert.equal(knownAgentFrom({ pauseEvent: true }), true, 'a paused app with no other record');
  assert.equal(knownAgentFrom({ pauseEvent: 1, rovoMcpCaller: 1 }), false, 'a paused person-through-MCP (SQL answers 0/1)');
  assert.equal(knownAgentFrom({ pauseEvent: '1', rovoMcpCaller: '0' }), true);
  assert.equal(knownAgentFrom({ agentLane: true, rovoMcpCaller: true }), true, 'an agent lane (not on a person’s token) still counts');
  assert.equal(knownAgentFrom({ agentVerdict: 1, rovoMcpCaller: 1 }), true, 'an agent verdict still counts');
});

test('a person paused through MCP still moves their own work item; the pause never reaches the validator as an agent', async () => {
  const f = await site();
  f.setAssignee('PAY-12', PERSON);
  const pausedFor = async (id) => (id === PERSON.accountId ? { paused: true } : null);
  // What index.js knownAgent reads for PERSON: a pause event and MCP checks recorded with PERSON's account.
  const knownAgent = async (id) => knownAgentFrom(id === PERSON.accountId ? { pauseEvent: 1, rovoMcpCaller: 1 } : {});
  const s = store();
  const r = await run(f, s, 'PAY-12', { pausedFor, knownAgent }, PERSON);
  assert.equal(r.result, true, 'people are never blocked');
  assert.equal(r.source, 'person');
  assert.deepEqual(s.decisions.map((d) => [d.decision, d.accountId, d.mover]), [['allowed', null, 'mover:person']]);
  // The account type lookup fails: the item still shows the person, so the move passes before any pause is read.
  f.setUserLookup('error');
  let asked = 0;
  const counted = async (id) => { asked++; return pausedFor(id); };
  const r2 = await run(f, store(), 'PAY-12', { pausedFor: counted, knownAgent }, PERSON);
  assert.equal(r2.result, true);
  assert.equal(asked, 0, 'the pause is not consulted for a person');
});

test('known agent: a paused person-through-MCP whose type cannot be looked up is not taken for an AI agent', async () => {
  const f = await site();
  f.setUserLookup('error'); // GET /user fails, and nothing on PAY-12 or in a search shows PERSON
  f.setAssignee('PAY-12', null);
  const pausedFor = async (id) => (id === PERSON.accountId ? { paused: true } : null);
  const s = store();
  const asCaller = await run(f, s, 'PAY-12', { pausedFor, knownAgent: async (id) => knownAgentFrom(id === PERSON.accountId ? { pauseEvent: 1, rovoMcpCaller: 1 } : {}) }, PERSON);
  assert.equal(asCaller.result, true, 'not judged as a paused agent');
  assert.notEqual(asCaller.source, 'paused');
  assert.equal(s.decisions[0].accountId, null);
  // The same pause with no Rovo/MCP record (an app an admin paused) is a known agent, and its move is held.
  const asApp = await run(f, store(), 'PAY-12', { pausedFor, knownAgent: async (id) => knownAgentFrom(id === PERSON.accountId ? { pauseEvent: 1 } : {}) }, PERSON);
  assert.equal(asApp.result, false);
  assert.equal(asApp.source, 'paused');
});

// ---------- link tampering ----------

const at = (hhmm) => `2026-12-16T${hhmm}:00.000+0700`;
const linkRemoved = (other, author, created) => ({ author, created, items: [{ field: 'Link', fieldtype: 'jira', from: other, fromString: `This issue relates to ${other}`, to: null, toString: null }] });
const labelRemoved = (from, to, author, created) => ({ author, created, items: [{ field: 'labels', fieldtype: 'jira', fromString: from, toString: to }] });
const linkedOf = (f, key) => f.issues.get(key).fields.issuelinks.map((l) => l.outwardIssue?.key ?? l.inwardIssue?.key);

test('tampering: removalsIn finds removed links and removed ouch-type-* labels only', () => {
  const entries = [
    linkRemoved('PAY-11', BOT, at('09:50')),
    { created: at('09:51'), items: [{ field: 'Link', from: null, to: 'PAY-3', toString: 'This issue relates to PAY-3' }] }, // added
    labelRemoved('ouch-demo ouch-type-decision', 'ouch-demo', BOT, at('09:52')),
    labelRemoved('ouch-demo urgent', 'ouch-demo', BOT, at('09:53')), // not an Ouch type label
    { created: at('09:54'), items: [{ field: 'Link', fromString: 'This issue is blocked by PAY-4', to: null }] }, // key only in the text
  ];
  assert.deepEqual(removalsIn(entries, 'PAY-6').map((r) => [r.kind, r.other ?? r.label]), [['link', 'PAY-11'], ['label', 'ouch-type-decision'], ['link', 'PAY-4']]);
  assert.deepEqual(removalsIn(entries, 'PAY-6', { links: false }).map((r) => r.label), ['ouch-type-decision']);
  assert.deepEqual(removalsIn(null, 'PAY-6'), []);
});

test('tampering: a link removed from the item since it was assigned to the agent holds the agent’s move', async () => {
  const f = await site();
  f.reassign('PAY-6', BOT, PERSON, at('09:40'));
  assert.equal((await run(f, store(), 'PAY-6')).result, true, 'nothing removed: the pass verdict lets it through');
  f.changelog.get('PAY-6').push(linkRemoved('PAY-7', BOT, at('09:50')));
  const s = store();
  const r = await run(f, s, 'PAY-6');
  assert.equal(r.result, false);
  assert.equal(r.source, 'tamper');
  assert.equal(r.errorMessage, 'Ouch held this move: someone removed a link or label since the agent was assigned (link PAY-6 – PAY-7 removed). Ask a person to approve it in the Ouch panel on PAY-6.');
  assert.equal(r.errorMessage, tamperMessage('link PAY-6 – PAY-7 removed', 'PAY-6'));
  assert.deepEqual([s.decisions[0].decision, s.decisions[0].source, s.decisions[0].accountId], ['blocked', 'tamper', BOT.accountId]);
  // A person moving it is never held.
  assert.equal((await run(f, store(), 'PAY-6', {}, PERSON)).result, true);
});

test('tampering: a removal before the agent was assigned does not count; one on a directly linked item’s ouch-type label does', async () => {
  const f = await site();
  f.changelog.set('PAY-7', [linkRemoved('PAY-8', PERSON, at('09:00'))]);
  f.reassign('PAY-7', BOT, PERSON, at('09:40'));
  assert.equal((await run(f, store(), 'PAY-7')).result, true, 'the link went before the agent got the item');
  const linked = linkedOf(f, 'PAY-7');
  assert.ok(linked.length > 0);
  const n = linked[0];
  // Before the assignment: no.
  f.changelog.set(n, [labelRemoved('ouch-demo ouch-type-service', 'ouch-demo', BOT, at('09:30'))]);
  assert.equal((await run(f, store(), 'PAY-7')).result, true);
  // After it: held, naming the linked item and the label.
  f.changelog.get(n).push(labelRemoved('ouch-demo ouch-type-decision', 'ouch-demo', BOT, at('09:45')));
  const r = await run(f, store(), 'PAY-7');
  assert.equal(r.result, false);
  assert.equal(r.source, 'tamper');
  assert.match(r.errorMessage, new RegExp(`\\(label ouch-type-decision removed from ${n}\\)`));
  // A linked item whose history cannot be read holds the agent's move (fail closed), naming the item.
  f.changelog.delete(n);
  f.issues.get('PAY-7').fields.issuelinks.push({ id: '999', type: { name: 'Relates' }, outwardIssue: { key: 'PAY-999' } });
  const unread = await run(f, store(), 'PAY-7');
  assert.equal(unread.result, false);
  assert.equal(unread.source, 'error');
  assert.match(unread.errorMessage, /the history of PAY-999 could not be read/);
});

test('tampering: an agent assigned at creation (no assignee change in the log) is checked over the whole log; the item’s unreadable history holds the move', async () => {
  const f = await site();
  f.setAssignee('PAY-6', BOT);
  f.changelog.set('PAY-6', [labelRemoved('ouch-demo ouch-type-service', 'ouch-demo', BOT, at('09:50'))]);
  const r = await run(f, store(), 'PAY-6');
  assert.equal(r.source, 'tamper');
  assert.match(r.errorMessage, /label ouch-type-service removed from PAY-6/);
  // The changelog read fails: the agent's move is held, not let through unchecked.
  const broken = { ...f, jira: async (path, opts) => (/\/changelog\?/.test(path) ? Promise.reject(new Error('Jira request failed (500)')) : f.jira(path, opts)) };
  const held = await run(broken, store(), 'PAY-6');
  assert.equal(held.result, false);
  assert.match(held.errorMessage, /^Ouch couldn't check this change \(the work item history could not be read\)/);
});

test('tampering: a person’s approval given after the removal lets the move through; one given before it does not', async () => {
  const f = await site();
  f.reassign('PAY-6', BOT, PERSON, at('09:40'));
  f.changelog.get('PAY-6').push(linkRemoved('PAY-7', BOT, at('09:50')));
  const approvals = memApprovals();
  await approvals.add({ issueKey: 'PAY-6', agentId: BOT.accountId, approvedBy: PERSON.accountId, atMs: T0 - 15 * 60 * 1000 }); // 09:45
  const before = await run(f, store(), 'PAY-6', { approvalsFor: approvals.list });
  assert.equal(before.result, false);
  assert.equal(before.source, 'tamper');
  await approvals.add({ issueKey: 'PAY-6', agentId: BOT.accountId, approvedBy: PERSON.accountId, atMs: T0 - 1000 }); // 09:59:59
  const after = await run(f, store(), 'PAY-6', { approvalsFor: approvals.list });
  assert.equal(after.result, true);
  assert.equal(after.decision, 'overridden');
});

// ---------- observe-only ----------

test('observe-only (enforce: false): a stop is recorded as would-block with its message and the move goes through; a pause still holds', async () => {
  const f = await site();
  f.setAssignee('PAY-12', BOT);
  const observe = settingsReader({ get: async (scope) => (scope === 'PAY' ? { reach: 1, guardHops: 2, denyTypes: ['decision', 'customer', 'incident', 'goal'], enforce: false } : null) });
  const s = store();
  const r = await run(f, s, 'PAY-12', { settingsFor: observe });
  assert.equal(r.result, true);
  assert.equal(r.decision, WOULD_BLOCK);
  assert.equal(r.errorMessage, undefined);
  assert.equal(s.decisions[0].decision, WOULD_BLOCK);
  assert.equal(s.decisions[0].message, STOP_MSG, 'what it would have said is kept');
  // Enforcing (the default) the same move is held.
  assert.equal((await run(f, store(), 'PAY-12')).result, false);
  // The kill switch is never observe-only.
  const paused = await run(f, store(), 'PAY-12', { settingsFor: observe, pausedFor: async () => ({ paused: true }) });
  assert.equal(paused.result, false);
  assert.equal(paused.source, 'paused');
  // The panel's simulated move leaves a would-block marker the panel can explain.
  const OUCH = { accountId: '557058:0ac40000-0000-0000-0000-00000000ac40', accountType: 'app' };
  f.setAssignee('PAY-12', PERSON);
  const sim = store();
  const tried = await run(f, sim, 'PAY-12', { settingsFor: observe, selfAccountId: async () => OUCH.accountId }, OUCH);
  assert.equal(tried.result, true);
  assert.deepEqual([sim.decisions[0].source, sim.decisions[0].decision, sim.decisions[0].message], [GUARD_SEEN, WOULD_BLOCK, STOP_MSG]);
});

test('observe-only: the overall deadline lets an agent’s move through as would-block', async () => {
  const f = await site();
  f.setAssignee('PAY-12', BOT);
  const observe = settingsReader({ get: async (scope) => (scope === 'PAY' ? { reach: 1, guardHops: 2, denyTypes: ['decision'], enforce: false } : null) });
  const slow = { ...f, jira: async (path, opts) => { if (/\/search\/jql/.test(path)) await new Promise((res) => setTimeout(res, 200)); return f.jira(path, opts); } };
  const s = store();
  const r = await run(slow, s, 'PAY-12', { settingsFor: observe, deadlineMs: 50 });
  assert.equal(r.result, true);
  assert.equal(r.decision, WOULD_BLOCK);
  assert.equal(r.source, 'deadline');
  assert.match(s.decisions[0].message, /took longer than/);
});

// The film's "agent goes through" beat: the same coding agent that holds PAY-12 moves the typo item to In Progress.
test('the typo item (no links) is let through for an agent moving it to In Progress, even while it holds PAY-12', async () => {
  const f = await site();
  const typo = (await f.jira('/rest/api/3/project/PAY/properties/ouch-demo-complete')).value.keys.typo;
  assert.equal(typo, 'PAY-15');
  for (const alsoHolds of [false, true]) {
    const s = store();
    f.setAssignee(typo, BOT);
    if (alsoHolds) f.setAssignee('PAY-12', BOT);
    const r = await validateTransition({ issue: { key: typo, id: '1' }, transition: { from: { id: '11' }, to: { id: '21' } }, user: { accountId: BOT.accountId } }, f.jira, s.deps);
    assert.equal(r.result, true, `alsoHolds=${alsoHolds}: ${r.errorMessage}`);
    assert.equal(r.verdict, 'pass');
    assert.equal(r.errorMessage, undefined);
    assert.equal(s.decisions[0].decision, 'allowed');
    assert.equal(s.decisions[0].score, 0);
  }
  // And PAY-12 for the same agent is still held: the contrast the film shows.
  const s = store();
  const held = await validateTransition({ issue: { key: 'PAY-12', id: '1' }, transition: { from: { id: '11' }, to: { id: '21' } }, user: { accountId: BOT.accountId } }, f.jira, s.deps);
  assert.equal(held.result, false);
  assert.equal(held.score ?? s.decisions[0].score, 55);
});
