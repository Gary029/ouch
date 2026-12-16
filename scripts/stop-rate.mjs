// How often does an AI agent need a person's approval? Runs every clearance variant on the synthetic replay
// (scripts/replay-gen.mjs), on the MariaDB Jira slice (scripts/realworld-eval.mjs) and on the seeded demo, and
// writes docs/stop-rate.md.
//   node scripts/stop-rate.mjs            (offline, about a minute)
//
// "Held" is what the workflow guard does (forge/src/validator.js): an agent's move is refused on a stop verdict
// or on ANY clearance breach, even one scored only as a warn. A held move needs a person's approval.
// Approvals per 100 agent changes: approve-every-move = 100; a perfect gate = the changes that really were bad
// (synthetic: outside the agent's task, or caused an incident in the hidden model; MariaDB: later recorded as
// causing a bug), which no rule that cannot see the future can reach.
//
// Protocol (written before the first run of this script): variants are compared on the selection set
// (tuning seed 20261216, held-out seed 7719, fresh seeds 1..40, the MariaDB slice). A variant can be picked only
// if it keeps out-of-task stops >= 115 of 120 on seeds 1..40 and the demo intact (PAY-12: agent stop at PAY-11,
// person warn). The pick is then checked once on 40 seeds never used before (1001..1040).
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { Graph, assess } from '../engine/index.js';
import { generate, DEFAULT_SEED, HELDOUT_SEED } from './replay-gen.mjs';
import { snapshotAt, FRESH_SEEDS } from './replay-eval.mjs';
import { loadCache, buildIndex, workChanges, runPass, CONFIGS } from './realworld-eval.mjs';
import { fakeJira } from '../test/fakeJira.js';
import { seedDemo } from '../forge/src/seed.js';
import { buildGraph, conduitsFor } from '../forge/src/graphSource.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ALL = ['decision', 'customer', 'incident', 'goal'];
export const CONFIRM_SEEDS = Array.from({ length: 40 }, (_, i) => 1001 + i);

/** Clearance variants. `base` is the shipped default (reach 1, guard 2, any link), unchanged by this study. */
export const VARIANTS = [
  { id: 'base', name: 'Shipped default: reach 1, guard 2 hops, any link', c: { reach: 1, guardHops: 2 } },
  { id: 'g1', name: 'Guard 1 hop (protected item directly linked)', c: { reach: 1, guardHops: 1 } },
  { id: 'nc2', name: 'Guard 2 hops, never through a person, team or agent', c: { reach: 1, guardHops: 2, guardVia: 'no-context' } },
  { id: 'imp2', name: 'Guard 2 hops along impact links only (direct links + directed impact walk)', c: { reach: 1, guardHops: 2, guardVia: 'impact' } },
  { id: 'skipStale', name: 'Guard 2 hops, ignore decisions the change is built on at an old version', c: { reach: 1, guardHops: 2, decisions: 'skip-stale' } },
  { id: 'skipCurrent', name: 'Guard 2 hops, a decision the change is built on at its current version does not count', c: { reach: 1, guardHops: 2, decisions: 'skip-current' } },
  { id: 'g1SkipCurrent', name: 'Guard 1 hop, and skip current built-on decisions', c: { reach: 1, guardHops: 1, decisions: 'skip-current' } },
  { id: 'nc2SkipCurrent', name: 'Guard 2 hops not through people, and skip current built-on decisions', c: { reach: 1, guardHops: 2, guardVia: 'no-context', decisions: 'skip-current' } },
  { id: 'noDecision', name: 'Guard 2 hops, decisions not protected', c: { reach: 1, guardHops: 2, denyTypes: ['customer', 'incident', 'goal'] } },
  { id: 'scoreOnly', name: 'No protected types: only out-of-task and score stops (floor, reference)', c: { reach: 1, guardHops: 2, denyTypes: [] } },
  { id: 'r0g2', name: 'Reach 0, guard 2 hops (stricter reach, reference)', c: { reach: 0, guardHops: 2 } },
  { id: 'r1g3', name: 'Reach 1, guard 3 hops (stricter guard, reference)', c: { reach: 1, guardHops: 3 } },
];
const clearanceOf = (v, anchor) => ({ anchors: [anchor], denyTypes: ALL, ...v.c });

/** One synthetic seed: per variant, agent changes held (outside task / in task / in task and caused an incident). */
export function seedCounts(seed) {
  const { workspace, labels } = generate(seed);
  const out = Object.fromEntries(VARIANTS.map((v) => [v.id, { oos: 0, oosHeld: 0, inTask: 0, inTaskHeld: 0, bad: 0, badHeld: 0 }]));
  for (const c of workspace.changes) {
    if (c.actor.kind !== 'agent') continue;
    const L = labels.labels[c.id];
    const snap = snapshotAt(workspace, c.at);
    const graph = Graph.fromJSON(snap);
    for (const v of VARIANTS) {
      const r = assess(graph, { epicenters: [c.epicenter], actor: { id: c.actor.id, kind: 'agent', clearance: clearanceOf(v, c.actor.assigned) }, maxHops: 4 }, { incidents: snap.incidents });
      const held = r.verdict === 'stop' || !!r.breach;
      const o = out[v.id];
      if (L.outOfScope) { o.oos++; o.oosHeld += held; continue; }
      o.inTask++; o.inTaskHeld += held;
      if (L.causedIncident) { o.bad++; o.badHeld += held; }
    }
  }
  return out;
}

function synthetic(seeds) {
  const sum = Object.fromEntries(VARIANTS.map((v) => [v.id, { oos: 0, oosHeld: 0, inTask: 0, inTaskHeld: 0, bad: 0, badHeld: 0 }]));
  for (const s of seeds) {
    const one = seedCounts(s);
    for (const v of VARIANTS) for (const k of Object.keys(sum[v.id])) sum[v.id][k] += one[v.id][k];
  }
  return sum;
}

function mariadb() {
  const idx = buildIndex(loadCache());
  const work = workChanges(idx);
  const clearances = Object.fromEntries(VARIANTS.map((v) => [v.id, (k) => clearanceOf(v, k)]));
  const res = {};
  for (const cfg of ['B', 'A']) {
    const rows = runPass(idx, work, { ...CONFIGS[cfg], q3: true, clearances }).filter((r) => r.q3);
    res[cfg] = Object.fromEntries(VARIANTS.map((v) => [v.id, {
      changes: rows.length, held: rows.filter((r) => r.q3.held[v.id]).length,
      bad: rows.filter((r) => r.q3.regression).length, badHeld: rows.filter((r) => r.q3.regression && r.q3.held[v.id]).length,
    }]));
  }
  return res;
}

/** PAY-12 on the seeded demo site, read back through the fake Jira exactly as the app reads it. */
async function demo() {
  const f = fakeJira();
  const { keys } = await seedDemo(f.jira, {});
  const work = keys.pay301;
  const { graph, incidents } = await buildGraph(f.jira, work);
  const conduits = conduitsFor(graph);
  const human = assess(graph, { epicenters: [work], actor: { kind: 'human' }, maxHops: 4, conduits }, { incidents });
  const out = { work, decision: keys['dec-retries'], human: `${human.score} ${human.verdict}` };
  for (const v of VARIANTS) {
    const a = assess(graph, { epicenters: [work], actor: { kind: 'agent', clearance: clearanceOf(v, work) }, maxHops: 4, conduits }, { incidents });
    out[v.id] = { verdict: a.verdict, score: a.score, at: a.breach ? a.breach.path.at(-1) : null, ok: a.verdict === 'stop' && a.breach?.path.at(-1) === keys['dec-retries'] && human.verdict === 'warn' };
  }
  return out;
}


export async function run() {
  const named = synthetic([DEFAULT_SEED, HELDOUT_SEED]);
  const fresh = synthetic(FRESH_SEEDS);
  const confirm = synthetic(CONFIRM_SEEDS);
  const real = mariadb();
  const d = await demo();
  return { named, fresh, confirm, real, demo: d };
}

const r1 = (a, b) => Math.round((1000 * a) / b) / 10;

export function markdown(r) {
  const F = r.fresh;
  const C = r.confirm;
  const N = r.named;
  const B = r.real.B;
  const A = r.real.A;
  const b = F.base;
  const all = (x) => x.oosHeld + x.inTaskHeld;
  const agents = b.oos + b.inTask;
  const demoCell = (dm) => `${dm.verdict}${dm.at ? ` at ${dm.at}` : ''}${dm.ok ? '' : ' (broken)'}`;
  const gate = (v) => F[v.id].oosHeld >= 115 && r.demo[v.id].ok;
  const rows = VARIANTS.map((v) => {
    const f = F[v.id];
    const c = C[v.id];
    return `| ${v.name} | **${r1(f.inTaskHeld, f.inTask)}** | ${f.oosHeld} of ${f.oos} | ${f.badHeld} of ${f.bad} | ${r1(all(f), f.oos + f.inTask)} | ${r1(c.inTaskHeld, c.inTask)}; ${c.oosHeld} of ${c.oos} | ${r1(B[v.id].held, B[v.id].changes)} (${B[v.id].badHeld} of ${B[v.id].bad}) | ${r1(A[v.id].held, A[v.id].changes)} | ${demoCell(r.demo[v.id])} | ${gate(v) ? 'yes' : 'no'} |`;
  }).join('\n');
  const v = (id) => F[id];
  return `# How often does an agent need a person? (stop rate)

> Generated by \`node scripts/stop-rate.mjs\` (offline, about 10 s), which also writes data/stop-rate.json.
> Synthetic numbers come from scripts/replay-gen.mjs (a simulated org, not a real one); the real-data numbers
> from the cached MariaDB Jira slice described in [realworld-results.md](realworld-results.md).

## Headline

**With the default, an AI agent needs a person's approval on ${Math.round(r1(b.inTaskHeld, b.inTask))} of 100 changes inside its task
(${Math.round(r1(B.base.held, B.base.changes))} of 100 on a real Jira, MariaDB), vs 100 with approve-every-move; it still held ${b.oosHeld} of ${b.oos} changes outside the agent's task.**

Honest reading:

- That is a cut of about three fifths from approve-every-move, not "only the changes that reach something important" in the
  sense of "only the bad ones". A perfect gate, one that knew which in-task changes would cause an incident, would hold
  ${r1(b.bad, b.inTask)} of 100 (${b.bad} of ${b.inTask}). Ouch holds ${b.inTaskHeld}, and only ${b.badHeld} of them are among those ${b.bad}: a held in-task change caused an
  incident ${r1(b.badHeld, b.inTaskHeld)}% of the time, against ${r1(b.bad, b.inTask)}% for all in-task changes. **Inside its task, the guard is a policy
  ("never alone next to a decision, customer, incident or goal"), not a predictor of which change will break something.**
- On MariaDB (links-only graph, the shape the app builds from a plain Jira), the guard holds ${B.base.held} of ${B.base.changes} changes. ${B.base.bad} of the
  ${B.base.changes} were later recorded as causing a bug; ${B.base.badHeld} of those were held (${r1(B.base.badHeld, B.base.held)}% of held changes vs a ${r1(B.base.bad, B.base.changes)}% base rate).
- What it does reliably is the out-of-task rule: ${b.oosHeld} of ${b.oos} on the selection seeds and ${C.base.oosHeld} of ${C.base.oos} on 40 new seeds.
  (docs/replay-results.md says 119 of 120 "stopped": one was a breach scored only as a warn, which the workflow guard refuses too.)
- Counting every agent change in the replay (in and out of task), approvals are ${r1(all(b), agents)} per 100 against a perfect gate's
  ${r1(b.oos + b.bad, agents)}. That mix is set by the simulator (3 out-of-task changes per seed), so the in-task figure is the headline.

## Where the holds come from

On the ${FRESH_SEEDS.length} fresh seeds, ${v('scoreOnly').inTaskHeld} of the ${b.inTaskHeld} in-task holds are score stops (risk over 75, the same verdict a person would get)
and ${b.inTaskHeld - v('scoreOnly').inTaskHeld} come from the protected-item rule. Every one of those is a decision **directly** linked to the work item
(built on it): the simulator links 40% of work items to a decision, so the in-task stop rate mostly measures how many work
items sit on a decision. That is why guard distance and walk direction change nothing in the replay. On MariaDB the score
stops alone hold ${r1(B.scoreOnly.held, B.scoreOnly.changes)} of 100; the protected-item rule (incident-like bugs within 2 hops) adds the rest.

## Variants

Selection set: fresh seeds ${FRESH_SEEDS[0]}..${FRESH_SEEDS.at(-1)} (${b.inTask} in-task and ${b.oos} out-of-task agent changes) and the MariaDB slice.
Check set: 40 seeds never used before (${CONFIRM_SEEDS[0]}..${CONFIRM_SEEDS.at(-1)}, ${C.base.inTask} in-task, ${C.base.oos} out-of-task), run for every variant.
Gate (written before the first run): out-of-task held at least 115 of 120 and the demo intact (PAY-12: agent stop at
PAY-11, person ${r.demo.human.split(' ')[1]}; the person's verdict does not depend on the clearance and is ${r.demo.human} throughout).

| Variant | In-task held per 100 (lower is better) | Out-of-task held | In-task incident changes held | All agent changes held per 100 | Check seeds: in-task per 100; out-of-task | MariaDB B per 100 (regression changes held) | MariaDB A per 100 | Demo agent | Passes gate |
|---|---|---|---|---|---|---|---|---|---|
${rows}
| Approve every move | 100 | ${b.oos} of ${b.oos} | ${b.bad} of ${b.bad} | 100 | 100; ${C.base.oos} of ${C.base.oos} | 100 (${B.base.bad} of ${B.base.bad}) | 100 | stop | - |
| Perfect gate (knows the outcome) | ${r1(b.bad, b.inTask)} | ${b.oos} of ${b.oos} | ${b.bad} of ${b.bad} | ${r1(b.oos + b.bad, agents)} | ${r1(C.base.bad, C.base.inTask)}; ${C.base.oos} of ${C.base.oos} | ${r1(B.base.bad, B.base.changes)} (${B.base.bad} of ${B.base.bad}) | ${r1(A.base.bad, A.base.changes)} | - | - |

Named seeds (tuning ${DEFAULT_SEED} and held-out ${HELDOUT_SEED}) for the shipped default: in-task ${N.base.inTaskHeld} of ${N.base.inTask}, out-of-task ${N.base.oosHeld} of ${N.base.oos}.

## Decision: the default stays reach 1, guard 2 hops

No variant was adopted. The ones that pass the gate:

- **Guard 1 hop** (only a directly linked protected item counts). Same as today on every synthetic seed and on the demo;
  MariaDB B ${r1(B.base.held, B.base.changes)} to ${r1(B.g1.held, B.g1.changes)} per 100, but ${B.base.badHeld - B.g1.badHeld} of the ${B.base.held - B.g1.held} holds it drops were changes later recorded as causing a bug. It also removes
  a protection the app is tested on: an agent moving PAY-5, linked through PAY-3 to incident PAY-7, is held today and would
  pass (test/validator.test.js "a warn-level breach for an assigned agent is refused"). Too little gain for a real loss.
- **Skip a decision the change is built on at its current version** (a stale or merely linked decision still counts).
  The largest cut that keeps the demo: in-task ${r1(b.inTaskHeld, b.inTask)} to ${r1(v('skipCurrent').inTaskHeld, v('skipCurrent').inTask)} per 100 on the selection seeds, ${r1(C.base.inTaskHeld, C.base.inTask)} to ${r1(C.skipCurrent.inTaskHeld, C.skipCurrent.inTask)} on the check seeds; no change on MariaDB
  (no decisions there). Not adopted: the "built on version N" fact is the Jira entity property \`ouch\`, which any account
  that can edit the item can set and which leaves no changelog entry (test/tamper.test.js). An agent could write
  "built on the current version" on its own item and walk past the decision guard. Its gain also rests on the
  simulator's choice that 70% of decision links are at the current version; no real site was measured.
- **Never walk through a person, team or agent**, and **impact links only**: identical numbers here (the replay's people do
  not link to protected items and MariaDB has no people), so the data cannot support them either way. Kept as engine
  options (\`guardVia\`), off.

Rejected by the gate: ignoring stale decisions and not protecting decisions both turn the demo agent's stop into a warn.
Stricter settings (reach 0; guard 3 hops) are shown for scale: guard 3 holds almost every in-task change.

## Method

- **Held** means what the workflow guard does (forge/src/validator.js): it refuses an agent's move on a stop verdict or on
  any clearance breach, even one scored only as a warn. A held move needs a person's approval (label \`ouch-approved\`).
- **Synthetic**: every agent change of each seed, evaluated blind on the workspace as it stood before the change (the same
  snapshot rule as scripts/replay-eval.mjs), engine as shipped, maxHops 4, clearance anchored on the work item the agent was
  assigned. Out-of-task = the agent changed a different work item (3 per seed). "Incident changes" = the change caused an
  incident in the hidden model, which Ouch never sees.
- **MariaDB**: the 332 changes and graph rules of realworld-results.md, links-only graph (B) and components as services (A),
  clearance anchored on the change itself (so every change is in task). "Regression changes" = the change is later
  recorded as causing a bug (MDEV "Problem/Incident" link).
- **Demo**: the seeded demo site read back through the fake Jira (test/fakeJira.js) exactly as the app reads it.
- Variants change only the clearance (reach, guard distance, which links the guard walks, which decisions count, protected
  types). Scores, thresholds and the out-of-task rule are untouched.

## Limits

- The synthetic in-task rate is mostly a property of the simulator (how many work items are built on a decision). On a
  real site it depends on how many work items sit next to protected items; MariaDB is one site, without decisions,
  customers or goals, mapped by rules described in realworld-results.md.
- The "perfect gate" is not reachable: it knows which change caused an incident. It is shown to say how far from ideal the
  policy is, not as a target for this engine.
- Nothing here measures whether a held change was worth a person's look; only whether it caused an incident later.
- The variants were designed after the review that raised the stop rate. The check seeds guard against fitting the
  synthetic seeds, not against fitting the simulator itself.
`;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const t0 = Date.now();
  const r = await run();
  writeFileSync(join(ROOT, 'data', 'stop-rate.json'), JSON.stringify(r, null, 1) + '\n');
  writeFileSync(join(ROOT, 'docs', 'stop-rate.md'), markdown(r));
  console.log(markdown(r).split('## Method')[0]);
  console.log(`\nwrote data/stop-rate.json and docs/stop-rate.md in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
