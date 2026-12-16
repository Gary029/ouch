// Blind replay: the generator is deterministic and the evaluator is blind (no labels, no future).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generate, DEFAULT_SEED, HELDOUT_SEED, N_CHANGES, N_INCIDENTS } from '../scripts/replay-gen.mjs';
import { evaluate, score, run, snapshotAt } from '../scripts/replay-eval.mjs';

const { workspace, labels } = generate(DEFAULT_SEED);

test('same seed gives byte-identical workspace and labels; another seed differs', () => {
  const again = generate(DEFAULT_SEED);
  assert.equal(JSON.stringify(again.workspace), JSON.stringify(workspace));
  assert.equal(JSON.stringify(again.labels), JSON.stringify(labels));
  assert.notEqual(JSON.stringify(generate(DEFAULT_SEED + 1).workspace), JSON.stringify(workspace));
});

test('generated workspace has the promised shape: ~120 nodes, 40 changes, 8 incidents, every edge valid', () => {
  assert.ok(workspace.nodes.length >= 110 && workspace.nodes.length <= 130);
  assert.equal(workspace.changes.length, N_CHANGES);
  assert.equal(Object.values(labels.labels).filter((l) => l.causedIncident).length, N_INCIDENTS);
  const ids = new Set(workspace.nodes.map((n) => n.id));
  for (const e of workspace.edges) assert.ok(ids.has(e.from) && ids.has(e.to));
  for (const t of ['service', 'code', 'work', 'decision', 'incident', 'customer', 'goal', 'person', 'team', 'agent']) {
    assert.ok(workspace.nodes.some((n) => n.type === t), `has ${t}`);
  }
});

test('the workspace carries no ground truth or hidden causal variables', () => {
  const text = JSON.stringify(workspace);
  for (const leak of ['causedIncident', 'pIncident', 'outOfScope', 'fragility', 'propensity', 'incidentId']) {
    assert.ok(!text.includes(leak), `workspace must not contain ${leak}`);
  }
  for (const c of workspace.changes) assert.deepEqual(Object.keys(c).sort(), ['actor', 'at', 'epicenter', 'id']);
});

test('evaluate is a pure function of the workspace and refuses a labels argument', () => {
  assert.equal(evaluate.length, 1);
  const a = evaluate(workspace);
  const b = evaluate(JSON.parse(JSON.stringify(workspace)));
  assert.deepEqual(a, b);
  assert.throws(() => evaluate(workspace, {}, labels), /no labels/);
});

test('labels are loaded only after every verdict is recorded', () => {
  const calls = [];
  const out = run({
    loadWorkspace: () => (calls.push('workspace'), workspace),
    loadLabels: () => (calls.push('labels'), labels),
    log: (m) => calls.push(m),
  });
  assert.deepEqual(calls[0], 'workspace');
  assert.equal(calls[calls.length - 1], 'labels');
  assert.match(calls[calls.length - 2], /recorded 40 verdicts before opening the answer key/);
  assert.equal(out.verdicts.length, N_CHANGES);
  assert.ok(Object.isFrozen(out.verdicts));
});

test('no peeking at the future: removing everything after a change leaves its verdict unchanged', () => {
  const full = evaluate(workspace);
  for (const i of [0, 9, 19, 29, 39]) {
    const c = workspace.changes[i];
    const past = snapshotAt(workspace, c.at);
    for (const inc of past.incidents) assert.ok(inc.at < c.at);
    const truncated = { ...workspace, ...past, changes: [c] };
    const [v] = evaluate(truncated);
    assert.deepEqual(v, full[i], `${c.id} must not depend on later incidents`);
  }
});

test('score counts catches, false stops and precision from verdicts and labels only', () => {
  const verdicts = [
    { id: 'a', actor: 'human', verdict: 'stop', score: 90, breach: null },
    { id: 'b', actor: 'human', verdict: 'pass', score: 10, breach: null },
    { id: 'c', actor: 'agent', verdict: 'stop', score: 80, breach: 'outside-reach' },
    { id: 'd', actor: 'human', verdict: 'warn', score: 40, breach: null },
  ].map((v) => ({ ...v, matched: [], priorIncidents: 0, breakdown: { base: 0, incidents: 0 } }));
  const key = { labels: {
    a: { causedIncident: true }, b: { causedIncident: true },
    c: { causedIncident: false, outOfScope: true }, d: { causedIncident: false },
  } };
  const m = score(verdicts, key);
  assert.equal(m.caught, 1);
  assert.deepEqual(m.missed, ['b']);
  assert.equal(m.falseStops, 1);
  assert.equal(m.falseWarns, 1);
  assert.equal(m.precision, 1 / 3);
  assert.equal(m.recall, 0.5);
  assert.equal(m.agents.outOfScopeStopped, 1);
});

test('the held-out seed differs from the tuning seed and generates deterministically', () => {
  assert.notEqual(HELDOUT_SEED, DEFAULT_SEED);
  const a = generate(HELDOUT_SEED);
  const b = generate(HELDOUT_SEED);
  assert.equal(JSON.stringify(a.workspace), JSON.stringify(b.workspace));
  assert.equal(JSON.stringify(a.labels), JSON.stringify(b.labels));
  assert.notEqual(JSON.stringify(a.workspace), JSON.stringify(workspace));
});
