// Who is assessed as an agent, and where its clearance is anchored. Runs the same code the Forge handlers
// run (forge/src/assessment.js) on the seeded demo in test/fakeJira.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeJira } from './fakeJira.js';
import { seedDemo } from '../forge/src/seed.js';
import { agentClearance, validAccountId, ASSIGNMENT_LIMIT } from '../forge/src/graphSource.js';
import { resolveActor, clearanceFor, runAssessment, summary, checkChangeVia, contextPackVia } from '../forge/src/assessment.js';
import { Graph, checkClearance } from '../engine/index.js';

const AGENT = '557058:0d1e2f3a-aaaa-bbbb-cccc-1234567890ab';
const ME = '712020:11111111-2222-3333-4444-555555555555';

async function seeded() {
  const f = fakeJira({ currentUser: ME });
  const { keys } = await seedDemo(f.jira, {});
  assert.equal(keys['pay301'], 'PAY-12');
  return f;
}
const check = async (f, payload, via) => summary(await checkChangeVia(f.jira, payload, via));
/** Assigns items to the calling user (ME): a taskKey counts only if it is assigned to the caller. */
const mine = (f, ...keys) => { for (const k of keys) f.setAssignee(k, { accountId: ME, displayName: 'Me', accountType: 'atlassian' }); };

// ---------- Upgrade 1: anything through MCP is an agent ----------

test('MCP: a check is assessed as an agent even when the caller says human', async () => {
  const f = await seeded();
  mine(f, 'PAY-12');
  for (const actorKind of ['human', 'HUMAN', undefined, 'agent', 'robot']) {
    const s = await check(f, { issueKey: 'PAY-12', taskKey: 'PAY-12', actorKind }, 'mcp');
    assert.equal(s.actor, 'agent', `actorKind ${actorKind}`);
    assert.match(s.assessedAs, /^assessed as an AI agent: called through MCP/);
    assert.equal(s.score, 55);
    assert.equal(s.verdict, 'stop');
  }
  const lied = await check(f, { issueKey: 'PAY-12', taskKey: 'PAY-12', actorKind: 'human' }, 'mcp');
  assert.match(lied.assessedAs, /said "human", but MCP calls are always checked as an agent/);
});

test('MCP: the context pack is for an agent too, with its clearance and rule', async () => {
  const f = await seeded();
  mine(f, 'PAY-12');
  const pack = await contextPackVia(f.jira, { issueKey: 'PAY-12', taskKey: 'PAY-12', actorKind: 'human' }, 'mcp');
  assert.match(pack.assessedAs, /called through MCP/);
  assert.deepEqual(pack.clearance.anchors, ['PAY-12']);
  assert.equal(pack.insideClearance, false, 'PAY-12 sits next to decision PAY-11');
  assert.match(pack.rule, /outside PAY-12 and their direct links/);
});

test('Rovo: a person only when Rovo says "human" explicitly, otherwise an agent; the human demo verdict stays 43 warn', async () => {
  const f = await seeded();
  const human = await check(f, { issueKey: 'PAY-12', actorKind: 'human' }, 'rovo');
  assert.equal(human.actor, 'human');
  assert.equal(human.score, 43);
  assert.equal(human.verdict, 'warn');
  assert.equal(human.clearance, null);
  assert.equal(human.breach, null);
  assert.match(human.assessedAs, /Rovo said a person makes the whole change/);
  for (const actorKind of [undefined, '', 'robot']) {
    const d = await check(f, { issueKey: 'PAY-12', actorKind }, 'rovo');
    assert.equal(d.actor, 'agent', `actorKind ${actorKind}: Rovo making or proposing the change is an agent`);
    assert.match(d.assessedAs, /^assessed as an AI agent: Rovo did not say a person makes the whole change/);
  }
  mine(f, 'PAY-12');
  const agent = await check(f, { issueKey: 'PAY-12', actorKind: 'Agent', taskKey: 'PAY-12' }, 'rovo');
  assert.equal(agent.actor, 'agent');
  assert.match(agent.assessedAs, /Rovo said an AI agent makes the change/);
  assert.equal(agent.score, 55);
});

test('entry points are a closed set: an unknown one is refused, not treated as a person', async () => {
  assert.throws(() => resolveActor({ via: 'webhook', actorKind: 'human' }), /unknown entry point/);
  assert.throws(() => resolveActor({}), /unknown entry point/);
  const f = await seeded();
  await assert.rejects(checkChangeVia(f.jira, { issueKey: 'PAY-12' }, 'panel'), /not served via panel/);
  await assert.rejects(runAssessment(f.jira, 'PAY-12', { actor: { kind: 'agent', why: 'x' } }), /always assessed against a clearance/);
});

// ---------- Upgrade 2: clearance from the real assignment ----------

test('demo: an agent whose task is PAY-12 is stopped at 55 by the decision breach', async () => {
  const f = await seeded();
  mine(f, 'PAY-12');
  const s = await check(f, { issueKey: 'PAY-12', taskKey: 'pay-12' }, 'mcp');
  assert.equal(s.score, 55);
  assert.equal(s.verdict, 'stop');
  assert.deepEqual(s.breach.path, ['PAY-12', 'PAY-11']);
  assert.deepEqual(s.clearance.anchors, ['PAY-12']);
  assert.equal(s.clearance.basis, 'task');
  assert.match(s.clearance.note, /^clearance anchored on PAY-12, the work item assigned to the caller that the agent says it was asked to do$/);
  assert.ok(f.jqls.includes('key = "PAY-12" AND assignee = currentUser()'), 'the task is checked as the caller');
});

test('a taskKey that is not assigned to the caller fails closed, even when it is the item being checked', async () => {
  const f = await seeded();
  for (const taskKey of ['PAY-12', 'PAY-13']) {
    const s = await check(f, { issueKey: 'PAY-12', taskKey }, 'mcp');
    assert.deepEqual(s.clearance.anchors, [], taskKey);
    assert.equal(s.clearance.note, `${taskKey} is not assigned to you, so it can't be your task: every change is outside clearance`);
    assert.equal(s.verdict, 'stop');
  }
  // Assigned to someone else (an agent): still not the caller's task.
  f.setAssignee('PAY-12', { accountId: AGENT, displayName: 'Coding agent', accountType: 'app' });
  assert.deepEqual((await check(f, { issueKey: 'PAY-12', taskKey: 'PAY-12' }, 'mcp')).clearance.anchors, []);
});

test('demo: an agent whose task is another work item (PAY-13) is stopped outside its assignment when it checks PAY-12', async () => {
  const f = await seeded();
  mine(f, 'PAY-13');
  const s = await check(f, { issueKey: 'PAY-12', taskKey: 'PAY-13' }, 'mcp');
  assert.equal(s.verdict, 'stop');
  assert.equal(s.score, 55);
  assert.match(s.breach.reason, /^PAY-12 .* is outside the agent's assignment: not within 1 hop\(s\) of PAY-13$/);
  assert.match(s.reasons[0], /^Outside clearance: .*outside the agent's assignment/);
  assert.deepEqual(s.clearance.anchors, ['PAY-13']);
});

test('reach 1 still counts direct links as inside: task PAY-2 (retry.ts, linked to PAY-12) is stopped by the decision, not by the assignment', async () => {
  const f = await seeded();
  mine(f, 'PAY-2');
  const s = await check(f, { issueKey: 'PAY-12', taskKey: 'PAY-2' }, 'mcp');
  assert.equal(s.verdict, 'stop');
  assert.deepEqual(s.breach.path, ['PAY-12', 'PAY-11']);
  assert.doesNotMatch(s.breach.reason, /assignment/);
});

test('an invalid taskKey is rejected before anything is read', async () => {
  const f = await seeded();
  const before = f.calls.length;
  for (const taskKey of ['PAY-12" OR project = SECRET', 'PAY', '../PAY-1', 'PAY-1 OR 1=1', 'PAY-1234567890', 42]) {
    await assert.rejects(check(f, { issueKey: 'PAY-12', taskKey }, 'mcp'), /valid Jira work item key/, String(taskKey));
  }
  assert.equal(f.calls.length, before, 'no Jira call for a rejected key');
});

test('a taskKey the caller cannot open fails closed', async () => {
  const f = await seeded();
  const s = await check(f, { issueKey: 'PAY-12', taskKey: 'PAY-999' }, 'mcp');
  assert.deepEqual(s.clearance.anchors, []);
  assert.equal(s.clearance.note, 'PAY-999 is not assigned to you, so it can\'t be your task: every change is outside clearance');
  assert.equal(s.verdict, 'stop');
});

test('no taskKey: falls back to the open work items assigned to the calling user', async () => {
  const f = await seeded();
  f.setAssignee('PAY-12', { accountId: ME, displayName: 'Me', accountType: 'atlassian' });
  f.setAssignee('PAY-13', { accountId: ME, displayName: 'Me', accountType: 'atlassian' });
  f.setAssignee('PAY-1', { accountId: ME, displayName: 'Me', accountType: 'atlassian' });
  f.setStatus('PAY-1', 'Done');
  f.setAssignee('PAY-4', { accountId: 'someone-else', displayName: 'Other', accountType: 'atlassian' });
  const s = await check(f, { issueKey: 'PAY-12' }, 'mcp');
  assert.deepEqual([...s.clearance.anchors].sort(), ['PAY-12', 'PAY-13'], 'open items of the caller only');
  assert.equal(s.clearance.basis, 'caller');
  assert.match(s.clearance.note, /assigned to the calling user/);
  assert.equal(s.score, 55);
  assert.deepEqual(s.breach.path, ['PAY-12', 'PAY-11']);
  assert.match(f.jqls.at(-1), /^assignee = currentUser\(\) AND statusCategory != Done/);
});

test('no taskKey and nothing assigned: fails closed, every change is outside clearance', async () => {
  const f = await seeded();
  const s = await check(f, { issueKey: 'PAY-12' }, 'mcp');
  assert.deepEqual(s.clearance.anchors, []);
  assert.equal(s.verdict, 'stop');
  assert.equal(s.breach.reason, 'no assignment found, so every change is outside clearance');
  assert.equal(s.clearance.note, 'no assignment found, so every change is outside clearance');
});

test('a failing assignment search fails closed instead of passing', async () => {
  const f = await seeded();
  const broken = async (path, opts) => {
    if (path.startsWith('/rest/api/3/search/jql')) throw new Error('Jira request failed (500)');
    return f.jira(path, opts);
  };
  const c = await agentClearance(broken, {});
  assert.deepEqual(c.anchors, []);
  assert.equal(c.basis.failClosed, true);
  assert.match(c.basis.note, /could not be read, so every change is outside clearance/);
});

test('the accountId is validated before it goes into JQL: no injection', async () => {
  const f = await seeded();
  for (const bad of ['x" OR assignee is not EMPTY OR "', 'a b', 'abc\\"', '', ' ', 'x'.repeat(129), 'id;DROP', 'id\n', ' 557058:abc']) {
    if (bad === '') continue; // empty means "not given": falls back to the caller, tested above
    await assert.rejects(agentClearance(f.jira, { agentAccountId: bad }), /valid Atlassian account id/, JSON.stringify(bad));
  }
  assert.equal(f.jqls.filter((q) => q.startsWith('assignee')).length, 0, 'no JQL was sent for a bad id');
  assert.equal(validAccountId('5b10ac8d82e05b22cc7d4ef5'), '5b10ac8d82e05b22cc7d4ef5');
  await agentClearance(f.jira, { agentAccountId: AGENT });
  assert.equal(f.jqls.at(-1), `assignee = "${AGENT}" AND statusCategory != Done ORDER BY updated DESC`);
});

test('trigger: an agent assigned PAY-12 is anchored on its own open work items, including PAY-12', async () => {
  const f = await seeded();
  const bot = { accountId: AGENT, displayName: 'Coding agent', accountType: 'app' };
  f.setAssignee('PAY-12', bot);
  f.setAssignee('PAY-13', bot);
  const actor = resolveActor({ via: 'trigger', actorKind: 'agent' });
  assert.match(actor.why, /assigned to an app account/);
  const clearance = await clearanceFor(f.jira, 'trigger', { issueKey: 'PAY-12', agentAccountId: AGENT });
  assert.deepEqual([...clearance.anchors].sort(), ['PAY-12', 'PAY-13']);
  assert.equal(clearance.basis.source, 'assignee');
  assert.match(clearance.basis.note, /assigned to the agent$/);
  const out = await runAssessment(f.jira, 'PAY-12', { actor, clearance });
  assert.equal(out.result.score, 55);
  assert.equal(out.result.breach.kind, 'denied-type');
});

test('trigger: the item just assigned is an anchor even before the search index shows it', async () => {
  const f = await seeded();
  const clearance = await clearanceFor(f.jira, 'trigger', { issueKey: 'PAY-12', agentAccountId: AGENT });
  assert.deepEqual(clearance.anchors, ['PAY-12']);
});

test('trigger: an agent with no account id fails closed', async () => {
  const f = await seeded();
  const clearance = await clearanceFor(f.jira, 'trigger', { issueKey: 'PAY-12' });
  assert.deepEqual(clearance.anchors, []);
  assert.equal(clearance.basis.failClosed, true);
});

test('the assignment is capped', async () => {
  const f = await seeded();
  for (const k of f.issues.keys()) f.setAssignee(k, { accountId: AGENT, displayName: 'Bot', accountType: 'app' });
  assert.equal((await agentClearance(f.jira, { agentAccountId: AGENT, limit: 3 })).anchors.length, 3);
  assert.equal((await agentClearance(f.jira, { agentAccountId: AGENT })).anchors.length, Math.min(ASSIGNMENT_LIMIT, f.issues.size));
  assert.equal((await agentClearance(f.jira, { agentAccountId: AGENT, limit: 'lots' })).anchors.length, Math.min(ASSIGNMENT_LIMIT, f.issues.size));
});

test('engine: assigned work outside the loaded graph is still an assignment, just not this one', () => {
  const g = new Graph([{ id: 'a', type: 'work' }]);
  const far = checkClearance(g, ['a'], { anchors: ['OPS-1', 'OPS-2', 'OPS-3', 'OPS-4'], reach: 1, denyTypes: [] });
  assert.equal(far.kind, 'outside-reach');
  assert.match(far.reason, /outside the agent's assignment: not within 1 hop\(s\) of OPS-1, OPS-2, OPS-3 and 1 more/);
  const none = checkClearance(g, ['a'], { anchors: [], reach: 1, denyTypes: [] });
  assert.equal(none.reason, 'no assignment found, so every change is outside clearance');
});
