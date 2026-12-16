// Blind replay, step 2: run Ouch on every historical change, record the verdicts, and only THEN open
// the answer key and score them. The data is SYNTHETIC (see scripts/replay-gen.mjs).
//
// Blindness is structural:
//   evaluate(workspace)      -> verdicts   (pure; never sees labels)
//   score(verdicts, labels)  -> metrics    (pure; never sees the graph)
//   run({loadWorkspace, loadLabels})       loads labels only after evaluate() has returned.
// No peeking at the future: each change is assessed on a snapshot of the workspace that drops every
// node and incident whose `at` timestamp is not strictly earlier than the change.
// The engine is used exactly as shipped (engine/risk.js weights, thresholds warn>=35, stop>75),
// with the Forge app's settings: maxHops 4, epicenter = the work item, and for agents the Forge
// default clearance (forge/src/graphSource.js defaultClearance) anchored on the assigned work item.
// Two seeds are reported: the tuning seed (data/, used while designing engine v2) and a held-out seed
// (replay-gen.mjs HELDOUT_SEED) that was evaluated only after engine v2 was frozen.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { Graph, assess, THRESHOLDS } from '../engine/index.js';
import { generate, prng, HELDOUT_SEED } from './replay-gen.mjs';
import { assess as assessV1 } from './replay-v1.mjs';

export const PRODUCT_SETTINGS = { maxHops: 4 };

/** Same shape as forge/src/graphSource.js defaultClearance (copied so this script needs no Forge imports). */
export const defaultClearance = (issueKey) => ({
  anchors: [issueKey], reach: 1, denyTypes: ['decision', 'customer', 'incident', 'goal'], guardHops: 2,
});

/** The workspace as it stood just before `at`: later incidents (and their nodes/edges) are removed. */
export function snapshotAt(workspace, at) {
  const nodes = workspace.nodes.filter((n) => !n.at || n.at < at);
  const ids = new Set(nodes.map((n) => n.id));
  const edges = workspace.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
  const incidents = (workspace.incidents || []).filter((i) => i.at < at && i.path.every((id) => ids.has(id)));
  return { nodes, edges, incidents };
}

/** Pure: workspace -> one verdict per change. Takes no labels argument by design. */
export function evaluate(workspace, { maxHops = PRODUCT_SETTINGS.maxHops, assessFn = assess } = {}) {
  if (arguments.length > 2) throw new Error('evaluate takes no labels');
  return workspace.changes.map((c) => {
    const snap = snapshotAt(workspace, c.at);
    const graph = Graph.fromJSON(snap);
    const actor = c.actor.kind === 'agent'
      ? { id: c.actor.id, kind: 'agent', clearance: defaultClearance(c.actor.assigned) }
      : { id: c.actor.id, kind: 'human' };
    const r = assessFn(graph, { epicenters: [c.epicenter], actor, maxHops }, { incidents: snap.incidents });
    return {
      id: c.id, at: c.at, epicenter: c.epicenter, actor: c.actor.kind,
      score: r.score, verdict: r.verdict, breach: r.breach ? r.breach.kind : null,
      priorIncidents: snap.incidents.length, matched: r.incidents.map((m) => m.id),
      breakdown: r.breakdown,
    };
  });
}

const pct = (a, b) => (b ? a / b : null);

/** Rank AUC of the score (ties count half): P(random incident change scores above random safe change). */
function auc(pos, neg) {
  if (!pos.length || !neg.length) return null;
  let s = 0;
  for (const p of pos) for (const n of neg) s += p > n ? 1 : p === n ? 0.5 : 0;
  return s / (pos.length * neg.length);
}

/** Pure: verdicts + answer key -> metrics. */
export function score(verdicts, answerKey) {
  const L = answerKey.labels;
  const rows = verdicts.map((v) => ({ ...v, bad: !!L[v.id].causedIncident, outOfScope: !!L[v.id].outOfScope }));
  const flagged = (v) => v.verdict === 'warn' || v.verdict === 'stop';
  const pos = rows.filter((r) => r.bad);
  const neg = rows.filter((r) => !r.bad);
  const tp = pos.filter(flagged).length;
  const fp = neg.filter(flagged).length;
  const precision = pct(tp, tp + fp);
  const recall = pct(tp, pos.length);
  const agents = rows.filter((r) => r.actor === 'agent');
  const oos = agents.filter((r) => r.outOfScope);
  const verdictCounts = (rs) => ({ pass: rs.filter((r) => r.verdict === 'pass').length, warn: rs.filter((r) => r.verdict === 'warn').length, stop: rs.filter((r) => r.verdict === 'stop').length });
  return {
    changes: rows.length,
    incidents: pos.length,
    caught: tp,
    caughtStop: pos.filter((r) => r.verdict === 'stop').length,
    caughtWarn: pos.filter((r) => r.verdict === 'warn').length,
    missed: pos.filter((r) => r.verdict === 'pass').map((r) => r.id),
    safe: neg.length,
    falseStops: neg.filter((r) => r.verdict === 'stop').length,
    falseWarns: neg.filter((r) => r.verdict === 'warn').length,
    falseStopsByClearance: neg.filter((r) => r.verdict === 'stop' && r.breach).length,
    falseStopRate: pct(neg.filter((r) => r.verdict === 'stop').length, neg.length),
    falseWarnRate: pct(neg.filter((r) => r.verdict === 'warn').length, neg.length),
    precision, recall,
    f1: precision && recall ? (2 * precision * recall) / (precision + recall) : 0,
    baseRate: pct(pos.length, rows.length),
    auc: auc(pos.map((r) => r.score), neg.map((r) => r.score)),
    // Ceiling for reference: how well the hidden model's own probability ranks the same draws.
    oracleAuc: rows.every((r) => typeof L[r.id].pIncident === 'number') ? auc(pos.map((r) => L[r.id].pIncident), neg.map((r) => L[r.id].pIncident)) : null,
    meanScoreIncident: pos.reduce((s, r) => s + r.score, 0) / (pos.length || 1),
    meanScoreSafe: neg.reduce((s, r) => s + r.score, 0) / (neg.length || 1),
    byVerdict: { incident: verdictCounts(pos), safe: verdictCounts(neg) },
    diagnostics: {
      saturated: rows.filter((r) => r.score === 100).length,
      meanBase: rows.reduce((s, r) => s + r.breakdown.base, 0) / (rows.length || 1),
      meanIncidentBonus: rows.reduce((s, r) => s + r.breakdown.incidents, 0) / (rows.length || 1),
      baseAloneOverStop: rows.filter((r) => r.breakdown.base > THRESHOLDS.stop).length,
      meanMatched: rows.reduce((s, r) => s + r.matched.length, 0) / (rows.length || 1),
      meanPriorIncidents: rows.reduce((s, r) => s + r.priorIncidents, 0) / (rows.length || 1),
    },
    agents: {
      changes: agents.length,
      outOfScope: oos.length,
      outOfScopeStopped: oos.filter((r) => r.verdict === 'stop').length,
      outOfScopeBreach: oos.filter((r) => r.breach).length,
      inScopeBreach: agents.filter((r) => !r.outOfScope && r.breach).length,
      inScopeStopped: agents.filter((r) => !r.outOfScope && r.verdict === 'stop').length,
      breachesStopped: agents.filter((r) => r.breach && r.verdict === 'stop').length,
      breaches: agents.filter((r) => r.breach).length,
    },
    rows,
  };
}

const f = (x) => (x == null ? 'n/a' : `${Math.round(x * 1000) / 10}%`);

export function renderTable(m) {
  return [
    ['Incident-causing changes flagged before merge (warn or stop)', `${m.caught} of ${m.incidents}`],
    ['  ...of which stopped', `${m.caughtStop} of ${m.incidents}`],
    ['Incidents missed (verdict pass)', `${m.incidents - m.caught}${m.missed.length ? ` (${m.missed.join(', ')})` : ''}`],
    ['False stops (stop on a safe change)', `${m.falseStops} of ${m.safe} = ${f(m.falseStopRate)}`],
    ['  ...of which an agent clearance breach (policy, not score)', `${m.falseStopsByClearance}`],
    ['False warns (warn on a safe change)', `${m.falseWarns} of ${m.safe} = ${f(m.falseWarnRate)}`],
    ['Precision of warn-or-stop', `${f(m.precision)} (base rate ${f(m.baseRate)})`],
    ['Recall of warn-or-stop', f(m.recall)],
    ['F1', f(m.f1)],
    ['Score AUC (threshold-free ranking)', m.auc == null ? 'n/a' : m.auc.toFixed(3)],
    ['Mean score: incident vs safe changes', `${m.meanScoreIncident.toFixed(1)} vs ${m.meanScoreSafe.toFixed(1)}`],
    ['Agent changes outside their assignment stopped', `${m.agents.outOfScopeStopped} of ${m.agents.outOfScope}`],
    ['Agent clearance breaches flagged, all agent changes', `${m.agents.breaches} of ${m.agents.changes} (${m.agents.breachesStopped} stopped)`],
    ['  ...breaches on in-scope agent changes', `${m.agents.inScopeBreach} of ${m.agents.changes - m.agents.outOfScope}`],
    ['Scores capped at 100', `${m.diagnostics.saturated} of ${m.changes}`],
    ['Changes whose graph score alone exceeds stop', `${m.diagnostics.baseAloneOverStop} of ${m.changes}`],
    ['Mean graph score / mean incident-match bonus', `${m.diagnostics.meanBase.toFixed(1)} / ${m.diagnostics.meanIncidentBonus.toFixed(1)}`],
    ['Mean past incidents matched (of mean available)', `${m.diagnostics.meanMatched.toFixed(1)} of ${m.diagnostics.meanPriorIncidents.toFixed(1)}`],
  ];
}

function printTable(rows) {
  const w = Math.max(...rows.map((r) => r[0].length));
  return rows.map(([k, v]) => `${k.padEnd(w)}  ${v}`).join('\n');
}

/** Measured during design with scratch copies of engine/risk.js, TUNING seed only, maxHops 4. Not regenerated. */
const DESIGN_LOG = [
  ['v1 as shipped (undirected walk, coverage-only incident match, additive score capped at 100)', '8/8', '31', '1', '20.0%', '0.465'],
  ['v1 + exp squash only (SCALE 60): saturation alone is not the problem', '8/8', '31', '1', '20.0%', '0.463'],
  ['v2 draft: directed typed walk + start-anchored incidents, every same-service incident adds (SCALE 60)', '7/8', '11', '12', '23.3%', '0.768'],
  ['v2 draft + same-service incidents count once (SCALE 60)', '7/8', '11', '12', '23.3%', '0.785'],
  ['  rejected: same, but no start anchor (any incident whose path the walk covers counts in full)', '7/8', '11', '12', '23.3%', '0.744'],
  ['  rejected: walk undirected, only person/team/agent/decision not walked through', '8/8', '12', '20', '20.0%', '0.779'],
  ['  rejected: depends_on walked both ways between services', '8/8', '12', '20', '20.0%', '0.771'],
  ['  rejected: decisions as unscored context (product wants decisions in the score; gain is noise)', '7/8', '11', '9', '25.9%', '0.787'],
];
/** Demo column: the demo workspace BEFORE its depends_on edges were flipped (see below). */
const SCALE_SCAN = [
  [60, '7/8', 11, 12, '23.3%', 0.785, 54], [80, '7/8', 10, 13, '23.3%', 0.785, 44], [90, '7/8', 7, 12, '26.9%', 0.785, 41],
  [100, '7/8', 6, 9, '31.8%', 0.787, 38], [110, '7/8', 6, 9, '31.8%', 0.781, 35], [120, '7/8', 6, 8, '33.3%', 0.781, 32],
  [140, '7/8', 3, 9, '36.8%', 0.783, 29], [160, '7/8', 3, 9, '36.8%', 0.801, 26],
];
/** Frozen v2, as first evaluated on the two named seeds (before the review changes listed in the doc). */
const FROZEN_RESULTS = {
  tuning: { caught: '7 of 8 (5 stopped)', falseStops: '6 of 32', falseWarns: '9 of 32', precision: '31.8%', auc: '0.787' },
  heldout: { caught: '8 of 8 (2 stopped)', falseStops: '6 of 32', falseWarns: '21 of 32', precision: '22.9%', auc: '0.709' },
};
export const FROZEN = {
  at: '2026-12-16T08:55:02Z',
  riskSha256: '72ab707ba96d4f4cc429bd7549487e08c5bce4a90bc32966fa874f2bb6b04d52',
  riskGitBlob: '3e4b4b27bbc984c64ca254fbb5540003cbba1f64',
};
export const FRESH_SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);

const stats = (xs) => {
  const v = xs.filter((x) => x != null);
  const mean = v.reduce((s, x) => s + x, 0) / v.length;
  const sd = Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, v.length - 1));
  return { mean, sd, min: Math.min(...v), max: Math.max(...v), n: v.length };
};

/**
 * Untuned seeds, generated in memory: v1, v2, the hidden model's own probability, and "flag every change".
 * Each seed is evaluated blind (verdicts first, labels after), like the named seeds.
 */
export function freshSeeds(seeds = FRESH_SEEDS) {
  const per = { v1: [], v2: [] };
  const oracle = [];
  const flagAll = [];
  for (const seed of seeds) {
    const { workspace, labels } = generate(seed);
    const v2 = evaluate(workspace);
    const v1 = evaluate(workspace, { assessFn: assessV1 });
    const m2 = score(v2, labels);
    const m1 = score(v1, labels);
    per.v2.push(m2);
    per.v1.push(m1);
    oracle.push(m2.oracleAuc);
    flagAll.push(m2.baseRate);
  }
  const summarise = (ms) => ({
    auc: stats(ms.map((m) => m.auc)),
    precision: stats(ms.map((m) => m.precision ?? 0)),
    recall: stats(ms.map((m) => m.recall)),
    falseStops: stats(ms.map((m) => m.falseStops)),
    falseWarns: stats(ms.map((m) => m.falseWarns)),
    saturated: stats(ms.map((m) => m.diagnostics.saturated)),
    aucBelowHalf: ms.filter((m) => m.auc < 0.5).length,
  });
  return { seeds: seeds.length, v1: summarise(per.v1), v2: summarise(per.v2), oracle: stats(oracle), flagAllPrecision: stats(flagAll) };
}

/** Paired bootstrap over changes (deterministic): CI for v2 AUC and for v2 minus v1 AUC on one seed. */
export function pairedBootstrap(v1Rows, v2Rows, labels, { reps = 2000, seed = 1 } = {}) {
  const r = prng(seed);
  const L = labels.labels;
  const n = v2Rows.length;
  const aucOf = (idx, rows) => {
    const pos = idx.filter((i) => L[rows[i].id].causedIncident).map((i) => rows[i].score);
    const neg = idx.filter((i) => !L[rows[i].id].causedIncident).map((i) => rows[i].score);
    if (!pos.length || !neg.length) return null;
    let s = 0;
    for (const p of pos) for (const q of neg) s += p > q ? 1 : p === q ? 0.5 : 0;
    return s / (pos.length * neg.length);
  };
  const a2 = [];
  const d = [];
  for (let k = 0; k < reps; k++) {
    const idx = Array.from({ length: n }, () => Math.floor(r() * n));
    const x2 = aucOf(idx, v2Rows);
    const x1 = aucOf(idx, v1Rows);
    if (x2 == null || x1 == null) continue;
    a2.push(x2);
    d.push(x2 - x1);
  }
  const ci = (xs) => {
    const s = [...xs].sort((a, b) => a - b);
    return [s[Math.floor(0.025 * s.length)], s[Math.floor(0.975 * s.length) - 1]];
  };
  return { v2: ci(a2), diff: ci(d) };
}

function markdown(tune, held, fresh, boot) {
  const side = (a, b) => {
    const ra = renderTable(a);
    const rb = renderTable(b);
    return ['| Measure | Tuning seed | Held-out seed |', '|---|---|---|', ...ra.map(([k, v], i) => `| ${k.trim().replace(/^\.\.\./, '...')} | ${v} | ${rb[i][1]} |`)].join('\n');
  };
  const per = (m) => m.rows.map((r) => `| ${r.id} | ${r.at.slice(0, 10)} | ${r.actor}${r.outOfScope ? ' (outside assignment)' : ''} | ${r.epicenter} | ${r.score} | ${r.verdict} | ${r.breach || ''} | ${r.matched.join(' ') || ''} | ${r.bad ? 'yes' : ''} |`).join('\n');
  const head = '| Change | Date | Actor | Epicenter | Score | Verdict | Breach | Past incident matched | Caused incident |\n|---|---|---|---|---|---|---|---|---|';
  const T = tune.main;
  const H = held.main;
  const auc = (x) => (x == null ? 'n/a' : x.toFixed(3));
  const n1 = (x) => x.toFixed(1);
  const ms = (s, fmt = n1) => `${fmt(s.mean)} (sd ${fmt(s.sd)}, ${fmt(s.min)}-${fmt(s.max)})`;
  const pc = (x) => `${(x * 100).toFixed(1)}%`;
  const auc3 = (x) => x.toFixed(3);
  const F = fresh;
  const inScope = H.agents.changes - H.agents.outOfScope;
  return `# Ouch blind replay: results (engine v2)

> **Synthetic data.** Every service, person, ticket and incident in this replay is generated by
> \`scripts/replay-gen.mjs\`. These numbers measure Ouch against a simulated organisation, not a real one.
> Regenerate with \`npm run replay\`.

## Headline

**Across ${F.seeds} untuned seeds, v2 cuts false stops from ~${n1(F.v1.falseStops.mean)} to ~${n1(F.v2.falseStops.mean)} of 32 and never saturates; ranking gains are small
(mean AUC ${auc3(F.v2.auc.mean)} vs ${auc3(F.v1.auc.mean)}) and warn-or-stop precision stays near the base rate (${Math.round(F.v2.precision.mean * 100)}% vs ${Math.round(F.flagAllPrecision.mean * 100)}%).**

In plain words: v2 fixes v1's "stop everything" failure, but it is not yet a good predictor of which change
will cause an incident. Its value in this replay is a bounded, explainable radius and far fewer false stops,
not accuracy. Most safe changes still get a warn (${n1(F.v2.falseWarns.mean)} of 32 on average).

## ${F.seeds} fresh seeds (1..${F.seeds}), never used for tuning

Each seed is a new simulated org with 40 changes and 8 incidents, evaluated blind at product settings
(maxHops 4). Mean (sd, min-max) over seeds.

| Measure | Flag every change | v1 | v2 |
|---|---|---|---|
| Score AUC | 0.500 | ${ms(F.v1.auc, auc3)} | ${ms(F.v2.auc, auc3)} |
| Seeds with AUC below 0.5 | - | ${F.v1.aucBelowHalf} of ${F.seeds} | ${F.v2.aucBelowHalf} of ${F.seeds} |
| Precision of warn-or-stop | ${pc(F.flagAllPrecision.mean)} | ${ms(F.v1.precision, pc)} | ${ms(F.v2.precision, pc)} |
| Recall of warn-or-stop | 100% | ${ms(F.v1.recall, pc)} | ${ms(F.v2.recall, pc)} |
| False stops (of 32 safe) | 0 (all warn) | ${ms(F.v1.falseStops)} | ${ms(F.v2.falseStops)} |
| False warns (of 32 safe) | 32 | ${ms(F.v1.falseWarns)} | ${ms(F.v2.falseWarns)} |
| Scores capped at 100 (of 40) | - | ${ms(F.v1.saturated)} | ${ms(F.v2.saturated)} |

For scale, the hidden model's true incident probability (which Ouch cannot see) ranks the same changes with
mean AUC ${ms(F.oracle, auc3)}: much of each draw is luck, so no score can rank well on every seed.

## Protocol: tuning seed, held-out seed, fresh seeds

- **Tuning seed ${tune.workspace.seed}** (the first replay's seed). Every v2 design choice and its one tuned constant
  (SCALE) were made looking at this seed only.
- **Held-out seed ${held.workspace.seed}**, picked before v2 work began, evaluated first after v2 was frozen
  (${FROZEN.at}; frozen \`engine/risk.js\` git blob \`${FROZEN.riskGitBlob}\`, sha256 of the LF file
  \`${FROZEN.riskSha256.slice(0, 16)}...\`). **The freeze and the seed choice are self-attested**: nothing was committed
  at freeze time, so git history cannot prove the order. The ${F.seeds} fresh seeds above are the stronger check and
  anyone can rerun them.
- The generator's hidden causal model is unchanged; only a seed parameter was added
  (\`node scripts/replay-gen.mjs <seed>\` or \`REPLAY_SEED\`).
- **v2's propagation rule was written with the generator's source visible and mirrors its causal rule
  (provider->consumer along depends_on, customers only via services). The replay therefore tests whether the
  rules are implemented well, not whether they are the right rules for real organisations.**

### Changes after the freeze (from code review, not tuned on any seed)

1. Any clearance breach is at least a warn, so the verdict never contradicts its "Outside clearance" reason.
2. A same-service incident match requires the incident to start at a code file of a touched service.
3. New \`conduits\` option (default code and service, unchanged). The Forge app passes code, service and work on a
   site with no code or service nodes. **Impact travels through issues labelled ouch-type-code/service; on an
   unlabelled site Ouch falls back to treating work items as conduits.**
4. The demo workspace's \`depends_on\` edges were reversed (Payments API depended on Checkout and Notifications);
   they now read Checkout and Notifications depend on Payments API, as the demo story says.

The tables below use the engine after these changes; on the two named seeds they give the same numbers as the
frozen engine did at its first evaluation:

| Frozen v2 (first evaluation) | Tuning | Held-out |
|---|---|---|
| Incident changes flagged | ${FROZEN_RESULTS.tuning.caught} | ${FROZEN_RESULTS.heldout.caught} |
| False stops | ${FROZEN_RESULTS.tuning.falseStops} | ${FROZEN_RESULTS.heldout.falseStops} |
| False warns | ${FROZEN_RESULTS.tuning.falseWarns} | ${FROZEN_RESULTS.heldout.falseWarns} |
| Precision of warn-or-stop | ${FROZEN_RESULTS.tuning.precision} | ${FROZEN_RESULTS.heldout.precision} |
| Score AUC | ${FROZEN_RESULTS.tuning.auc} | ${FROZEN_RESULTS.heldout.auc} |

## The two named seeds (engine v2, maxHops 4)

${side(T, H)}

Verdicts by outcome. Tuning: incident changes ${JSON.stringify(T.byVerdict.incident)}, safe ${JSON.stringify(T.byVerdict.safe)}.
Held-out: incident changes ${JSON.stringify(H.byVerdict.incident)}, safe ${JSON.stringify(H.byVerdict.safe)}.

One seed is one draw: a paired bootstrap over the held-out seed's 40 changes gives v2 AUC 95% interval
[${boot.v2.map(auc).join(', ')}] and v2 minus v1 [${boot.diff.map((x) => (x >= 0 ? '+' : '') + x.toFixed(2)).join(', ')}]. The fresh-seed table is the number to quote.

## What changed in the engine, and why

1. **Typed, directed propagation** (\`propagate\` in \`engine/risk.js\`). Impact flows change -> code -> its service ->
   services that depend on it (\`depends_on\` is followed from provider to consumer only) -> customers, goals,
   incidents. People, teams, agents, decisions, pages and other work items are reached and shown, but impact is
   never walked *through* them, and people/teams/agents score 0. v1 reached most of the graph through them.
   Plain links between services (for example Jira "relates" links in the Forge app) stay undirected.
2. **Incident matching anchored on the change.** A past incident matches only if its path starts at a file the
   change touches (full weight) or at another code file of a service it touches (half weight), and only for the
   share of its path the change's own propagation runs along. Same-file incidents each add; same-service
   incidents count once (one incident already proves the chain is fragile). Mean incidents matched per change
   fell from about 9 to ${T.diagnostics.meanMatched.toFixed(1)} (tuning seed).
3. **Diminishing returns.** score = 100 * (1 - exp(-raw / 100)). Nothing saturates; the breakdown shown in
   the panel is the score shared out in proportion to the raw points.
4. **Agent clearance stays an independent hard rule.** A breach stops the change whenever its own impact is at
   least 10 raw points (v1's effective rule: warn 35 minus breach penalty 25); with less impact it is a warn.

Constants not tuned: node weights, closeness, incident bonus 18, breach penalty 25, thresholds 35/75 (all from v1),
same-service weight 0.5 and breach floor 10 (set a priori). One constant was tuned: SCALE.

## Design log (tuning seed only, maxHops 4, frozen-engine era)

| Variant | Flagged | False stops | False warns | Precision | AUC |
|---|---|---|---|---|---|
${DESIGN_LOG.map((r) => `| ${r.join(' | ')} |`).join('\n')}

Choosing SCALE. Rule: best F1 on the tuning seed while the demo's human change stays a warn with 3 points to
spare. SCALE 40/80/100/120 had already been seen in an earlier variant run when this rule was written down, so the
choice is tuned on this seed. The demo column was measured on the demo workspace **before** its \`depends_on\` edges
were flipped (after the flip the demo human change from PR #418 scores higher, see below).

| SCALE | Flagged | False stops | False warns | Precision | AUC | Demo human score (old edges) |
|---|---|---|---|---|---|---|
${SCALE_SCAN.map((r) => `| ${r.join(' | ')} |`).join('\n')}

## Same named seeds at maxHops 3 (context, not the shipped setting)

${side(tune.alt, held.alt)}

## Reading these numbers honestly

- **Fresh seeds are the honest number.** On ${F.seeds} untuned seeds v2's AUC averages ${auc3(F.v2.auc.mean)} and is below 0.5 on
  ${F.v2.aucBelowHalf} of them; warn-or-stop precision ${pc(F.v2.precision.mean)} against a ${pc(F.flagAllPrecision.mean)} base rate. The tuning seed's figures
  (AUC ${auc(T.auc)}, precision ${f(T.precision)}) are optimistic because SCALE and the design were chosen there.
- **A warn is "look at this", not a prediction.** v2 warns on ${n1(F.v2.falseWarns.mean)} of 32 safe changes on average. A stop is
  rarer (${n1(F.v2.falseStops.mean)} false stops of 32 on average, v1: ${n1(F.v1.falseStops.mean)}).
- **The agent guard stops about half of in-scope agent work on the held-out seed** (${H.agents.inScopeStopped} of ${inScope} in-scope agent
  changes stopped; ${H.agents.inScopeBreach} breached the guard because a decision, customer, incident or goal sits within 2 hops).
  That is the policy as designed (an agent should not change things that close to a customer or a decision alone),
  not a risk prediction, and it is where most held-out false stops come from (${H.falseStopsByClearance} of ${H.falseStops}).
  Out-of-scope agent changes: ${T.agents.outOfScopeStopped}/${T.agents.outOfScope} and ${H.agents.outOfScopeStopped}/${H.agents.outOfScope} stopped (a smoke test; only 3 per seed).
- **Rules mirror the simulator** (see Protocol). Real sites with missing or mislabelled dependency edges would do worse.
- **Unlabelled Jira sites** fall back to walking through work items, which reaches more of the graph and will
  flag more; the replay does not measure that mode.
- **Out-of-scope agent changes are riskier in the hidden model** (x1.6 defect rate), an assumption of the simulator.

## Every change, tuning seed ${tune.workspace.seed}

${head}
${per(T)}

## Every change, held-out seed ${held.workspace.seed}

${head}
${per(H)}
`;
}

/** Orchestration with injectable loaders, so tests can check that labels are read last. */
export function run({ loadWorkspace, loadLabels, log = () => {} }) {
  const workspace = loadWorkspace();
  const verdicts = evaluate(workspace);
  const alt = evaluate(workspace, { maxHops: 3 });
  Object.freeze(verdicts);
  log(`recorded ${verdicts.length} verdicts before opening the answer key`);
  const labels = loadLabels();
  return { workspace, verdicts, main: score(verdicts, labels), alt: score(alt, labels) };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const read = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));
  const seedArg = process.argv.indexOf('--seed');
  if (seedArg > 0) {
    // Ad-hoc: one seed, generated in memory, printed only.
    const seed = Number(process.argv[seedArg + 1]);
    const g = generate(seed);
    const { main } = run({ loadWorkspace: () => g.workspace, loadLabels: () => g.labels, log: console.log });
    console.log(`\nOuch blind replay, seed ${seed} (SYNTHETIC, maxHops 4)\n`);
    console.log(printTable(renderTable(main)));
  } else {
    const tune = run({ loadWorkspace: () => read('data/replay-workspace.json'), loadLabels: () => read('data/replay-labels.json'), log: console.log });
    const g = generate(HELDOUT_SEED);
    const held = run({ loadWorkspace: () => g.workspace, loadLabels: () => g.labels, log: console.log });
    const heldV1 = evaluate(g.workspace, { assessFn: assessV1 });
    const boot = pairedBootstrap(heldV1, held.verdicts, g.labels);
    const fresh = freshSeeds();
    console.log(`\nTuning seed ${tune.workspace.seed} (SYNTHETIC, maxHops 4)\n`);
    console.log(printTable(renderTable(tune.main)));
    console.log(`\nHeld-out seed ${held.workspace.seed} (SYNTHETIC, maxHops 4)\n`);
    console.log(printTable(renderTable(held.main)));
    const line = (k, s) => `${k}: AUC ${s.auc.mean.toFixed(3)} (sd ${s.auc.sd.toFixed(3)}, ${s.auc.min.toFixed(2)}-${s.auc.max.toFixed(2)}, <0.5 on ${s.aucBelowHalf}), precision ${(s.precision.mean * 100).toFixed(1)}%, recall ${(s.recall.mean * 100).toFixed(1)}%, false stops ${s.falseStops.mean.toFixed(1)}, false warns ${s.falseWarns.mean.toFixed(1)}, saturated ${s.saturated.mean.toFixed(1)}`;
    console.log(`\n${fresh.seeds} fresh seeds (1..${fresh.seeds})\n${line('v1', fresh.v1)}\n${line('v2', fresh.v2)}\noracle AUC ${fresh.oracle.mean.toFixed(3)}; flag-every-change precision ${(fresh.flagAllPrecision.mean * 100).toFixed(1)}%`);
    console.log(`held-out paired bootstrap: v2 AUC [${boot.v2.map((x) => x.toFixed(2))}], v2 - v1 [${boot.diff.map((x) => x.toFixed(2))}]`);
    mkdirSync(join(root, 'docs'), { recursive: true });
    writeFileSync(join(root, 'docs', 'replay-results.md'), markdown(tune, held, fresh, boot));
    console.log('\nwrote docs/replay-results.md');
  }
}
