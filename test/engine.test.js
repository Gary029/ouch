import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  Graph, walk, pathTo, assess, squash, incidentEvidence, staleOnDecision, soleOwnership, nextExpert, truckFactor, articulationPoints,
} from '../engine/index.js';
import { conduitsFor } from '../forge/src/graphSource.js';

const demo = JSON.parse(readFileSync(new URL('../data/demo-workspace.json', import.meta.url)));
const g = Graph.fromJSON(demo);
const ctx = { incidents: demo.incidents };

test('walk is bounded by hops and explains every hit with a path', () => {
  const w = walk(g, 'pr418', { maxHops: 2 });
  assert.equal(w.dist.get('payments-api'), 2);
  assert.equal(w.dist.has('sup'), false, 'customer tickets are 4 hops away');
  assert.deepEqual(pathTo(w, 'payments-api'), ['pr418', 'retry', 'payments-api']);
});

test('fan-out cap keeps the heaviest nodes', () => {
  const big = new Graph([{ id: 'x', type: 'code' }]);
  for (let i = 0; i < 50; i++) big.addNode({ id: `w${i}`, type: 'work' }).addEdge({ from: 'x', to: `w${i}` });
  big.addNode({ id: 'c', type: 'customer' }).addEdge({ from: 'x', to: 'c' });
  const w = walk(big, 'x', { maxHops: 1, fanoutCap: 5, weightOf: (n) => (n.type === 'customer' ? 9 : 1) });
  assert.equal(w.truncated, true);
  assert.equal(w.dist.has('c'), true);
  assert.equal(w.dist.size, 6);
});

test('a human PR on the incident path is warned, not stopped', () => {
  const r = assess(g, { epicenters: ['pr418'], actor: { id: 'sarah', kind: 'human' }, maxHops: 4 }, ctx);
  assert.equal(r.verdict, 'warn', JSON.stringify(r.breakdown));
  assert.equal(r.incidents[0].id, 'inc212');
  assert.ok(r.reasons.some((x) => x.includes('INC-212')));
});

test('the same PR from an agent outside its clearance is stopped, with the path as the reason', () => {
  const clearance = { anchors: ['pay301'], reach: 1, denyTypes: ['decision', 'customer', 'incident'], guardHops: 2 };
  const r = assess(g, { epicenters: ['pr418'], actor: { id: 'agent-code', kind: 'agent', clearance }, maxHops: 4 }, ctx);
  assert.equal(r.verdict, 'stop');
  assert.equal(r.breach.kind, 'denied-type');
  assert.equal(r.breach.node, 'dec-retries');
  assert.deepEqual(r.breach.path, ['pr418', 'dec-retries']);
});

test('an agent change inside its clearance passes', () => {
  const small = new Graph(
    [{ id: 't', type: 'work' }, { id: 'doc', type: 'page' }, { id: 'a', type: 'agent' }],
    [{ from: 't', to: 'doc' }, { from: 'a', to: 't' }],
  );
  const clearance = { anchors: ['t'], reach: 1, denyTypes: ['customer', 'decision'], guardHops: 2 };
  const r = assess(small, { epicenters: ['doc'], actor: { id: 'a', kind: 'agent', clearance } });
  assert.equal(r.breach, null);
  assert.equal(r.verdict, 'pass');
});

test('editing a decision flags everything built on the older version', () => {
  const stale = staleOnDecision(g, 'dec-retries').map((s) => s.id);
  assert.deepEqual(stale, ['pay301', 'pay305', 'pr418']);
});

test('if Sarah leaves, the retry code and runbook go dark and Budi is next', () => {
  const dark = soleOwnership(g, 'sarah').map((s) => s.id);
  assert.deepEqual(dark, ['pay301', 'retry', 'runbook']);
  assert.equal(nextExpert(g, 'sarah', dark).id, 'budi');
});

test('truck factor and articulation points', () => {
  assert.ok(truckFactor(g).factor >= 1);
  assert.ok(articulationPoints(g).includes('payments-api'));
});

test('verdicts are deterministic', () => {
  const a = assess(g, { epicenters: ['pr418'], actor: { kind: 'human' }, maxHops: 4 }, ctx);
  const b = assess(g, { epicenters: ['pr418'], actor: { kind: 'human' }, maxHops: 4 }, ctx);
  assert.deepEqual(a, b);
});

// ---------- engine v2: directed propagation, anchored incidents, no saturation ----------

test('impact does not travel through people or teams', () => {
  const g2 = new Graph(
    [{ id: 'w', type: 'work' }, { id: 'f', type: 'code' }, { id: 'p', type: 'person' }, { id: 't', type: 'team' }, { id: 'other', type: 'service' }, { id: 'c', type: 'customer' }],
    [{ from: 'w', to: 'f', type: 'changes' }, { from: 'p', to: 'f', type: 'worked_on' }, { from: 'p', to: 't', type: 'member_of' }, { from: 't', to: 'other', type: 'handles' }, { from: 'other', to: 'c', type: 'affects' }],
  );
  const r = assess(g2, { epicenters: ['w'], actor: { kind: 'human' }, maxHops: 6 });
  assert.ok(r.hits.some((h) => h.id === 'p'), 'the person is shown as context');
  assert.equal(r.hits.find((h) => h.id === 'p').contribution, 0);
  assert.equal(r.hits.some((h) => h.id === 'c'), false, 'a customer reachable only through a person is not impact');
});

test('failure flows from a provider to its consumers along depends_on, not back up', () => {
  const g2 = new Graph(
    [{ id: 'f', type: 'code' }, { id: 'prov', type: 'service' }, { id: 'cons', type: 'service' }, { id: 'c1', type: 'customer' }, { id: 'up', type: 'service' }, { id: 'c2', type: 'customer' }],
    [{ from: 'f', to: 'prov', type: 'part_of' }, { from: 'cons', to: 'prov', type: 'depends_on' }, { from: 'cons', to: 'c1', type: 'affects' },
     { from: 'prov', to: 'up', type: 'depends_on' }, { from: 'up', to: 'c2', type: 'affects' }],
  );
  const r = assess(g2, { epicenters: ['f'], actor: { kind: 'human' }, maxHops: 4 });
  const ids = r.hits.map((h) => h.id);
  assert.ok(ids.includes('c1'), 'consumer customers are hit');
  assert.ok(!ids.includes('up') && !ids.includes('c2'), 'a provider of the changed service is not hit');
  assert.deepEqual(r.hits.find((h) => h.id === 'c1').path, ['f', 'prov', 'cons', 'c1']);
});

test('a past incident counts only if it starts at something the change touches', () => {
  const g2 = new Graph(
    [{ id: 'w', type: 'work' }, { id: 'f1', type: 'code' }, { id: 'f2', type: 'code' }, { id: 'f3', type: 'code' }, { id: 's', type: 'service' }, { id: 's3', type: 'service' }, { id: 'i', type: 'incident' }],
    [{ from: 'w', to: 'f1', type: 'changes' }, { from: 'f1', to: 's', type: 'part_of' }, { from: 'f2', to: 's', type: 'part_of' }, { from: 'f3', to: 's3', type: 'part_of' }, { from: 's', to: 's3', type: 'related' }, { from: 's3', to: 'i', type: 'caused' }],
  );
  const incidents = [
    { id: 'same-file', label: 'A', path: ['f1', 's', 's3', 'i'] },
    { id: 'same-service', label: 'B', path: ['f2', 's', 's3', 'i'] },
    { id: 'elsewhere', label: 'C', path: ['f3', 's3', 'i'] },
  ];
  const r = assess(g2, { epicenters: ['w'], actor: { kind: 'human' }, maxHops: 4 }, { incidents });
  assert.deepEqual(r.incidents.map((m) => [m.id, m.anchor]), [['same-file', 1], ['same-service', 0.5]]);
});

test('the score has diminishing returns and stays below the cap for a busy but ordinary change', () => {
  assert.equal(squash(0), 0);
  assert.ok(squash(200) - squash(100) < squash(100) - squash(0));
  assert.equal(squash(1e6), 100);
  const r = assess(g, { epicenters: ['pr418'], actor: { kind: 'human' }, maxHops: 4 }, ctx);
  assert.ok(r.score < 100);
  const b = r.breakdown;
  assert.ok(Math.abs(b.base + b.incidents + b.breach - r.score) < 0.05, 'the panel breakdown adds up to the score');
});

test('repeat incidents from the same service count once; from the same file each counts', () => {
  const m = (anchor, weight) => ({ anchor, weight });
  assert.equal(incidentEvidence([m(0.5, 0.5), m(0.5, 0.5), m(0.5, 0.5)]), 0.5);
  assert.equal(incidentEvidence([m(1, 1), m(1, 1), m(0.5, 0.5)]), 2.5);
});

test('demo from the work item: human is warned (score >= 38), the agent is stopped', () => {
  const human = assess(g, { epicenters: ['pay301'], actor: { kind: 'human' }, maxHops: 4 }, ctx);
  assert.equal(human.verdict, 'warn');
  assert.ok(human.score >= 38, `score ${human.score}`);
  assert.ok(human.reasons.some((x) => x.includes('INC-212')));
  assert.ok(human.hits.some((h) => h.id === 'sup'), 'customer tickets are reached through Checkout');
  const clearance = { anchors: ['pay301'], reach: 1, denyTypes: ['decision', 'customer', 'incident', 'goal'], guardHops: 2 };
  const agent = assess(g, { epicenters: ['pay301'], actor: { kind: 'agent', clearance }, maxHops: 4 }, ctx);
  assert.equal(agent.verdict, 'stop');
  assert.equal(agent.breach.node, 'dec-retries');
});

test('labelled site walks through code and services only; an unlabelled site falls back to work items as conduits', () => {
  assert.deepEqual(conduitsFor(g), ['code', 'service'], 'the demo is labelled');
  const plain = new Graph(
    [{ id: 'W0', type: 'work' }, { id: 'W1', type: 'work' }, { id: 'W2', type: 'work' }, { id: 'W3', type: 'work' }, { id: 'C', type: 'customer' }],
    [{ from: 'W0', to: 'W1' }, { from: 'W1', to: 'W2' }, { from: 'W2', to: 'W3' }, { from: 'W3', to: 'C' }],
  );
  const change = { epicenters: ['W0'], actor: { kind: 'human' }, maxHops: 4 };
  const strict = assess(plain, change);
  assert.deepEqual(strict.hits.map((h) => h.id), ['W1'], 'default: work items are end points');
  const conduits = conduitsFor(plain);
  assert.deepEqual(conduits, ['code', 'service', 'work']);
  const fallback = assess(plain, { ...change, conduits });
  assert.deepEqual(fallback.hits.find((h) => h.id === 'C').path, ['W0', 'W1', 'W2', 'W3', 'C']);
  assert.ok(fallback.score > strict.score);
});
