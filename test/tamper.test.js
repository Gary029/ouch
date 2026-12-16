// The tamper rule (validator.js): the assignment snapshot of what an agent's item reached, compared at move time;
// the changelog fallback without a snapshot; one approval rule shared by the validator, Rovo/MCP and the panel;
// the guard marker on every path of Ouch's own account; the panel never moves an item back on an unsure marker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeJira } from './fakeJira.js';
import { seedDemo } from '../forge/src/seed.js';
import {
  validateTransition, approvalInForce, reachCut, GRAPH_LIMITS, graphUnsureMessage, snapshotInForce, tamperingSince, cutMessage, CUT_REASON, GUARD_SEEN, MAX_LINKED_LOGS,
} from '../forge/src/validator.js';
import { runAssessment, checkChangeVia, summary, approvalFor, walkWorthy, protectedReach, reachOf, stillReached } from '../forge/src/assessment.js';
import { tryAgentMove, approval, PANEL_MODULE } from '../forge/src/panelActions.js';
import { memApprovals } from './memStores.js';

const BOT = { accountId: '557058:0d1e2f3a-aaaa-bbbb-cccc-1234567890ab', displayName: 'Coding agent', accountType: 'app' };
const PERSON = { accountId: '712020:11111111-2222-3333-4444-555555555555', displayName: 'Dewi', accountType: 'atlassian' };
const OUCH = { accountId: '557058:0ac40000-0000-0000-0000-00000000ac40', accountType: 'app' };
const T0 = Date.parse('2026-12-16T03:00:00.000Z'); // 10:00 +07:00
const at = (hhmm) => `2026-12-16T${hhmm}:00.000+0700`;
const ms = (hhmm) => Date.parse(`2026-12-16T${hhmm}:00.000+07:00`);

/** The seeded demo with `updated` stamps and a paged changelog endpoint, as the validator reads them. */
async function site() {
  const f = fakeJira({});
  await seedDemo(f.jira, {});
  const changelog = new Map();
  for (const i of f.issues.values()) i.fields.updated = at('09:00');
  const jira = async (path, opts = {}) => {
    const m = /^\/rest\/api\/3\/issue\/([\w-]+)\/changelog\?startAt=(\d+)&maxResults=(\d+)$/.exec(path);
    if (m) {
      if (!f.issues.has(m[1])) throw new Error('Jira request failed (404)');
      const all = changelog.get(m[1]) || [];
      const start = Number(m[2]);
      return { startAt: start, total: all.length, values: all.slice(start, start + Number(m[3])) };
    }
    return f.jira(path, opts);
  };
  const log = (key, entry) => changelog.set(key, [...(changelog.get(key) || []), entry]);
  const reassign = (key, to, author, created) => {
    const fields = f.issues.get(key).fields;
    log(key, { author, created, items: [{ field: 'assignee', from: fields.assignee?.accountId ?? null, to: to?.accountId ?? null }] });
    fields.assignee = to;
  };
  let linkId = 900;
  const link = (a, b) => {
    const id = String(++linkId);
    f.issues.get(a).fields.issuelinks.push({ id, type: { name: 'Relates' }, outwardIssue: { key: b } });
    f.issues.get(b).fields.issuelinks.push({ id, type: { name: 'Relates' }, inwardIssue: { key: a } });
  };
  // Removes the link between a and b on both items, without a changelog entry (what the snapshot rule must catch).
  const unlink = (a, b) => {
    f.issues.get(a).fields.issuelinks = f.issues.get(a).fields.issuelinks.filter((l) => (l.outwardIssue ?? l.inwardIssue)?.key !== b);
    f.issues.get(b).fields.issuelinks = f.issues.get(b).fields.issuelinks.filter((l) => (l.outwardIssue ?? l.inwardIssue)?.key !== a);
  };
  return { ...f, jira, changelog, log, reassign, link, unlink };
}

/** What the walker stores at assignment: the protected reach of the agent's walk (agent_verdicts via 'assign'). */
async function snapshotOf(f, key, agent, atMs) {
  return { atMs, reach: (await reachOf(f.jira, key, { guardHops: 2 })).reach };
}

function deps({ snapshots = new Map(), extra = {} } = {}) {
  const decisions = [];
  return {
    decisions,
    deps: {
      now: () => T0,
      recordDecision: async (d) => { decisions.push(d); },
      assignmentSnapshot: async ({ issueKey, accountId }) => snapshots.get(`${issueKey}|${accountId}`) ?? null,
      log: () => {},
      ...extra,
    },
  };
}
const move = (f, d, key, user = BOT, more = {}) => validateTransition({ issue: { key }, transition: { from: { id: '11' }, to: { id: '21' } }, user: { accountId: user.accountId } }, f.jira, { ...d.deps, ...more });

// ---------- the snapshot rule ----------

test('snapshot: protectedReach lists protected items reached by the engine or within the guard hops, keys only', async () => {
  const f = await site();
  const g = await runAssessment(f.jira, 'PAY-12', { actor: { kind: 'human', why: 't' } });
  assert.deepEqual(g.extras.reach, protectedReach(g.graph, g.result, 'PAY-12', { guardHops: 2 }));
  assert.ok(g.extras.reach.includes('PAY-11'), 'the decision next to PAY-12');
  assert.ok(g.extras.reach.every((k) => /^PAY-\d+$/.test(k) && k !== 'PAY-12'));
  // The snapshot (reachOf) and the validator's walk (runAssessment on GRAPH_LIMITS) list the same items.
  for (const key of ['PAY-1', 'PAY-2', 'PAY-3', 'PAY-6', 'PAY-12', 'PAY-13']) {
    const v = await runAssessment(f.jira, key, { actor: { kind: 'human', why: 't' }, graphLimits: GRAPH_LIMITS });
    assert.deepEqual((await reachOf(f.jira, key)).reach, v.extras.reach, key);
  }
  assert.deepEqual(reachCut({ reach: ['PAY-10', 'PAY-11'] }, ['PAY-11']), ['PAY-10']);
  assert.deepEqual(reachCut(null, []), []);
});

test('snapshot: a 2-hop link removed since the assignment holds the move, though the item’s own history shows nothing', async () => {
  const f = await site();
  // PAY-6 (service) – PAY-14 (page) – PAY-10 (goal): the goal is 2 hops away.
  f.link('PAY-6', 'PAY-14');
  f.link('PAY-14', 'PAY-10');
  f.reassign('PAY-6', BOT, PERSON, at('09:40'));
  const snap = await snapshotOf(f, 'PAY-6', BOT, ms('09:41'));
  assert.ok(snap.reach.includes('PAY-10'));
  assert.equal((await move(f, deps({ snapshots: new Map([['PAY-6|' + BOT.accountId, snap]]) }), 'PAY-6')).result, false, 'the goal within the guard hops is outside the agent’s clearance');
  // Someone cuts PAY-14 – PAY-10 (on PAY-14, not on PAY-6).
  f.unlink('PAY-14', 'PAY-10');
  const d = deps({ snapshots: new Map([['PAY-6|' + BOT.accountId, snap]]) });
  const r = await move(f, d, 'PAY-6');
  assert.equal(r.result, false);
  assert.equal(r.source, 'tamper');
  const gone = snap.reach.filter((k) => k === 'PAY-10' || k === 'PAY-8'); // the goal, and what PAY-14 reached through it
  assert.ok(gone.includes('PAY-10'));
  assert.equal(r.errorMessage, cutMessage(reachCut(snap, (await snapshotOf(f, 'PAY-6', BOT, 0)).reach), 'PAY-6'));
  assert.match(r.errorMessage, new RegExp(`^${CUT_REASON}: (PAY-\\d+, )*PAY-10(, PAY-\\d+)*\\. If someone removed it on purpose, ask a person to approve it in the Ouch panel on PAY-6\\.$`));
  assert.deepEqual([d.decisions[0].decision, d.decisions[0].source], ['blocked', 'tamper']);
  // Without a snapshot the changelog fallback sees nothing here (the cut is not in PAY-6's or its links' history).
  const none = await move(f, deps(), 'PAY-6');
  assert.equal(none.result, true);
});

test('snapshot: a parent taken away and a builtOn property edited away hold the move too', async () => {
  const f = await site();
  f.reassign('PAY-6', BOT, PERSON, at('09:40'));
  // Parent: PAY-6 is a subtask of the goal PAY-10.
  f.issues.get('PAY-6').fields.parent = { key: 'PAY-10' };
  f.issues.get('PAY-10').fields.subtasks = [{ key: 'PAY-6' }];
  const snap = await snapshotOf(f, 'PAY-6', BOT, ms('09:41'));
  assert.ok(snap.reach.includes('PAY-10'));
  delete f.issues.get('PAY-6').fields.parent;
  f.issues.get('PAY-10').fields.subtasks = [];
  const snaps = new Map([['PAY-6|' + BOT.accountId, snap]]);
  const r = await move(f, deps({ snapshots: snaps }), 'PAY-6');
  assert.equal(r.source, 'tamper');
  assert.match(r.errorMessage, /no longer linked: PAY-10\./);
  // builtOn: the "ouch" property links PAY-6 to the goal; a property edit leaves no changelog entry at all.
  f.setProperty('PAY-6', { builtOn: { key: 'PAY-10', version: 1 } });
  snaps.set('PAY-6|' + BOT.accountId, await snapshotOf(f, 'PAY-6', BOT, ms('09:41')));
  assert.ok(snaps.get('PAY-6|' + BOT.accountId).reach.includes('PAY-10'));
  f.setProperty('PAY-6', { builtOn: null });
  const b = await move(f, deps({ snapshots: snaps }), 'PAY-6');
  assert.equal(b.result, false);
  assert.equal(b.source, 'tamper');
  assert.equal((await move(f, deps(), 'PAY-6')).result, true, 'the changelog fallback could not have seen it');
});

test('snapshot: nothing cut lets a pass through; a person’s approval after the snapshot lets a cut through, one before it does not', async () => {
  const f = await site();
  f.link('PAY-6', 'PAY-14');
  f.link('PAY-14', 'PAY-10');
  f.reassign('PAY-6', BOT, PERSON, at('09:40'));
  const snap = await snapshotOf(f, 'PAY-6', BOT, ms('09:41'));
  const snaps = new Map([['PAY-6|' + BOT.accountId, snap]]);
  f.unlink('PAY-14', 'PAY-10');
  const approvals = memApprovals();
  // After the reassignment but before the snapshot: does not count.
  await approvals.add({ issueKey: 'PAY-6', agentId: BOT.accountId, approvedBy: PERSON.accountId, atMs: ms('09:40') + 30_000 });
  const before = await move(f, deps({ snapshots: snaps }), 'PAY-6', BOT, { approvalsFor: approvals.list });
  assert.equal(before.source, 'tamper');
  await approvals.add({ issueKey: 'PAY-6', agentId: BOT.accountId, approvedBy: PERSON.accountId, atMs: ms('09:50') });
  const after = await move(f, deps({ snapshots: snaps }), 'PAY-6', BOT, { approvalsFor: approvals.list });
  assert.equal(after.result, true);
  assert.equal(after.decision, 'overridden');
  // The same rule, as Rovo/MCP and the panel read it.
  const list = await approvals.list('PAY-6');
  let tail;
  const readChangelog = async () => (tail ??= { entries: f.changelog.get('PAY-6'), complete: true });
  assert.ok((await approvalInForce(f.jira, 'PAY-6', { list, agentIds: [BOT.accountId], snapshot: snap, readChangelog, fields: {} })).approval);
  assert.equal((await approvalInForce(f.jira, 'PAY-6', { list: list.slice(1), agentIds: [BOT.accountId], snapshot: snap, readChangelog, fields: {} })).approval, null);
  // Nothing cut: a pass goes through with the snapshot.
  f.link('PAY-14', 'PAY-10');
  f.unlink('PAY-6', 'PAY-14');
  f.reassign('PAY-6', BOT, PERSON, at('09:42'));
  const clean = await snapshotOf(f, 'PAY-6', BOT, ms('09:43'));
  assert.equal((await move(f, deps({ snapshots: new Map([['PAY-6|' + BOT.accountId, clean]]) }), 'PAY-6')).result, true);
});

test('snapshot: unreadable holds the move; one older than the agent’s latest assignment falls back to the changelog', async () => {
  const f = await site();
  f.reassign('PAY-6', BOT, PERSON, at('09:40'));
  const r = await move(f, deps({ extra: { assignmentSnapshot: async () => { throw new Error('sql down'); } } }), 'PAY-6');
  assert.equal(r.result, false);
  assert.match(r.errorMessage, /the agent’s assignment record could not be read/);
  // A snapshot from an earlier assignment (09:00) that listed PAY-10: the latest assignment (09:40) has none.
  const stale = { atMs: ms('09:00'), reach: ['PAY-10'] };
  assert.equal(snapshotInForce(stale, { entries: f.changelog.get('PAY-6') }, BOT.accountId), null);
  assert.equal((await move(f, deps({ snapshots: new Map([['PAY-6|' + BOT.accountId, stale]]) }), 'PAY-6')).result, true);
});

// ---------- the no-snapshot fallback ----------

test('fallback: an incomplete changelog that does not show the assignment is not clean: held', async () => {
  const f = await site();
  f.setAssignee('PAY-6', BOT);
  for (let i = 0; i < 120; i++) f.log('PAY-6', { author: PERSON, created: at('09:30'), items: [{ field: 'summary', fromString: 'a', toString: 'b' }] });
  const r = await move(f, deps(), 'PAY-6');
  assert.equal(r.result, false);
  assert.match(r.errorMessage, /could not be read in full: the work item history is longer than Ouch can read/);
  // The same window with the assignment in it is clean.
  f.reassign('PAY-6', BOT, PERSON, at('09:40'));
  assert.equal((await move(f, deps(), 'PAY-6')).result, true);
});

test('fallback: an agent that held the item from creation and unassigned itself is checked over the whole log', async () => {
  const f = await site();
  f.log('PAY-6', { author: BOT, created: at('09:30'), items: [{ field: 'Link', from: 'PAY-10', fromString: 'This issue relates to PAY-10', to: null, toString: null }] });
  f.log('PAY-6', { author: BOT, created: at('09:35'), items: [{ field: 'assignee', from: BOT.accountId, to: null }] });
  f.setAssignee('PAY-6', null);
  // The agent still holds PAY-14, linked to PAY-6: PAY-6 is inside its clearance and its verdict passes, so only the
  // tamper rule can hold the move.
  f.link('PAY-6', 'PAY-14');
  f.setAssignee('PAY-14', BOT);
  f.log('PAY-14', { author: PERSON, created: at('09:00'), items: [{ field: 'assignee', from: null, to: BOT.accountId }] });
  f.log('PAY-5', { author: PERSON, created: at('08:00'), items: [{ field: 'summary', fromString: 'a', toString: 'b' }] });
  assert.deepEqual(await tamperingSince(f.jira, 'PAY-6', { fields: f.issues.get('PAY-6').fields, agent: BOT.accountId, readChangelog: async () => ({ entries: f.changelog.get('PAY-6'), complete: true }) }).then((x) => [x.kind, x.other]), ['link', 'PAY-10']);
  const r = await move(f, deps(), 'PAY-6');
  assert.equal(r.result, false);
  assert.equal(r.source, 'tamper');
  assert.match(r.errorMessage, /link PAY-6 – PAY-10 removed/);
});

test('fallback: a parent removed in the changelog holds the move', async () => {
  const f = await site();
  f.reassign('PAY-6', BOT, PERSON, at('09:40'));
  f.log('PAY-6', { author: BOT, created: at('09:45'), items: [{ field: 'IssueParentAssociation', from: '10010', fromString: 'PAY-10', to: null, toString: null }] });
  const r = await move(f, deps(), 'PAY-6');
  assert.equal(r.source, 'tamper');
  assert.match(r.errorMessage, /parent PAY-10 removed from PAY-6/);
});

const tamperOn = (f, key, fields, { complete = true } = {}) => tamperingSince(f.jira, key, { fields, agent: BOT.accountId, readChangelog: async () => ({ entries: f.changelog.get(key) || [], complete }) });
const linksTo = (keys) => ({ assignee: BOT, issuelinks: keys.map((k, i) => ({ id: `l${i}`, type: { name: 'Relates' }, outwardIssue: { key: k } })) });

test('fallback: on a linked item only removals that touch a protected item or this item count', async () => {
  const f = await site();
  f.reassign('PAY-6', BOT, PERSON, at('09:40'));
  // PAY-3 (a service) lost its link to PAY-14 (a page): neither is protected, and it is not PAY-6.
  f.log('PAY-3', { author: PERSON, created: at('09:45'), items: [{ field: 'Link', from: 'PAY-14', fromString: 'relates to PAY-14', to: null, toString: null }] });
  assert.equal(await tamperOn(f, 'PAY-6', linksTo(['PAY-3'])), null);
  // PAY-3 lost its link to PAY-7 (an incident): counts.
  f.log('PAY-3', { author: PERSON, created: at('09:46'), items: [{ field: 'Link', from: 'PAY-7', fromString: 'relates to PAY-7', to: null, toString: null }] });
  assert.deepEqual(await tamperOn(f, 'PAY-6', linksTo(['PAY-3'])).then((x) => [x.item, x.other]), ['PAY-3', 'PAY-7']);
});

test('fallback: more linked items than Ouch reads holds only when one it did not read is protected', async () => {
  const f = await site();
  f.reassign('PAY-6', BOT, PERSON, at('09:40'));
  const ten = ['PAY-1', 'PAY-2', 'PAY-3', 'PAY-4', 'PAY-5', 'PAY-7', 'PAY-8', 'PAY-9', 'PAY-11', 'PAY-12'];
  assert.equal(ten.length, MAX_LINKED_LOGS);
  assert.equal(await tamperOn(f, 'PAY-6', linksTo([...ten, 'PAY-14'])), null, 'the 11th is a page: nothing to fear');
  await assert.rejects(tamperOn(f, 'PAY-6', linksTo([...ten, 'PAY-10'])), /linked to more than 10 work items, and one Ouch did not check is protected/);
});

test('fallback: an agent that never held the item is clean even when the history is longer than Ouch reads', async () => {
  const f = await site();
  for (let i = 0; i < 3; i++) f.log('PAY-6', { author: PERSON, created: at('09:30'), items: [{ field: 'summary' }] });
  assert.equal(await tamperOn(f, 'PAY-6', { assignee: PERSON, issuelinks: [] }, { complete: false }), null);
  await assert.rejects(tamperOn(f, 'PAY-6', { assignee: BOT, issuelinks: [] }, { complete: false }), /longer than Ouch can read/);
});

// ---------- Rovo/MCP: the same rules, mayProceed never true where the validator holds ----------

test('Rovo/MCP: a cut since the snapshot stops the agent; the approval rule is the validator’s (snapshot included)', async () => {
  const f = await site();
  f.setCurrentUser(PERSON.accountId);
  f.reassign('PAY-6', PERSON, BOT, at('09:40'));
  const base = await checkChangeVia(f.jira, { issueKey: 'PAY-6', taskKey: 'PAY-6' }, 'mcp', { callerId: PERSON.accountId });
  assert.equal(summary(base).decision.mayProceed, true, 'a pass with nothing cut');
  const snap = { atMs: ms('09:41'), reach: ['PAY-10'] };
  const snapshotFor = async ({ issueKey, accountId }) => (issueKey === 'PAY-6' && accountId === PERSON.accountId ? snap : null);
  const cut = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-6', taskKey: 'PAY-6' }, 'mcp', { callerId: PERSON.accountId, snapshotFor }));
  assert.equal(cut.decision.word, 'stop');
  assert.equal(cut.decision.mayProceed, false);
  assert.match(cut.decision.nextStep, /no longer linked: PAY-10\./);
  assert.deepEqual(cut.tamper, { cut: { count: 1, keys: ['PAY-10'] } });
  // A cut item the caller cannot open is counted, never named.
  const hiding = async (path, opts) => (/\/issue\/PAY-10\?/.test(path) ? Promise.reject(new Error('Jira request failed (404)')) : f.jira(path, opts));
  const hidden = summary(await checkChangeVia(hiding, { issueKey: 'PAY-6', taskKey: 'PAY-6' }, 'mcp', { callerId: PERSON.accountId, snapshotFor, appClient: f.jira }));
  assert.deepEqual(hidden.tamper, { cut: { count: 1, keys: [] } });
  assert.match(hidden.decision.nextStep, /no longer linked: 1 work item you cannot open\./);
  assert.doesNotMatch(JSON.stringify(hidden.decision), /PAY-10/);
  // An approval between the reassignment and the snapshot: not honoured (as in the validator); after it: honoured.
  const rows = [{ agentId: PERSON.accountId, approvedBy: 'someone', atMs: ms('09:40') + 30_000, revokedAtMs: null }];
  assert.equal(await approvalFor(f.jira, 'PAY-6', { agentIds: [PERSON.accountId], approvalsFor: async () => rows, snapshotFor }), null);
  const later = [{ ...rows[0], atMs: ms('09:50') }];
  const ok = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-6', taskKey: 'PAY-6' }, 'mcp', { callerId: PERSON.accountId, snapshotFor, approvalsFor: async () => later }));
  assert.equal(ok.decision.mayProceed, true);
  assert.equal(ok.decision.nextStep, 'A person approved this; you may proceed.');
  // A snapshot that cannot be read: no approval, and the agent is stopped (history not readable).
  const broken = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-6', taskKey: 'PAY-6' }, 'mcp', { callerId: PERSON.accountId, snapshotFor: async () => { throw new Error('sql down'); }, approvalsFor: async () => later }));
  assert.equal(broken.approval, null);
  assert.equal(broken.decision.mayProceed, false);
});

test('the panel’s approval status uses the same rule: an approval older than the snapshot is not shown as in force', async () => {
  const f = await site();
  f.reassign('PAY-6', BOT, PERSON, at('09:40'));
  const approvals = memApprovals();
  await approvals.add({ issueKey: 'PAY-6', agentId: BOT.accountId, approvedBy: PERSON.accountId, atMs: ms('09:40') + 30_000 });
  const ctx = { moduleKey: PANEL_MODULE, extension: { issue: { key: 'PAY-6' } }, accountId: PERSON.accountId };
  const status = (snapshotFor) => approval({ payload: { action: 'status' }, context: ctx }, f.jira, { approvals, snapshotFor });
  assert.equal((await status(null)).approved, true, 'newer than the reassignment');
  assert.equal((await status(async () => ({ atMs: ms('09:41'), reach: [] }))).approved, false, 'older than the snapshot');
});

// ---------- the guard marker and the panel's move back ----------

test('guard marker: Ouch’s own move leaves it on every path, also when the item cannot be read; an unreadable self id leaves it too', async () => {
  const f = await site();
  const d = deps();
  const r = await move(f, d, 'PAY-999', OUCH, { selfAccountId: async () => OUCH.accountId });
  assert.equal(r.result, true);
  assert.deepEqual(d.decisions.map((x) => [x.source, x.accountId, x.transitionTo]), [[GUARD_SEEN, null, '21']]);
  // selfAccountId fails: an app mover not known as an agent falls back to the assignee rule (as Jira Automation),
  // and the marker is left as well.
  const e = deps();
  f.setAssignee('PAY-12', PERSON);
  const passed = await move(f, e, 'PAY-12', OUCH, { selfAccountId: async () => { throw new Error('myself failed'); } });
  assert.equal(passed.result, true);
  assert.deepEqual(e.decisions.map((x) => [x.source, x.accountId, x.mover]), [['app', null, 'mover:self-unknown-fallback'], [GUARD_SEEN, null, 'mover:self']]);
  // On an item an AI agent holds, the assignee rule judges it as that agent's move.
  f.setAssignee('PAY-12', BOT);
  const held = await move(f, deps(), 'PAY-12', OUCH, { selfAccountId: async () => { throw new Error('myself failed'); } });
  assert.equal(held.result, false);
  // A person's move while the self id is unknown leaves no marker.
  const p = deps();
  await move(f, p, 'PAY-12', PERSON, { selfAccountId: async () => { throw new Error('myself failed'); } });
  assert.deepEqual(p.decisions.map((x) => x.source), ['person']);
});

test('tryAgentMove: an unreadable marker is uncertain: Ouch says so and does not move the item back', async () => {
  const f = await site();
  const calls = [];
  const asApp = async (path, { method = 'GET' } = {}) => {
    calls.push(method);
    if (method === 'GET') return { status: 200, body: { transitions: [{ id: '21', to: { id: '21', name: 'In Progress', statusCategory: { key: 'indeterminate' } } }, { id: '11', to: { id: '11', name: 'To Do', statusCategory: { key: 'new' } } }] } };
    return { status: 204, body: {} };
  };
  const asPerson = async (path, opts) => {
    if (path === '/rest/api/3/myself') return { ...PERSON };
    if (path.startsWith('/rest/api/3/mypermissions?')) return { permissions: { TRANSITION_ISSUES: { havePermission: true } } };
    return f.jira(path, opts);
  };
  const ctx = { moduleKey: PANEL_MODULE, extension: { issue: { key: 'PAY-6' } }, accountId: PERSON.accountId };
  const seenArgs = [];
  const r = await tryAgentMove({ payload: { action: 'move' }, context: ctx }, asPerson, { asApp, selfAccountId: async () => OUCH.accountId, guardSeen: async (q) => { seenArgs.push(q); throw new Error('sql down'); }, now: () => T0 });
  assert.equal(r.moved, true);
  assert.equal(r.guardUnknown, true);
  assert.equal(r.movedBack, false);
  assert.match(r.message, /couldn't tell whether its rule ran/);
  assert.deepEqual(calls.filter((m) => m === 'POST'), ['POST'], 'one move, no move back');
  assert.equal(seenArgs[0].transitionTo, '21', 'the marker is looked up for the target status');
});

test('index.js: the marker is read for the target status, the walker stores the snapshot, prunes comment keys and runs both walks of a created item in turn', () => {
  const index = readFileSync(new URL('../forge/src/index.js', import.meta.url), 'utf8');
  assert.match(index, /AND \(\? IS NULL OR transition_to = \?\)/);
  assert.match(index, /await reachOf\(jira, key, \{ guardHops: effective\?\.guardHops \?\? 2 \}\)/);
  assert.match(index, /breach: !!rawResult\.breach, reach, via: 'assign'/);
  assert.match(index, /via = 'assign'/);
  assert.match(index, /DELETE FROM comment_keys WHERE at_ms < \?/);
  assert.match(index, /\{ body: \{ walks: \[human\.body, agent\.body\] \} \}/);
  assert.match(index, /assignmentSnapshot,\r?\n\s+selfAccountId,/);
  assert.match(index, /snapshotFor: assignmentSnapshot, appClient: jira, reviewerFor/);
  // An assignment the agent or an app made keeps the previous snapshot's items (union).
  assert.match(index, /if \(reach && await assignedByAgent\(assignedBy, agentAccountId\)\)/);
  assert.match(index, /new Set\(\[\.\.\.prev\.reach\.map\(String\), \.\.\.reach\]\)/);
  assert.match(index, /assignedBy: event\.atlassianId \?\? null/);
});

test('walkWorthy: an issue type change starts a walk', () => {
  assert.equal(walkWorthy({ eventType: 'avi:jira:updated:issue', changelog: { items: [{ field: 'issuetype' }] } }), true);
});

// ---------- re-review: cache, gap, partial graph reads ----------

test('snapshot: a fresh cached row (the snapshot itself) is never the move-time reach', async () => {
  const f = await site();
  f.link('PAY-6', 'PAY-14');
  f.link('PAY-14', 'PAY-10');
  f.reassign('PAY-6', BOT, PERSON, at('09:40'));
  f.issues.get('PAY-6').fields.updated = at('09:40');
  const snap = await snapshotOf(f, 'PAY-6', BOT, ms('09:59'));
  f.unlink('PAY-14', 'PAY-10');
  // The newest cached row is the assignment walk's, fresh, with the snapshot's reach and a pass.
  const row = { verdict: 'pass', score: 1, reason: null, atMs: ms('09:59'), nodes: [], handoff: '', breach: false, reach: snap.reach, inputsHash: 'x' };
  const r = await move(f, deps({ snapshots: new Map([['PAY-6|' + BOT.accountId, snap]]), extra: { cachedVerdict: async () => row } }), 'PAY-6');
  assert.equal(r.result, false);
  assert.equal(r.source, 'tamper');
});

test('snapshot: a removal between the assignment and the snapshot (the walk ran after it) holds the move', async () => {
  const f = await site();
  f.reassign('PAY-6', BOT, PERSON, at('09:40'));
  f.log('PAY-6', { author: BOT, created: at('09:40'), items: [{ field: 'Link', from: 'PAY-10', fromString: 'relates to PAY-10', to: null, toString: null }] });
  f.changelog.get('PAY-6').at(-1).created = '2026-12-16T09:40:30.000+0700';
  const snap = { atMs: ms('09:41'), reach: [] }; // taken after the cut: nothing to miss
  const r = await move(f, deps({ snapshots: new Map([['PAY-6|' + BOT.accountId, snap]]) }), 'PAY-6');
  assert.equal(r.result, false);
  assert.equal(r.source, 'tamper');
  assert.match(r.errorMessage, /link PAY-6 – PAY-10 removed/);
});

test('snapshot: a graph read that failed or was capped is re-checked; undecided says so honestly, never "no longer linked"', async () => {
  const f = await site();
  f.link('PAY-6', 'PAY-14');
  f.link('PAY-14', 'PAY-10');
  f.reassign('PAY-6', BOT, PERSON, at('09:40'));
  const snap = await snapshotOf(f, 'PAY-6', BOT, ms('09:41'));
  const snaps = new Map([['PAY-6|' + BOT.accountId, snap]]);
  assert.equal(await stillReached(f.jira, 'PAY-6', 'PAY-10'), 'reached');
  // PAY-14 cannot be read: PAY-10 looks gone, but nothing was cut. Re-checked from PAY-10, whose graph cannot be read
  // whole either: held with the honest message.
  const flaky = { ...f, jira: async (path, opts) => (/\/issue\/PAY-14\?/.test(path) ? Promise.reject(new Error('Jira request failed (500)')) : f.jira(path, opts)) };
  const r = await move(flaky, deps({ snapshots: snaps }), 'PAY-6');
  assert.equal(r.result, false);
  assert.equal(r.source, 'error');
  assert.equal(r.errorMessage, graphUnsureMessage('PAY-6'));
  assert.doesNotMatch(r.errorMessage, /no longer linked/);
  // A capped read where the re-check finds the item still linked: no hold.
  const capped = await move(f, deps({ snapshots: snaps, extra: { graphLimits: { maxDepth: 4, maxIssues: 2 } } }), 'PAY-6');
  assert.equal(capped.result, true, 'PAY-10 is still reached: the cap hid it, nothing was cut');
  // A real cut with an unrelated failed read: the re-check from PAY-10 (read whole) confirms it.
  f.unlink('PAY-14', 'PAY-10');
  assert.equal(await stillReached(f.jira, 'PAY-6', 'PAY-10'), 'cut');
  const other = { ...f, jira: async (path, opts) => (/\/issue\/PAY-5\?/.test(path) ? Promise.reject(new Error('Jira request failed (500)')) : f.jira(path, opts)) };
  const cut = await move(other, deps({ snapshots: snaps }), 'PAY-6');
  assert.equal(cut.source, 'tamper');
  assert.match(cut.errorMessage, /no longer linked: .*PAY-10/);
});

test('migrations: the snapshot lookup has its index', async () => {
  const { MIGRATIONS } = await import('../forge/src/migrations.js');
  assert.deepEqual(MIGRATIONS.find(([n]) => n === 'v033_agent_verdicts_via_index'), ['v033_agent_verdicts_via_index', 'CREATE INDEX idx_agent_verdicts_via ON agent_verdicts (issue_key, actor_id, via, at_ms)']);
});
