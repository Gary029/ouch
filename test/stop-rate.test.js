// Stop rate (docs/stop-rate.md): the clearance options the study evaluated, and that the doc is the recorded run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Graph, checkClearance } from '../engine/index.js';
import { generate, DEFAULT_SEED } from '../scripts/replay-gen.mjs';
import { evaluate, score } from '../scripts/replay-eval.mjs';
import { seedCounts, markdown } from '../scripts/stop-rate.mjs';

// w is the change: built on decision d (current version 3), linked to x (linked to an incident) and to a service;
// its assignee p also worked on another decision dq.
const g = new Graph(
  [
    { id: 'w', type: 'work' }, { id: 'x', type: 'work' }, { id: 'p', type: 'person' },
    { id: 'd', type: 'decision', attrs: { version: 3 } }, { id: 'inc', type: 'incident' }, { id: 'dq', type: 'decision', attrs: { version: 1 } },
    { id: 'svc', type: 'service' }, { id: 'up', type: 'service' }, { id: 'inc2', type: 'incident' },
  ],
  [
    { from: 'w', to: 'd', type: 'built_on', attrs: { version: 3 } },
    { from: 'w', to: 'x', type: 'relates' }, { from: 'x', to: 'inc', type: 'relates' },
    { from: 'p', to: 'w', type: 'worked_on' }, { from: 'p', to: 'dq', type: 'worked_on' },
    { from: 'w', to: 'svc', type: 'relates' }, { from: 'svc', to: 'up', type: 'depends_on' }, { from: 'up', to: 'inc2', type: 'caused' },
  ],
);
const base = { anchors: ['w'], reach: 1, guardHops: 2 };

test('clearance options: defaults unchanged; decisions rule skips only a decision the change is built on at its current version', () => {
  assert.equal(checkClearance(g, ['w'], { ...base, denyTypes: ['decision'] }).node, 'd', 'default: the built-on decision counts');
  assert.equal(checkClearance(g, ['w'], { ...base, denyTypes: ['decision'], decisions: 'skip-current' }).node, 'dq', 'current built-on skipped; dq still reached through the person');
  const stale = new Graph([...g.nodes.values()], g.edges.map((e) => (e.type === 'built_on' ? { ...e, attrs: { version: 2 } } : e)));
  assert.equal(checkClearance(stale, ['w'], { ...base, denyTypes: ['decision'], decisions: 'skip-current' }).node, 'd', 'a stale built-on decision still counts');
  assert.equal(checkClearance(stale, ['w'], { ...base, denyTypes: ['decision'], decisions: 'skip-stale' }).node, 'dq');
  assert.throws(() => checkClearance(g, ['w'], { ...base, denyTypes: ['decision'], decisions: 'nope' }), /unknown decisions rule/);
});

test('clearance options: guardVia no-context never walks through a person; impact follows the directed impact walk', () => {
  const dec = { ...base, denyTypes: ['decision'], decisions: 'skip-current' };
  assert.equal(checkClearance(g, ['w'], { ...dec, guardVia: 'no-context' }), null, 'dq is only reachable through the person p');
  const inc = { ...base, denyTypes: ['incident'] };
  assert.equal(checkClearance(g, ['w'], inc).node, 'inc', 'any link: the incident 2 hops away through x');
  // Impact: x is a work item, not a conduit by default, so the walk stops there; w -> svc -> up flows against
  // depends_on (svc depends on up, so impact runs up -> svc, not svc -> up).
  assert.equal(checkClearance(g, ['w'], { ...inc, guardVia: 'impact' }), null);
  assert.equal(checkClearance(g, ['w'], { ...inc, guardVia: 'impact' }, { conduits: ['code', 'service', 'work'] }).node, 'inc');
  assert.throws(() => checkClearance(g, ['w'], { ...inc, guardVia: 'nope' }), /unknown guardVia/);
});

test('stop-rate script: its default variant agrees with the replay on held agent moves', () => {
  const { workspace, labels } = generate(DEFAULT_SEED);
  const m = score(evaluate(workspace), labels);
  const c = seedCounts(DEFAULT_SEED).base;
  assert.equal(c.oos, m.agents.outOfScope);
  assert.equal(c.oosHeld, m.agents.outOfScopeHeld);
  assert.equal(c.inTaskHeld, m.agents.inScopeHeld);
  assert.equal(c.oos + c.inTask, m.agents.changes);
});

test('docs/stop-rate.md is the recorded run (data/stop-rate.json); the default keeps the demo and the out-of-task rule', () => {
  const r = JSON.parse(readFileSync(new URL('../data/stop-rate.json', import.meta.url), 'utf8'));
  const doc = readFileSync(new URL('../docs/stop-rate.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(doc, markdown(r), 'rerun `node scripts/stop-rate.mjs` after changing the engine or the script');
  assert.equal(r.demo.base.ok, true);
  assert.equal(r.demo.base.at, 'PAY-11');
  assert.equal(r.demo.human, '43 warn');
  assert.ok(r.fresh.base.oosHeld >= 115 && r.confirm.base.oosHeld >= 115);
});
