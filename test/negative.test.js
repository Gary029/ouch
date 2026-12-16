// Negative and edge cases: bad input, broken data, hostile sizes, failing Jira, unauthorised calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Graph, walk, assess, checkClearance, staleOnDecision, soleOwnership, nextExpert, truckFactor, articulationPoints } from '../engine/index.js';
import { buildGraph } from '../forge/src/graphSource.js';
import { seedDemo } from '../forge/src/seed.js';
import { fakeJira } from './fakeJira.js';

test('rejects nodes and edges that are malformed', () => {
  assert.throws(() => new Graph([{ id: 'a' }]), /id and type/);
  assert.throws(() => new Graph([{ type: 'work' }]), /id and type/);
  assert.throws(() => new Graph([{ id: 'a', type: 'work' }], [{ from: 'a', to: 'ghost' }]), /missing node/);
});

test('unknown epicenter is an error, not an empty pass', () => {
  const g = new Graph([{ id: 'a', type: 'work' }]);
  assert.throws(() => walk(g, 'nope'), /unknown epicenter/);
  assert.throws(() => assess(g, { epicenters: ['nope'], actor: { kind: 'human' } }), /unknown epicenter/);
});

test('an isolated item with nothing around it passes with score 0', () => {
  const g = new Graph([{ id: 'a', type: 'work' }]);
  const r = assess(g, { epicenters: ['a'], actor: { kind: 'human' } });
  assert.equal(r.score, 0);
  assert.equal(r.verdict, 'pass');
  assert.deepEqual(r.hits, []);
});

test('cycles and self-loops do not loop forever or double count', () => {
  const g = new Graph(
    [{ id: 'a', type: 'work' }, { id: 'b', type: 'customer' }, { id: 'c', type: 'goal' }],
    [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'a' }, { from: 'a', to: 'a' }],
  );
  const r = assess(g, { epicenters: ['a'], actor: { kind: 'human' } });
  assert.equal(r.hits.length, 2);
  assert.equal(r.hits.filter((h) => h.id === 'b').length, 1);
});

test('score is capped at 100 on a huge, dense blast radius', () => {
  const g = new Graph([{ id: 'x', type: 'code' }]);
  for (let i = 0; i < 500; i++) g.addNode({ id: `c${i}`, type: 'customer' }).addEdge({ from: 'x', to: `c${i}` });
  const r = assess(g, { epicenters: ['x'], actor: { kind: 'human' } });
  assert.equal(r.score, 100);
  assert.equal(r.verdict, 'stop');
});

test('unknown node types still count a little but never crash', () => {
  const g = new Graph([{ id: 'a', type: 'work' }, { id: 'z', type: 'spaceship' }], [{ from: 'a', to: 'z' }]);
  const r = assess(g, { epicenters: ['a'], actor: { kind: 'human' } });
  assert.equal(r.hits[0].type, 'spaceship');
  assert.ok(r.score >= 0);
});

test('an agent with no clearance configured is not given a free pass by accident', () => {
  const g = new Graph([{ id: 'a', type: 'work' }, { id: 'd', type: 'decision' }], [{ from: 'a', to: 'd' }]);
  assert.equal(checkClearance(g, ['a'], null), null);
  const empty = checkClearance(g, ['a'], { anchors: [], denyTypes: ['decision'] });
  assert.equal(empty.kind, 'outside-reach', 'no anchors means nothing is inside the clearance');
});

test('an agent touching something outside its reach is flagged even with no denied types near, but not stopped when impact is trivial', () => {
  const g = new Graph([{ id: 't', type: 'work' }, { id: 'u', type: 'work' }, { id: 'v', type: 'work' }], [{ from: 't', to: 'u' }, { from: 'u', to: 'v' }]);
  const clearance = { anchors: ['t'], reach: 1, denyTypes: [] };
  const r = assess(g, { epicenters: ['v'], actor: { kind: 'agent', clearance } });
  assert.equal(r.breach.kind, 'outside-reach');
  // v2: a breach is always at least a warn, so the verdict never contradicts the "Outside clearance" reason.
  assert.equal(r.verdict, 'warn', 'low impact: a breach alone warns but does not stop');
});

test('decision checks refuse non-decisions and handle missing versions', () => {
  const g = new Graph([{ id: 'w', type: 'work' }, { id: 'd', type: 'decision' }], [{ from: 'w', to: 'd', type: 'built_on' }]);
  assert.throws(() => staleOnDecision(g, 'w'), /not a decision/);
  assert.throws(() => staleOnDecision(g, 'ghost'), /not a decision/);
  assert.deepEqual(staleOnDecision(g, 'd'), [], 'no versions on either side: nothing is called stale');
});

test('knowledge checks on an empty graph return empty answers', () => {
  const g = new Graph();
  assert.deepEqual(soleOwnership(g, 'nobody'), []);
  assert.equal(nextExpert(g, 'nobody', []), null);
  assert.deepEqual(truckFactor(g), { factor: 0, removed: [] });
  assert.deepEqual(articulationPoints(g), []);
});

test('agents are never suggested as the next human expert', () => {
  const g = new Graph(
    [{ id: 'p', type: 'person' }, { id: 'bot', type: 'agent' }, { id: 'f', type: 'code' }, { id: 'x', type: 'work' }],
    [{ from: 'p', to: 'f', type: 'worked_on' }, { from: 'f', to: 'x' }, { from: 'bot', to: 'x', type: 'worked_on' }],
  );
  assert.equal(nextExpert(g, 'p', ['f']), null);
});

test('graph source skips linked issues it cannot read (deleted or no permission)', async () => {
  const f = fakeJira();
  const { keys } = await seedDemo(f.jira, {});
  f.issues.delete(keys['checkout']);
  const { graph } = await buildGraph(f.jira, keys['pay301']);
  assert.equal(graph.nodes.has(keys['checkout']), false);
  assert.ok(graph.nodes.size > 5);
});

test('graph source respects the issue cap on a huge site', async () => {
  const f = fakeJira();
  const { keys } = await seedDemo(f.jira, {});
  const { issues } = await buildGraph(f.jira, keys['pay301'], { maxIssues: 3 });
  assert.equal(issues.length, 3);
});

test('graph source ignores malformed ouch properties', async () => {
  const f = fakeJira();
  const { keys } = await seedDemo(f.jira, {});
  const i = f.issues.get(keys['pay301']);
  i.properties.ouch = { builtOn: { key: 'NOPE-1', version: 'x' }, path: 'not-an-array', people: [] };
  const { graph, incidents } = await buildGraph(f.jira, keys['pay301']);
  assert.ok(graph.nodes.has(keys['pay301']));
  assert.ok(incidents.every((x) => Array.isArray(x.path)));
});

test('a root issue that does not exist gives an empty graph, not a crash', async () => {
  const f = fakeJira();
  const { graph, issues } = await buildGraph(f.jira, 'PAY-999');
  assert.equal(issues.length, 0);
  assert.equal(graph.nodes.size, 0);
});

test('seed reports a clear error when Jira rejects the bulk create', async () => {
  const f = fakeJira();
  const failing = async (path, opts) => {
    if (path.startsWith('/rest/api/3/issue/bulk')) return { issues: [], errors: [{ status: 400, elementErrors: { errors: { summary: 'required' } } }] };
    return f.jira(path, opts);
  };
  await assert.rejects(seedDemo(failing, {}), /bulk create failed/);
});
