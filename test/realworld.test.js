// Real-world evidence: the evaluation runs offline on the cached MariaDB Jira slice and is deterministic.
// Never touches the network: it reads data/realworld/ only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadCache, buildIndex, evaluate, nodeTypeOf, workChanges, makeBuilder, runPass, CONFIGS, RESULTS } from '../scripts/realworld-eval.mjs';

const cache = loadCache();
const idx = buildIndex(cache);
const res = evaluate(cache);

test('cache is the documented slice: one project, one JQL, under the request cap, no personal fields', () => {
  assert.equal(cache.source, 'https://jira.mariadb.org');
  assert.match(cache.jql, /^project = MDEV AND created >= "2021-01-01" AND created < "2026-01-01"/);
  assert.equal(cache.issues.length, cache.total);
  assert.ok(cache.requests <= 300);
  const FIELDS = ['c', 'cr', 'fv', 'k', 'l', 'ln', 'p', 'pa', 'r', 'rd', 's', 'st', 't'];
  for (const i of cache.issues) {
    assert.ok(i.k.startsWith('MDEV-'));
    assert.deepEqual(Object.keys(i).sort(), FIELDS, `${i.k} carries only the documented fields (no people)`);
  }
});

test('evaluation is deterministic and matches the recorded results file', () => {
  // Same pass twice on a subset (a full second run would double the test time).
  const subset = workChanges(idx).slice(0, 60);
  const once = runPass(idx, subset, { ...CONFIGS.B, q1: true, q2: true, q3: true });
  const twice = runPass(buildIndex(JSON.parse(JSON.stringify(cache))), subset, { ...CONFIGS.B, q1: true, q2: true, q3: true });
  assert.deepEqual(twice, once);
  // Across processes: this run equals data/realworld/results.json. If engine/risk.js changes on purpose,
  // rerun `node scripts/realworld-eval.mjs` and update docs/realworld-results.md.
  const recorded = JSON.parse(readFileSync(RESULTS, 'utf8'));
  assert.deepEqual(recorded.data, res.data);
  assert.deepEqual(recorded.q2, res.q2);
  assert.deepEqual(recorded.q1, res.q1);
  assert.deepEqual(recorded.q3, res.q3);
});

test('numbers quoted in docs/realworld-results.md match the evaluation', () => {
  const doc = readFileSync(new URL('../docs/realworld-results.md', import.meta.url), 'utf8');
  const has = (s) => assert.ok(doc.includes(s), `doc should contain "${s}"`);
  has(`${res.data.fetched} issues`);
  has(`${res.data.workChanges} changes`);
  const a = res.q2.A;
  has(`${a.pairsHit} of ${a.pairs}`);
  has(`${res.q3.A.agent.stop} of ${res.q3.A.changes}`);
});

test('mapping rules: only Blocker or Critical or regression-labelled bugs are incident-like', () => {
  assert.equal(nodeTypeOf('Bug', 'Critical'), 'incident');
  assert.equal(nodeTypeOf('Bug', 'Blocker'), 'incident');
  assert.equal(nodeTypeOf('Bug', 'Major', ['regression-11.2']), 'incident');
  assert.equal(nodeTypeOf('Bug', 'Major', ['beginner-friendly']), 'work');
  assert.equal(nodeTypeOf('Task', 'Critical'), 'work');
});

test('no time leakage: the graph at a change\'s cutoff holds only issues created before it', () => {
  const changes = workChanges(idx);
  const c = changes[Math.floor(changes.length / 2)];
  const b = makeBuilder(idx, CONFIGS.A.config);
  b.advanceTo(c.rdMs);
  for (const [id] of b.graph.nodes) {
    const i = idx.issues.get(id);
    if (i) assert.ok(i.crMs < c.rdMs, `${id} created after the cutoff`);
  }
  // The ground-truth "causes" link is never part of the scored walk: every regression hit is found by another route.
  for (const p of res.regressionPairsA) if (p.hit) assert.notEqual(p.hit.id, p.change);
});

test('sanity: radius counts are cumulative by hop and denominators are consistent', () => {
  for (const cfg of ['A', 'B']) {
    const h = res.q1[cfg].perHop;
    for (let i = 1; i < h.length; i++) assert.ok(h[i].nodes.median >= h[i - 1].nodes.median);
    assert.equal(res.q1[cfg].changes, res.data.workChanges);
  }
  const q = res.q2.A;
  assert.ok(q.pairsHit <= q.pairs && q.changesAnyHit <= q.changesWithRegression);
  assert.equal(Object.values(q.byHop).reduce((s, x) => s + x, 0), q.pairsHit);
  const v = res.q3.A;
  assert.equal(v.human.pass + v.human.warn + v.human.stop, v.changes);
  assert.equal(v.agent.pass + v.agent.warn + v.agent.stop, v.changes);
});
