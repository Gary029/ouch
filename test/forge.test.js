import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeJira } from './fakeJira.js';
import { seedDemo } from '../forge/src/seed.js';
import { buildGraph, defaultClearance } from '../forge/src/graphSource.js';
import { assess, staleOnDecision, soleOwnership } from '../engine/index.js';

async function seeded() {
  const f = fakeJira();
  const out = await seedDemo(f.jira, {});
  return { ...f, keys: out.keys, out };
}

test('seed writes every artifact once and is idempotent', async () => {
  const { jira, out, issues } = await seeded();
  assert.equal(out.created, 14);
  assert.ok(out.links > 10);
  const again = await seedDemo(jira, {});
  assert.equal(again.created, 0);
  assert.equal(issues.size, 14);
  const reset = await seedDemo(jira, { reset: true });
  assert.equal(reset.created, 14);
});

test('graph read back from Jira reproduces the demo verdicts', async () => {
  const { jira, keys } = await seeded();
  const work = keys['pay301'];
  const { graph, incidents } = await buildGraph(jira, work);
  assert.equal(graph.node(keys['dec-retries']).type, 'decision');
  assert.equal(incidents.length, 1);

  const human = assess(graph, { epicenters: [work], actor: { kind: 'human' }, maxHops: 4 }, { incidents });
  assert.notEqual(human.verdict, 'pass');

  const agent = assess(graph, { epicenters: [work], actor: { kind: 'agent', clearance: defaultClearance(work) }, maxHops: 4 }, { incidents });
  assert.equal(agent.verdict, 'stop');
  assert.equal(agent.breach.node, keys['dec-retries']);
  assert.ok(agent.score > human.score);
});

test('decision drift and single points survive the round trip through Jira', async () => {
  const { jira, keys } = await seeded();
  const { graph } = await buildGraph(jira, keys['dec-retries']);
  const stale = staleOnDecision(graph, keys['dec-retries']).map((s) => s.id).sort();
  assert.deepEqual(stale, [keys['pay301'], keys['pay305'], keys['pr418']].sort());
  const dark = soleOwnership(graph, 'demo:sarah').map((s) => s.id).sort();
  assert.deepEqual(dark, [keys['pay301'], keys['retry'], keys['runbook']].sort());
});

test('an app account assignee is read as an agent', async () => {
  const f = await seeded();
  f.setAssignee(f.keys['pay301'], { accountId: 'abc', displayName: 'Coding agent', accountType: 'app' });
  const { graph } = await buildGraph(f.jira, f.keys['pay301']);
  assert.equal(graph.node('user:abc').type, 'agent');
});
