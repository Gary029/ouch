import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  Graph, walk, pathTo, assess, staleOnDecision, soleOwnership, nextExpert, truckFactor, articulationPoints,
} from '../engine/index.js';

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
