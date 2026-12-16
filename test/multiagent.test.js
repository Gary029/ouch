// Multi-agent guardrails: collision radar and lane holding (forge/src/lanes.js), the daily blast budget (budget.js),
// delegation chains (delegation.js), the handoff of a stopped change (handoff.js), the hub cap setting, and the
// SQL migration list (migrations.js). Runs the code the Forge handlers run on the seeded demo in test/fakeJira.js,
// with the Forge SQL tables and the realtime publisher replaced by test/memStores.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeJira, CLOUD_LINK_TYPES } from './fakeJira.js';
import { memLaneStore, memBudget, recorder, memApprovals } from './memStores.js';
import { seedDemo } from '../forge/src/seed.js';
import { Graph } from '../engine/index.js';
import { resolveActor, clearanceFor, runAssessment, summary, checkChangeVia, serialiseGraph, sharedNodeIds, HIDDEN_ITEM } from '../forge/src/assessment.js';
import { validateTransition } from '../forge/src/validator.js';
import { laneDesk, collisionFor, laneNodes, applyCollision, LANE_TTL_MS, channelOf } from '../forge/src/lanes.js';
import { overBudget, usageRow, utcDay } from '../forge/src/budget.js';
import { delegationChain, intersectClearances, chainText, MAX_DELEGATION_DEPTH } from '../forge/src/delegation.js';
import { handoffFor, handoffSentence, coveringAgent } from '../forge/src/handoff.js';
import { settingsReader, validateSettings, BUILT_IN, STRICTEST } from '../forge/src/settings.js';
import { toRows, describeRow, summarize, saveSettings, ACTIVITY_MODULE } from '../forge/src/activity.js';
import { MIGRATIONS } from '../forge/src/migrations.js';

const A = { accountId: '557058:aaaaaaaa-0000-0000-0000-000000000001', displayName: 'Agent A', accountType: 'app' };
const B = { accountId: '557058:bbbbbbbb-0000-0000-0000-000000000002', displayName: 'Agent B', accountType: 'app' };
const C = { accountId: '557058:cccccccc-0000-0000-0000-000000000003', displayName: 'Agent C', accountType: 'app' };
const D = { accountId: '557058:dddddddd-0000-0000-0000-000000000004', displayName: 'Agent D', accountType: 'app' };
const PERSON = { accountId: '712020:11111111-2222-3333-4444-555555555555', displayName: 'Dewi', accountType: 'atlassian' };
const T0 = Date.parse('2026-12-16T03:00:00.000Z');
const HOUR = 60 * 60 * 1000;
// Settings that protect no item types, so the demo's own clearance breaches do not hide the lane rules.
const RELAXED = { reach: 1, guardHops: 2, denyTypes: [] };
const relaxed = (extra = {}) => settingsReader({ get: async (s) => (s === 'PAY' ? { ...RELAXED, ...extra } : null) });
const TO_DO = '11';
const IN_PROGRESS = '21';
const DONE = '31';

// The live demo site was seeded before links had a direction: every link is Relates. These scenarios (and the
// video) are pinned on it; a reseeded site (Blocks for dependencies) is pinned separately below.
const LIVE_SITE = CLOUD_LINK_TYPES.filter((t) => t.name === 'Relates');

/** The seeded demo with `updated` stamps and a changelog (for ouch-approved), as the validator reads them. */
async function site({ linkTypes = LIVE_SITE } = {}) {
  const f = fakeJira({ currentUser: PERSON.accountId, linkTypes });
  await seedDemo(f.jira, {});
  for (const i of f.issues.values()) i.fields.updated = '2026-12-16T09:00:00.000+0700'; // T0 - 1 h
  const changelog = new Map();
  const jira = async (path, opts = {}) => {
    const m = /^\/rest\/api\/3\/issue\/([\w-]+)\/changelog\?startAt=(\d+)&maxResults=(\d+)$/.exec(path);
    if (m) {
      const all = changelog.get(m[1]) || [];
      return { startAt: 0, maxResults: 100, total: all.length, values: all };
    }
    return f.jira(path, opts);
  };
  const approve = (key, author = PERSON) => {
    const fields = f.issues.get(key).fields;
    const from = fields.labels.join(' ');
    fields.labels = [...fields.labels, 'ouch-approved'];
    changelog.set(key, [...(changelog.get(key) || []), { author, items: [{ field: 'labels', fromString: from, toString: fields.labels.join(' ') }] }]);
  };
  return { ...f, jira, approve };
}

/** A lane registry over an in-memory store, with a clock and a realtime recorder. */
function registry({ now = () => T0 } = {}) {
  const store = memLaneStore();
  const rt = recorder();
  const clock = { t: now() };
  const desk = () => laneDesk(store, { publish: rt.publish, now: () => clock.t });
  return { store, rt, clock, desk };
}

/** What the assignment trigger does for an agent: assess as the agent, then open its lane. */
async function assign(f, reg, key, agent, settingsFor = relaxed()) {
  f.setAssignee(key, agent);
  const desk = reg.desk();
  const clearance = await clearanceFor(f.jira, 'trigger', { issueKey: key, agentAccountId: agent.accountId, settingsFor });
  const out = await runAssessment(f.jira, key, { actor: { ...resolveActor({ via: 'trigger', actorKind: 'agent' }), accountId: agent.accountId }, clearance, lanes: { open: await desk.open(), nowMs: reg.clock.t } });
  await desk.start({ issueKey: key, agentId: agent.accountId, nodes: out.extras.laneNodes, via: 'trigger' });
  return out;
}

const move = (f, key, to, deps) => validateTransition({ issue: { key }, transition: { to: { id: to } } }, f.jira, { log: () => {}, ...deps });

// ---------- collision radar: unit rules ----------

const lane = (id, issueKey, agentId, nodes, openedAtMs, extra = {}) => ({ id, issueKey, agentId, nodes, openedAtMs, expiresAtMs: openedAtMs + LANE_TTL_MS, releasedAtMs: null, shared: false, collided: [], ...extra });
const n = (id, type) => ({ id, type });

test('collision: an overlap on a service or high-risk item is a stop, on code only a warn, and none without a shared node', () => {
  const held = lane(1, 'PAY-2', A.accountId, [n('PAY-2', 'code'), n('PAY-3', 'service'), n('PAY-8', 'customer'), n('PAY-1', 'code')], T0);
  const svc = collisionFor({ nodes: [n('PAY-5', 'service'), n('PAY-3', 'service')], lanes: [held], nowMs: T0 + 1, agentIds: [B.accountId], laneItem: 'PAY-5', issueKey: 'PAY-5' });
  assert.deepEqual(svc.collision.with, { agentAccountId: A.accountId, itemKey: 'PAY-2' });
  assert.deepEqual(svc.collision.shared, ['PAY-3']);
  assert.equal(svc.collision.severity, 'stop');
  assert.equal(svc.collision.heldSince, T0);
  const code = collisionFor({ nodes: [n('PAY-13', 'work'), n('PAY-1', 'code')], lanes: [held], nowMs: T0 + 1, agentIds: [B.accountId], laneItem: 'PAY-13', issueKey: 'PAY-13' });
  assert.equal(code.collision.severity, 'warn');
  const high = collisionFor({ nodes: [n('PAY-8', 'customer')], lanes: [held], nowMs: T0 + 1, agentIds: [B.accountId], laneItem: 'PAY-9', issueKey: 'PAY-9' });
  assert.equal(high.collision.severity, 'stop');
  const none = collisionFor({ nodes: [n('PAY-6', 'service'), n('PAY-12', 'work')], lanes: [held], nowMs: T0 + 1, agentIds: [B.accountId], laneItem: 'PAY-6', issueKey: 'PAY-6' });
  assert.equal(none.collision, null);
  assert.equal(none.overlapping.length, 0);
  // People, teams and plain work items never make an overlap.
  const people = collisionFor({ nodes: [n('demo:budi', 'person'), n('PAY-12', 'work')], lanes: [lane(2, 'PAY-14', A.accountId, [n('demo:budi', 'person'), n('PAY-12', 'work')], T0)], nowMs: T0 + 1, agentIds: [B.accountId], laneItem: 'PAY-6', issueKey: 'PAY-6' });
  assert.equal(people.collision, null);
  // The same agent's own lanes never collide with it.
  assert.equal(collisionFor({ nodes: [n('PAY-3', 'service')], lanes: [held], nowMs: T0 + 1, agentIds: [A.accountId], laneItem: 'PAY-4', issueKey: 'PAY-4' }).collision, null);
});

test('collision: the first agent holds the lane; the later one collides, the earlier one only sees the overlap', () => {
  const first = lane(1, 'PAY-2', A.accountId, [n('PAY-2', 'code'), n('PAY-3', 'service')], T0);
  const second = lane(2, 'PAY-5', B.accountId, [n('PAY-5', 'service'), n('PAY-3', 'service')], T0 + HOUR);
  const forB = collisionFor({ nodes: second.nodes, lanes: [first, second], nowMs: T0 + 2 * HOUR, agentIds: [B.accountId], laneItem: 'PAY-5', issueKey: 'PAY-5' });
  assert.equal(forB.collision.with.itemKey, 'PAY-2');
  assert.equal(forB.own.id, 2);
  const forA = collisionFor({ nodes: first.nodes, lanes: [first, second], nowMs: T0 + 2 * HOUR, agentIds: [A.accountId], laneItem: 'PAY-2', issueKey: 'PAY-2' });
  assert.equal(forA.collision, null, 'A was there first');
  assert.deepEqual(forA.overlapping.map((o) => [o.lane.issueKey, o.holdsFirst]), [['PAY-5', false]]);
  // Expired or released lanes hold nothing.
  assert.equal(collisionFor({ nodes: second.nodes, lanes: [first], nowMs: T0 + LANE_TTL_MS + 1, agentIds: [B.accountId], laneItem: 'PAY-5', issueKey: 'PAY-5' }).collision, null);
  assert.equal(collisionFor({ nodes: second.nodes, lanes: [{ ...first, releasedAtMs: T0 + 1 }], nowMs: T0 + 2, agentIds: [B.accountId], laneItem: 'PAY-5', issueKey: 'PAY-5' }).collision, null);
  // A person's check: the overlap is information, never a collision.
  const human = collisionFor({ nodes: second.nodes, lanes: [first], nowMs: T0 + 1, human: true, laneItem: 'PAY-5', issueKey: 'PAY-5' });
  assert.equal(human.collision, null);
  assert.equal(human.overlapping.length, 1);
  // A verdict is raised to the collision's severity, never lowered; an approved (shared) lane changes nothing.
  const c = forB.collision;
  assert.equal(applyCollision({ verdict: 'pass', reasons: [] }, c).verdict, 'stop');
  assert.equal(applyCollision({ verdict: 'pass', reasons: [] }, { ...c, severity: 'warn' }).verdict, 'warn');
  assert.equal(applyCollision({ verdict: 'stop', reasons: [] }, { ...c, severity: 'warn' }).verdict, 'stop');
  assert.equal(applyCollision({ verdict: 'pass', reasons: [] }, { ...c, approved: true }).verdict, 'pass');
});

// ---------- collision radar on the demo ----------

test('demo: agent B on PAY-5 collides with agent A holding PAY-2 (shared Payments API and more): stop with the reason', async () => {
  const f = await site();
  const reg = registry();
  await assign(f, reg, 'PAY-2', A);
  reg.clock.t = T0 + HOUR;
  const out = await assign(f, reg, 'PAY-5', B);
  const s = summary(out);
  assert.equal(s.verdict, 'stop', 'PAY-5 alone is a pass (34) for an agent with these settings');
  assert.equal(s.score, 34);
  assert.deepEqual(s.collision.with, { agentAccountId: A.accountId, itemKey: 'PAY-2' });
  assert.ok(s.collision.shared.includes('PAY-3') && s.collision.shared.includes('PAY-4'));
  assert.equal(s.collision.heldSince, T0);
  assert.match(s.reasons[0], /^Overlaps PAY-\d+ [\w ]+, PAY-\d+ [\w ]+, PAY-\d+ [\w ]+ and \d more with the lane held by Agent A on PAY-2$/);
  assert.ok(s.reasons[0].includes('PAY-3 Payments API'));
  // The panel contract: lanes block and amber nodes.
  assert.equal(s.lanes.holding, null, 'B had no lane yet when its walk ran');
  assert.deepEqual(s.lanes.overlapping.map((o) => [o.agent.accountId, o.agent.name, o.itemKey, o.holdsFirst]), [[A.accountId, 'Agent A', 'PAY-2', true]]);
  const g = serialiseGraph(out.graph, out.result, sharedNodeIds(out));
  assert.deepEqual(g.nodes.filter((x) => x.shared).map((x) => x.id).sort(), [...s.lanes.overlapping[0].shared].sort());
  // Lane events: A opened, B opened, B collided with A; pings went to both items and carry no data.
  assert.deepEqual(reg.store.events.map((e) => [e.kind, e.issueKey, e.otherIssue ?? null]), [['opened', 'PAY-2', null], ['opened', 'PAY-5', null], ['collision', 'PAY-5', 'PAY-2']]);
  assert.ok(reg.rt.sent.some((p) => p.channel === channelOf('PAY-2')) && reg.rt.sent.some((p) => p.channel === channelOf('PAY-5')));
  for (const p of reg.rt.sent) assert.deepEqual(p.payload, { phase: 'lanes' }, 'no issue data in realtime payloads');
});

test('demo, reseeded with Blocks links: a change to Notifications no longer reaches Payments API, so B only shares PAY-5 with A', async () => {
  const f = await site({ linkTypes: CLOUD_LINK_TYPES });
  const reg = registry();
  await assign(f, reg, 'PAY-2', A);
  reg.clock.t = T0 + HOUR;
  const out = await assign(f, reg, 'PAY-5', B);
  const s = summary(out);
  assert.equal(s.score, 3, 'Notifications depends on Payments API: impact does not flow back up (34 on the Relates site)');
  assert.ok(!s.collision.shared.includes('PAY-3') && !s.collision.shared.includes('PAY-4'));
  assert.deepEqual(s.collision.shared, ['PAY-5']);
  assert.equal(s.verdict, 'stop', 'A’s lane still holds Notifications (Payments API reaches it), a service: stop');
});

test('demo: the second agent’s guarded transition is blocked with the shared items, the holding item and how to proceed', async () => {
  const f = await site();
  const reg = registry();
  await assign(f, reg, 'PAY-2', A);
  reg.clock.t = T0 + HOUR;
  await assign(f, reg, 'PAY-5', B);
  const deps = { now: () => reg.clock.t, settingsFor: relaxed(), lanes: reg.desk() };
  const r = await move(f, 'PAY-5', IN_PROGRESS, deps);
  assert.equal(r.result, false);
  assert.equal(r.source, 'collision');
  assert.equal(r.errorMessage, 'Ouch held this move: another AI agent has been working on PAY-3, PAY-4, PAY-5 and 3 more through PAY-2 since 03:00 UTC. Wait until PAY-2 is done, or ask a person to approve it in the Ouch panel on PAY-5.');
  assert.equal(/Payments API|Notifications|Checkout/.test(r.errorMessage), false, 'keys only, no summaries');
  assert.equal(reg.store.lanes.filter((l) => l.issueKey === 'PAY-5' && !l.releasedAtMs).length, 1, 'B keeps the lane it had from its assignment');
  assert.ok(r.errorMessage.length <= 400);
  // Moving back to To Do is never held.
  assert.equal((await move(f, 'PAY-5', TO_DO, { ...deps, lanes: reg.desk() })).result, true);
  // The first agent is not blocked by the second one's lane.
  const a = await move(f, 'PAY-2', IN_PROGRESS, { ...deps, lanes: reg.desk() });
  assert.equal(a.result, true);
});

test('demo: a person is never blocked and sees the overlap as information', async () => {
  const f = await site();
  const reg = registry();
  await assign(f, reg, 'PAY-2', A);
  const human = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-5', actorKind: 'human' }, 'rovo', { lanes: { open: await reg.desk().open(), nowMs: T0 } }));
  assert.equal(human.actor, 'human');
  assert.equal(human.verdict, 'pass');
  assert.equal(human.collision, null);
  assert.match(human.reasons.at(-1), /^For information: overlaps .* with the lane held by Agent A on PAY-2$/);
  assert.equal(human.lanes.overlapping[0].itemKey, 'PAY-2');
  f.setAssignee('PAY-5', PERSON);
  assert.equal((await move(f, 'PAY-5', IN_PROGRESS, { now: () => T0, lanes: reg.desk() })).result, true);
});

test('demo: the lane is released when its item moves to Done (validator or a person) and the second agent goes through', async () => {
  for (const finisher of ['agent', 'person']) {
    const f = await site();
    const reg = registry();
    await assign(f, reg, 'PAY-2', A);
    reg.clock.t = T0 + HOUR;
    await assign(f, reg, 'PAY-5', B);
    reg.rt.sent.length = 0;
    if (finisher === 'person') f.setAssignee('PAY-2', PERSON);
    const done = await move(f, 'PAY-2', DONE, { now: () => reg.clock.t, settingsFor: relaxed(), lanes: reg.desk() });
    assert.equal(done.result, true, finisher);
    assert.ok(reg.store.lanes.find((l) => l.issueKey === 'PAY-2').releasedAtMs, `${finisher}: released`);
    assert.equal(reg.store.events.at(-1).kind, 'released');
    assert.deepEqual([...new Set(reg.rt.sent.map((p) => p.channel))].sort(), [channelOf('PAY-2'), channelOf('PAY-5')].sort(), 'both panels re-run: the collision ended');
    const b = await move(f, 'PAY-5', IN_PROGRESS, { now: () => reg.clock.t, settingsFor: relaxed(), lanes: reg.desk() });
    assert.equal(b.result, true, `${finisher}: B goes through after the release`);
  }
});

test('demo: a lane expires after 24 hours', async () => {
  const f = await site();
  const reg = registry();
  await assign(f, reg, 'PAY-2', A);
  reg.clock.t = T0 + HOUR;
  await assign(f, reg, 'PAY-5', B);
  reg.clock.t = T0 + LANE_TTL_MS + 1;
  for (const i of f.issues.values()) i.fields.updated = '2026-12-17T09:00:00.000+0700';
  const r = await move(f, 'PAY-5', IN_PROGRESS, { now: () => reg.clock.t, settingsFor: relaxed(), lanes: reg.desk() });
  assert.equal(r.result, true);
});

test('demo: a person’s approval in the panel lets the second agent through and opens its lane as shared', async () => {
  const f = await site();
  const reg = registry();
  await assign(f, reg, 'PAY-2', A);
  reg.clock.t = T0 + HOUR;
  await assign(f, reg, 'PAY-5', B);
  f.approve('PAY-5'); // the label alone: not enough
  const approvals = memApprovals();
  const deps = { now: () => reg.clock.t, settingsFor: relaxed(), approvalsFor: approvals.list, cachedVerdict: async () => null };
  assert.equal((await move(f, 'PAY-5', IN_PROGRESS, { ...deps, lanes: reg.desk() })).source, 'collision');
  await approvals.add({ issueKey: 'PAY-5', agentId: B.accountId, approvedBy: PERSON.accountId, atMs: reg.clock.t });
  const r = await move(f, 'PAY-5', IN_PROGRESS, { ...deps, lanes: reg.desk() });
  assert.equal(r.result, true);
  assert.equal(r.decision, 'overridden');
  assert.equal(reg.store.lanes.find((l) => l.issueKey === 'PAY-5').shared, true);
  // B's next check shows the overlap, but its verdict is not raised by it.
  f.setCurrentUser(B.accountId); // B's own token: PAY-5 is assigned to the caller
  const s = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-5', taskKey: 'PAY-5' }, 'mcp', { callerId: B.accountId, settingsFor: relaxed(), lanes: { open: await reg.desk().open(), nowMs: reg.clock.t } }));
  assert.equal(s.collision.approved, true);
  assert.equal(s.verdict, 'pass');
  assert.match(s.reasons[0], /\(shared: a person approved this work item\)$/);
});

test('collision: an agent fails closed when the lane registry cannot be read; a person does not', async () => {
  const f = await site();
  f.setAssignee('PAY-5', PERSON); // the MCP caller's own task
  const agent = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-5', taskKey: 'PAY-5' }, 'mcp', { callerId: B.accountId, settingsFor: relaxed(), lanes: { open: null } }));
  assert.equal(agent.verdict, 'warn');
  assert.match(agent.reasons[0], /could not read the lane registry/);
  const human = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-5', actorKind: 'human' }, 'rovo', { lanes: { open: null } }));
  assert.equal(human.verdict, 'pass');
  f.setAssignee('PAY-5', B);
  const broken = { open: async () => { throw new Error('sql down'); }, start: async () => {}, release: async () => {} };
  const r = await move(f, 'PAY-5', IN_PROGRESS, { now: () => T0, settingsFor: relaxed(), lanes: broken });
  assert.equal(r.result, false);
  assert.match(r.errorMessage, /lane registry could not be read/);
});

test('collision: a lane on an item the caller cannot open is shown without its key', async () => {
  const f = await site();
  const hidden = lane(1, 'OPS-7', A.accountId, [n('PAY-3', 'service')], T0);
  const s = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-5', taskKey: 'PAY-5' }, 'mcp', { callerId: B.accountId, settingsFor: relaxed(), lanes: { open: [hidden], nowMs: T0 + 1 } }));
  assert.equal(s.collision.with.itemKey, HIDDEN_ITEM);
  assert.equal(s.lanes.overlapping[0].itemKey, HIDDEN_ITEM);
  assert.equal(JSON.stringify(s).includes('OPS-7'), false);
});

test('lanes: opening again merges the nodes and extends the expiry; the lane nodes leave out people and plain work', async () => {
  const reg = registry();
  const desk = reg.desk();
  await desk.start({ issueKey: 'PAY-2', agentId: A.accountId, nodes: [n('PAY-2', 'code')], via: 'trigger' });
  reg.clock.t = T0 + HOUR;
  await reg.desk().start({ issueKey: 'PAY-2', agentId: A.accountId, nodes: [n('PAY-3', 'service')], via: 'validator' });
  assert.equal(reg.store.lanes.length, 1);
  assert.deepEqual(reg.store.lanes[0].nodes.map((x) => x.id), ['PAY-2', 'PAY-3']);
  assert.equal(reg.store.lanes[0].expiresAtMs, T0 + HOUR + LANE_TTL_MS);
  assert.equal(reg.store.events.filter((e) => e.kind === 'opened').length, 1);
  const f = await site();
  const out = await runAssessment(f.jira, 'PAY-12', { actor: resolveActor({ via: 'rovo', actorKind: 'human' }) });
  const ids = laneNodes(out.graph, out.result, 'PAY-12').map((x) => x.id);
  assert.ok(ids.includes('PAY-12') && ids.includes('PAY-3') && ids.includes('PAY-11'));
  assert.equal(ids.some((id) => id.startsWith('demo:') || id === 'PAY-13' || id === 'PAY-14'), false);
});

// ---------- daily budget ----------

test('budget: counts distinct agent changes per service and high-risk items per agent, per UTC day', () => {
  const nodes = [n('PAY-5', 'service'), n('PAY-3', 'service'), n('PAY-8', 'customer'), n('PAY-7', 'incident')];
  const row = usageRow({ issueKey: 'PAY-5', agentId: A.accountId, nodes, atMs: T0 });
  assert.deepEqual(row, { issueKey: 'PAY-5', agentId: A.accountId, day: '2026-12-16', atMs: T0, services: ['PAY-3', 'PAY-5'], highRisk: 2 });
  const settings = { ...BUILT_IN, maxServiceChanges: 2, maxHighRisk: 5 };
  const rows = [
    usageRow({ issueKey: 'PAY-1', agentId: A.accountId, nodes: [n('PAY-3', 'service')], atMs: T0 }),
    usageRow({ issueKey: 'PAY-1', agentId: A.accountId, nodes: [n('PAY-3', 'service')], atMs: T0 + 1 }), // same item twice: one change
  ];
  assert.equal(overBudget({ rows, issueKey: 'PAY-5', agentId: B.accountId, nodes, settings }), null, '1 of 2 used');
  rows.push(usageRow({ issueKey: 'PAY-4', agentId: B.accountId, nodes: [n('PAY-3', 'service')], atMs: T0 }));
  const over = overBudget({ rows, issueKey: 'PAY-5', agentId: B.accountId, nodes, settings, label: (id) => (id === 'PAY-3' ? 'PAY-3 Payments API' : id) });
  assert.equal(over.kind, 'service');
  assert.equal(over.service, 'PAY-3');
  assert.equal(over.message, 'Ouch held this move: AI agents have already made 2 changes touching PAY-3 Payments API today (UTC), the daily limit. Ask a person to approve it in the Ouch panel on PAY-5.');
  // An item already counted today moves on freely.
  assert.equal(overBudget({ rows, issueKey: 'PAY-4', agentId: B.accountId, nodes, settings }), null);
  // High-risk items per agent: 4 reached (max per item) + 2 more > 5.
  const hr = [usageRow({ issueKey: 'PAY-9', agentId: A.accountId, nodes: [n('PAY-8', 'customer'), n('PAY-7', 'incident'), n('PAY-11', 'decision'), n('PAY-10', 'goal')], atMs: T0 })];
  const agentOver = overBudget({ rows: hr, issueKey: 'PAY-6', agentId: A.accountId, nodes: [n('PAY-8', 'customer'), n('PAY-7', 'incident')], settings: { ...settings, maxServiceChanges: 0 } });
  assert.equal(agentOver.kind, 'agent');
  assert.match(agentOver.message, /^Ouch held this move: this AI agent's changes already touched 4 high-risk items today \(UTC\), and this one adds 2, over the daily limit of 5\./);
  assert.equal(overBudget({ rows: hr, issueKey: 'PAY-6', agentId: B.accountId, nodes: [n('PAY-8', 'customer')], settings }), null, 'per agent');
  assert.equal(overBudget({ rows: hr, issueKey: 'PAY-6', agentId: A.accountId, nodes: [n('PAY-8', 'customer')], settings: { ...settings, maxHighRisk: 0 } }), null, '0 turns a cap off');
  // The day is the UTC day.
  assert.equal(utcDay(Date.parse('2026-12-16T23:59:59.999Z')), '2026-12-16');
  assert.equal(utcDay(Date.parse('2026-12-17T00:00:00.000Z')), '2026-12-17');
  assert.equal(utcDay(Date.parse('2026-12-17T06:30:00.000+07:00')), '2026-12-16', '06:30 in Jakarta is still the 16th in UTC');
});

test('budget: the validator blocks the change over the per-service budget, counts allowed and overridden moves only, and resets the next UTC day', async () => {
  const f = await site();
  const budget = memBudget();
  const clock = { t: T0 };
  const settingsFor = relaxed({ maxServiceChanges: 1 });
  const deps = () => ({ now: () => clock.t, settingsFor, budget });
  f.setAssignee('PAY-5', A);
  const first = await move(f, 'PAY-5', IN_PROGRESS, deps());
  assert.equal(first.result, true);
  assert.equal(budget.rows.length, 1);
  assert.ok(budget.rows[0].services.includes('PAY-3'));
  assert.equal((await move(f, 'PAY-5', DONE, deps())).result, true, 'the same item again is not a new change');
  assert.equal(budget.rows.length, 1);
  f.setAssignee('PAY-4', B);
  const second = await move(f, 'PAY-4', IN_PROGRESS, deps());
  assert.equal(second.result, false);
  assert.equal(second.source, 'budget');
  assert.match(second.errorMessage, /^Ouch held this move: AI agents have already made 1 change touching PAY-\d+ today \(UTC\), the daily limit\. Ask a person to approve it in the Ouch panel on PAY-4\.$/);
  assert.equal(budget.rows.length, 1, 'a blocked move is not counted');
  // A person approves: let through and counted (with the radius recorded for the item).
  const verdicts = [];
  const approvals = memApprovals();
  await approvals.add({ issueKey: 'PAY-4', agentId: B.accountId, approvedBy: PERSON.accountId, atMs: T0 });
  const over = await move(f, 'PAY-4', IN_PROGRESS, { ...deps(), approvalsFor: approvals.list, cachedVerdict: async () => ({ verdict: 'warn', score: 46, atMs: T0, nodes: [n('PAY-4', 'service'), n('PAY-3', 'service')] }), saveVerdict: async (v) => verdicts.push(v) });
  assert.equal(over.decision, 'overridden');
  assert.equal(budget.rows.length, 2);
  // Next UTC day: a fresh budget.
  clock.t = Date.parse('2026-12-17T00:05:00.000Z');
  for (const i of f.issues.values()) i.fields.updated = '2026-12-17T06:00:00.000+0700';
  f.setAssignee('PAY-3', B);
  assert.equal((await move(f, 'PAY-3', IN_PROGRESS, deps())).result, true);
  assert.equal(budget.rows.at(-1).day, '2026-12-17');
});

test('budget: an agent fails closed when the budget cannot be read; people are never counted or blocked', async () => {
  const f = await site();
  const broken = { usage: async () => { throw new Error('sql down'); }, record: async () => {} };
  f.setAssignee('PAY-5', A);
  const r = await move(f, 'PAY-5', IN_PROGRESS, { now: () => T0, settingsFor: relaxed(), budget: broken });
  assert.equal(r.result, false);
  assert.match(r.errorMessage, /daily budget could not be read/);
  const budget = memBudget();
  f.setAssignee('PAY-5', PERSON);
  assert.equal((await move(f, 'PAY-5', IN_PROGRESS, { now: () => T0, budget })).result, true);
  assert.equal(budget.rows.length, 0);
});

// ---------- delegation ----------

test('delegation: the effective clearance is the intersection (anchors in both reaches, min reach, max guard, union of types)', () => {
  const g = new Graph();
  for (const id of ['a', 'b', 'c', 'd', 'e']) g.addNode({ id, type: 'work', label: id });
  for (const [x, y] of [['a', 'b'], ['b', 'c'], ['c', 'd'], ['d', 'e']]) g.addEdge({ from: x, to: y, type: 'linked' });
  const delegate = { anchors: ['b'], reach: 2, guardHops: 1, denyTypes: ['decision'] };
  const delegator = { anchors: ['c'], reach: 1, guardHops: 3, denyTypes: ['customer', 'goal'] };
  assert.deepEqual(intersectClearances(g, [delegate, delegator]), { anchors: ['b', 'c'], reach: 1, guardHops: 3, denyTypes: ['decision', 'customer', 'goal'] });
  const far = { anchors: ['e'], reach: 0, guardHops: 2, denyTypes: [] };
  assert.deepEqual(intersectClearances(g, [delegate, far]).anchors, [], 'no anchor inside both reaches: nothing is allowed');
  assert.deepEqual(intersectClearances(g, [delegate, { anchors: ['OPS-1'], reach: 3, guardHops: 1, denyTypes: [] }]).anchors, [], 'an anchor outside the graph clears nothing');
});

test('delegation: the chain is read from ouch.delegatedFrom or onBehalfOf, recorded in the verdict, and narrows the clearance', async () => {
  const f = await site();
  f.setAssignee('PAY-12', A);
  f.setAssignee('PAY-1', B);
  f.setProperty('PAY-1', { delegatedFrom: 'PAY-12' });
  f.setCurrentUser(B.accountId); // B checks with its own token: PAY-1 is its task
  const out = await checkChangeVia(f.jira, { issueKey: 'PAY-1', taskKey: 'PAY-1' }, 'mcp', { callerId: B.accountId, settingsFor: relaxed() });
  const s = summary(out);
  assert.deepEqual(s.delegation.chain, [{ itemKey: 'PAY-1', accountId: B.accountId }, { itemKey: 'PAY-12', accountId: A.accountId }]);
  assert.equal(s.delegation.text, 'PAY-1 (Agent B) acting for PAY-12 (Agent A)');
  assert.deepEqual(s.clearance.anchors, ['PAY-1', 'PAY-12'], 'both anchors lie in both reaches');
  assert.match(s.reasons.at(-1), /^Delegated: PAY-1 \(Agent B\) acting for PAY-12 \(Agent A\)/);
  // onBehalfOf (MCP/Rovo) instead of the property, by key or by account id.
  f.setProperty('PAY-1', { delegatedFrom: null });
  const byKey = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-1', taskKey: 'PAY-1', onBehalfOf: 'PAY-12' }, 'mcp', { callerId: B.accountId, settingsFor: relaxed() }));
  assert.equal(byKey.delegation.chain[1].itemKey, 'PAY-12');
  const byAccount = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-1', taskKey: 'PAY-1', onBehalfOf: A.accountId }, 'mcp', { callerId: B.accountId, settingsFor: relaxed() }));
  assert.deepEqual(byAccount.delegation.chain[1], { itemKey: null, accountId: A.accountId });
  assert.deepEqual(byAccount.clearance.anchors, ['PAY-1', 'PAY-12'], 'A’s open assignment PAY-12 is its clearance');
  // A delegator whose reach does not cover the delegate's work: nothing is inside.
  f.setAssignee('PAY-13', B);
  f.setAssignee('PAY-6', C);
  const narrow = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-13', taskKey: 'PAY-13', onBehalfOf: 'PAY-6' }, 'mcp', { callerId: B.accountId, settingsFor: relaxed() }));
  assert.deepEqual(narrow.clearance.anchors, []);
  assert.match(narrow.breach.reason, /outside the agent's assignment|no assignment/);
  // Recorded on the activity page.
  const rows = toRows({ checks: [{ id: 1, issue_key: 'PAY-1', actor_kind: 'agent', actor_id: B.accountId, via: 'mcp', score: 45, verdict: 'warn', reasons: '[]', chain: JSON.stringify(s.delegation.chain), ts: T0 / 1000 }] });
  const row = describeRow(rows[0], new Map([[B.accountId, 'Agent B'], [A.accountId, 'Agent A']]));
  assert.equal(row.what, 'Checked through MCP: warn (PAY-1 Agent B acting for PAY-12 Agent A)');
});

test('delegation: a delegatedFrom property counts only on an AI agent’s item, and a delegator item must be an AI agent’s', async () => {
  const f = await site();
  f.setProperty('PAY-13', { delegatedFrom: 'PAY-12' });
  f.setAssignee('PAY-12', A);
  // PAY-13 is not assigned to an app account: its property is not a delegation (Jira cannot tell who set it).
  assert.equal((await delegationChain(f.jira, { delegateKey: 'PAY-13' })).links.length, 1);
  f.setAssignee('PAY-13', B);
  assert.equal((await delegationChain(f.jira, { delegateKey: 'PAY-13' })).links.length, 2);
  // A delegator item held by a person (or nobody) is not an AI agent's task: rejected, fail closed.
  f.setAssignee('PAY-12', PERSON);
  const r = await delegationChain(f.jira, { delegateKey: 'PAY-13' });
  assert.equal(r.error.code, 'unassigned');
  assert.equal(r.error.message, 'PAY-12 in the delegation chain is not assigned to an AI agent');
  f.setCurrentUser(B.accountId);
  const s = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-13', taskKey: 'PAY-13', onBehalfOf: 'PAY-12' }, 'mcp', { callerId: B.accountId, settingsFor: relaxed() }));
  assert.deepEqual(s.clearance.anchors, []);
  assert.match(s.delegation.rejected, /not assigned to an AI agent/);
  // The delegator's clearance is anchored on its item only after a search confirms that agent holds it.
  f.setAssignee('PAY-12', A);
  await checkChangeVia(f.jira, { issueKey: 'PAY-13', taskKey: 'PAY-13', onBehalfOf: 'PAY-12' }, 'mcp', { callerId: B.accountId, settingsFor: relaxed() });
  assert.ok(f.jqls.includes(`key = "PAY-12" AND assignee = "${A.accountId}"`));
});

test('delegation: depth is capped at 3 hops and loops are rejected, both failing closed', async () => {
  const f = await site();
  // Every item in the chain is an AI agent's: PAY-13 (B) -> PAY-12 (A) -> PAY-1 (C) -> PAY-2 (D).
  f.setAssignee('PAY-13', B);
  f.setAssignee('PAY-12', A);
  f.setAssignee('PAY-1', C);
  f.setAssignee('PAY-2', D);
  f.setCurrentUser(B.accountId);
  // PAY-13 -> PAY-12 -> PAY-1 -> PAY-2: 3 hops, accepted.
  f.setProperty('PAY-13', { delegatedFrom: 'PAY-12' });
  f.setProperty('PAY-12', { delegatedFrom: 'PAY-1' });
  f.setProperty('PAY-1', { delegatedFrom: 'PAY-2' });
  const ok = await delegationChain(f.jira, { delegateKey: 'PAY-13' });
  assert.equal(ok.error, null);
  assert.equal(ok.links.length, 1 + MAX_DELEGATION_DEPTH);
  f.setProperty('PAY-2', { delegatedFrom: 'PAY-3' });
  const deep = await delegationChain(f.jira, { delegateKey: 'PAY-13' });
  assert.equal(deep.error.code, 'depth');
  f.setProperty('PAY-1', { delegatedFrom: 'PAY-13' }); // PAY-13 -> PAY-12 -> PAY-1 -> PAY-13
  const loop = await delegationChain(f.jira, { delegateKey: 'PAY-13' });
  assert.equal(loop.error.code, 'cycle');
  const s = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-13', taskKey: 'PAY-13' }, 'mcp', { callerId: B.accountId, settingsFor: relaxed() }));
  assert.deepEqual(s.clearance.anchors, []);
  assert.equal(s.clearance.basis, 'delegation');
  assert.match(s.reasons[0], /^Delegation rejected: the delegation chain loops back to PAY-13/);
  assert.equal(s.verdict, 'stop', 'fail closed: nothing is inside the clearance, and PAY-13 reaches decision PAY-11');
  assert.match(s.delegation.rejected, /loops back/);
  // The same agent twice is a loop too, and a malformed onBehalfOf is refused.
  f.setProperty('PAY-12', { delegatedFrom: null });
  f.setAssignee('PAY-13', B);
  f.setAssignee('PAY-12', B);
  assert.equal((await delegationChain(f.jira, { delegateKey: 'PAY-13' })).error.code, 'cycle');
  assert.equal((await delegationChain(f.jira, { delegateKey: 'PAY-13', onBehalfOf: "x' OR 1=1" })).error.code, 'invalid');
  assert.equal(chainText([{ itemKey: 'PAY-13', accountId: B.accountId }, { itemKey: 'PAY-2', accountId: null }]), 'PAY-13 (AI agent) acting for PAY-2 (AI agent)');
});

// ---------- handoff ----------

test('handoff: a stopped change names the next expert, and an agent whose clearance covers it when there is one', async () => {
  const f = await site();
  // The demo stop: PAY-12 for an agent (decision PAY-11 next to it). Budi is the next expert of Sarah's work.
  const s = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-12', taskKey: 'PAY-12' }, 'mcp', { lanes: { open: [], nowMs: T0 } }));
  assert.equal(s.verdict, 'stop');
  assert.equal(s.score, 55);
  assert.equal(s.handoff.person.label, 'Budi');
  assert.equal(s.handoff.agent, null);
  assert.equal(handoffSentence(s.handoff), 'Hand it to Budi.');
  // Agent B holds a lane on PAY-1 (the PR); with PAY's settings protecting nothing, its clearance covers PAY-12.
  const out = await runAssessment(f.jira, 'PAY-12', { actor: { kind: 'agent', why: 'x', accountId: A.accountId }, clearance: await clearanceFor(f.jira, 'mcp', { issueKey: 'PAY-12', taskKey: 'PAY-12' }) });
  const open = [lane(1, 'PAY-1', B.accountId, [n('PAY-1', 'code')], T0)];
  const h = handoffFor({ graph: out.graph, result: out.result, extras: out.extras, issueKey: 'PAY-12', lanes: open, nowMs: T0 + 1, checkerIds: [A.accountId], settings: { ...RELAXED } });
  assert.deepEqual(h.agent, { accountId: B.accountId, name: null, itemKey: 'PAY-1', via: 'lane' });
  assert.equal(handoffSentence(h), 'Hand it to Budi, or the AI agent working on PAY-1.');
  // Not the checker itself, not a lane whose clearance does not cover the change, not an expired lane.
  assert.equal(coveringAgent({ graph: out.graph, issueKey: 'PAY-12', lanes: open, nowMs: T0 + 1, checkerIds: [B.accountId], settings: RELAXED }), null);
  assert.equal(coveringAgent({ graph: out.graph, issueKey: 'PAY-12', lanes: open, nowMs: T0 + 1, checkerIds: [], settings: BUILT_IN }), null, 'PAY-11 is protected');
  assert.equal(coveringAgent({ graph: out.graph, issueKey: 'PAY-12', lanes: open, nowMs: T0 + LANE_TTL_MS + 1, checkerIds: [], settings: RELAXED }), null);
  // An assignment in the graph counts too.
  f.setAssignee('PAY-1', B);
  const g2 = await runAssessment(f.jira, 'PAY-12', { actor: resolveActor({ via: 'rovo', actorKind: 'human' }) });
  assert.deepEqual(coveringAgent({ graph: g2.graph, issueKey: 'PAY-12', lanes: [], nowMs: T0, checkerIds: [A.accountId], settings: RELAXED }), { accountId: B.accountId, itemKey: 'PAY-1' });
  // Nobody: no person in the radius and no agent.
  const lone = new Graph();
  lone.addNode({ id: 'OPS-1', type: 'work', label: 'OPS-1 x' });
  const none = handoffFor({ graph: lone, result: { hits: [] }, extras: { singlePoints: [] }, issueKey: 'OPS-1', lanes: [], nowMs: T0, checkerIds: [], settings: BUILT_IN });
  assert.deepEqual([none.person, none.agent], [null, null]);
  assert.equal(handoffSentence(none), '');
  // Only a stopped verdict carries a handoff.
  const human = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-12', actorKind: 'human' }, 'rovo'));
  assert.equal(human.verdict, 'warn');
  assert.equal(human.handoff, null);
});

// ---------- hub cap and the new settings ----------

test('hub cap: off by default (43 and 55 stay), on per project it makes big components count less and says so', async () => {
  const f = await site();
  const human = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-12', actorKind: 'human' }, 'rovo', { settingsFor: settingsReader({ get: async () => null }) }));
  assert.equal(human.score, 43);
  const agent = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-12', taskKey: 'PAY-12' }, 'mcp', { settingsFor: settingsReader({ get: async () => null }) }));
  assert.equal(agent.score, 55);
  const on = settingsReader({ get: async (s) => (s === 'PAY' ? { reach: 1, guardHops: 2, denyTypes: ['decision', 'customer', 'incident', 'goal'], hubCap: true } : null) });
  const capped = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-12', actorKind: 'human' }, 'rovo', { settingsFor: on }));
  assert.equal(capped.score, 40);
  const cappedAgent = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-12', taskKey: 'PAY-12' }, 'mcp', { settingsFor: on }));
  assert.ok(cappedAgent.score < 55);
  assert.equal(cappedAgent.clearance.settings, 'project PAY settings: reach 1, guard 2 hops, protects decision, customer, incident, goal, big components count less');
  const other = settingsReader({ get: async (s) => (s === 'OPS' ? { ...RELAXED, hubCap: true } : null) });
  assert.equal(summary(await checkChangeVia(f.jira, { issueKey: 'PAY-12', actorKind: 'human' }, 'rovo', { settingsFor: other })).score, 43, 'another project’s hub cap does not touch PAY');
});

test('settings: hubCap and the daily budget are checked, optional, and kept when a page leaves them out', async () => {
  const base = { reach: 1, guardHops: 2, denyTypes: [] };
  assert.deepEqual(validateSettings({ ...base, hubCap: true, maxServiceChanges: '7', maxHighRisk: 0 }), { ...base, hubCap: true, maxServiceChanges: 7, maxHighRisk: 0, enforce: true });
  for (const hubCap of ['true', 1, 'on']) assert.throws(() => validateSettings({ ...base, hubCap }), /Hub cap must be on or off/);
  for (const maxServiceChanges of [-1, 101, 2.5, 'x', true]) assert.throws(() => validateSettings({ ...base, maxServiceChanges }), /Agent changes per service per day must be a whole number from 0 to 100/);
  for (const maxHighRisk of [-1, 501, '1e2']) assert.throws(() => validateSettings({ ...base, maxHighRisk }), /High-risk items per agent per day must be a whole number from 0 to 500/);
  assert.deepEqual([BUILT_IN.hubCap, BUILT_IN.maxServiceChanges, BUILT_IN.maxHighRisk], [false, 5, 20]);
  assert.deepEqual([STRICTEST.hubCap, STRICTEST.maxServiceChanges, STRICTEST.maxHighRisk], [false, 1, 1], 'a storage fault never widens the budget');
  const broken = await settingsReader({ get: async () => { throw new Error('down'); } })('PAY');
  assert.equal(broken.maxServiceChanges, 1);
  // The admin page: a save that leaves the new fields out keeps the saved ones.
  const ADMIN = '712020:99999999-0000-0000-0000-000000000000';
  let saved = [{ scope: 'PAY', reach: 1, guard_hops: 2, deny_types: '', hub_cap: 1, max_service_changes: 9, max_high_risk: 30 }];
  const deps = {
    jira: async () => ({ permissions: { ADMINISTER: { havePermission: true } } }),
    readSettings: async () => saved,
    saveSettings: async (v) => { saved = [{ scope: v.scope, reach: v.reach, guard_hops: v.guardHops, deny_types: v.denyTypes.join(','), hub_cap: v.hubCap ? 1 : 0, max_service_changes: v.maxServiceChanges, max_high_risk: v.maxHighRisk }]; },
    now: () => T0, log: () => {},
  };
  const r = await saveSettings({ payload: { scope: 'PAY', reach: 2, guardHops: 2, denyTypes: ['goal'] }, context: { moduleKey: ACTIVITY_MODULE, accountId: ADMIN } }, deps);
  assert.equal(r.ok, true);
  assert.deepEqual([r.reach, r.hubCap, r.maxServiceChanges, r.maxHighRisk], [2, true, 9, 30]);
  assert.match(r.text, /big components count less$/);
  const bad = await saveSettings({ payload: { scope: 'PAY', reach: 1, guardHops: 2, denyTypes: [], maxHighRisk: 999 }, context: { moduleKey: ACTIVITY_MODULE, accountId: ADMIN } }, deps);
  assert.equal(bad.ok, false);
  assert.match(bad.error, /from 0 to 500/);
});

// ---------- activity rows ----------

test('activity: lane opened, collision and lane released are rows, and collisions are counted in the summary', () => {
  const lanes = [
    { id: 1, issue_key: 'PAY-2', agent_id: A.accountId, kind: 'opened', other_issue: null, other_agent: null, shared: null, via: 'trigger', at_ms: T0 },
    { id: 2, issue_key: 'PAY-5', agent_id: B.accountId, kind: 'collision', other_issue: 'PAY-2', other_agent: A.accountId, shared: JSON.stringify(['PAY-3', 'PAY-4', 'PAY-7', 'PAY-8']), via: 'trigger', at_ms: T0 + 1000 },
    { id: 3, issue_key: 'PAY-2', agent_id: A.accountId, kind: 'released', other_issue: null, other_agent: null, shared: null, via: 'done', at_ms: T0 + 2000 },
  ];
  const rows = toRows({ lanes });
  const names = new Map([[A.accountId, 'Agent A']]);
  const out = rows.map((r) => describeRow(r, names));
  assert.deepEqual(out.map((r) => [r.kind, r.outcome, r.what, r.reason]), [
    ['lane', 'lane released', 'Lane released', 'Released: the work item is done'],
    ['lane', 'collision', 'Collision with Agent A on PAY-2', 'Overlaps PAY-3, PAY-4, PAY-7 and 1 more with the lane held on PAY-2'],
    ['lane', 'lane opened', 'Lane opened on assignment', ''],
  ]);
  assert.equal(summarize(rows, 7), 'Last 7 days: 0 agent checks, 0 stopped, 0 approved by a person, 1 lane collision.');
  assert.equal(summarize([], 7), 'Last 7 days: 0 agent checks, 0 stopped, 0 approved by a person.', 'unchanged without collisions');
});

// ---------- SQL migrations ----------

test('migrations: append only (v001..v011 unchanged), unique names, one statement each, and running them twice runs each once', () => {
  const pinned = [
    ['v001_verdicts', '5d9379628df5afd7'], ['v002_agent_verdicts', 'd83c081316bd8c38'], ['v003_validator_decisions', '94720c0a47ad0fa3'],
    ['v004_verdicts_actor_id', '217d60fe295204a1'], ['v005_verdicts_via', '88ac0144186e8a14'], ['v006_decisions_approved_by', 'c0e5c73c0dae5a91'],
    ['v007_decisions_score', '24fe189e07b5dafa'], ['v008_verdicts_created_idx', '0a8475608c015c9c'], ['v009_decisions_created_idx', '7312bdb7b4cb0b83'],
    ['v010_clearance_settings', '2d4ed3106de73344'], ['v011_agent_pause_events', 'a17ffd7063f5b079'],
  ];
  pinned.forEach(([name, hash], i) => {
    assert.equal(MIGRATIONS[i][0], name);
    assert.equal(createHash('sha256').update(MIGRATIONS[i][1]).digest('hex').slice(0, 16), hash, `${name} was edited after deployment`);
  });
  const names = MIGRATIONS.map(([name]) => name);
  assert.equal(new Set(names).size, names.length);
  names.forEach((name, i) => assert.match(name, new RegExp(`^v${String(i + 1).padStart(3, '0')}_[a-z_]+$`)));
  for (const [name, q] of MIGRATIONS) {
    assert.equal(q.includes(';'), false, `${name}: one statement`);
    if (/^\s*CREATE TABLE/i.test(q)) assert.match(q, /CREATE TABLE IF NOT EXISTS/, name);
  }
  for (const t of ['lanes', 'lane_events', 'agent_changes']) assert.ok(MIGRATIONS.some(([, q]) => q.includes(`CREATE TABLE IF NOT EXISTS ${t} (`)), t);
  // The runner (@forge/sql migrationRunner) records each name it ran and skips it next time.
  const ran = [];
  const done = new Set();
  const runAll = () => { for (const [name, q] of MIGRATIONS) if (!done.has(name)) { ran.push(q); done.add(name); } };
  runAll();
  runAll();
  assert.equal(ran.length, MIGRATIONS.length);
});

test('realtime: every lane ping is data-free and goes only to ouch-issue-<key> channels', async () => {
  const reg = registry();
  await reg.desk().start({ issueKey: 'PAY-2', agentId: A.accountId, nodes: [n('PAY-2', 'code'), n('PAY-3', 'service')], via: 'trigger' });
  reg.clock.t = T0 + 1;
  await reg.desk().start({ issueKey: 'PAY-5', agentId: B.accountId, nodes: [n('PAY-5', 'service'), n('PAY-3', 'service')], via: 'mcp' });
  reg.clock.t = T0 + 2;
  await reg.desk().release({ issueKey: 'PAY-2', why: 'done' });
  assert.ok(reg.rt.sent.length >= 4);
  for (const p of reg.rt.sent) {
    assert.match(p.channel, /^ouch-issue-PAY-\d+$/);
    assert.deepEqual(Object.keys(p.payload), ['phase']);
    assert.equal(p.payload.phase, 'lanes');
  }
  // A collision is reported once per pair, not on every refresh.
  reg.clock.t = T0 + 3;
  const collisions = reg.store.events.filter((e) => e.kind === 'collision');
  assert.equal(collisions.length, 1);
  await reg.desk().start({ issueKey: 'PAY-5', agentId: B.accountId, nodes: [n('PAY-3', 'service')], via: 'mcp' });
  assert.equal(reg.store.events.filter((e) => e.kind === 'collision').length, 1);
});
