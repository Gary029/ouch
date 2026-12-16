// Real-world evidence, step 2: run Ouch's engine, unchanged, on a cached slice of the public MariaDB
// Server Jira (data/realworld/mdev-issues.json, written by scripts/realworld-fetch.mjs). Offline.
//   node scripts/realworld-eval.mjs           prints the tables and writes data/realworld/results.json
//
// What is measured (docs/realworld-results.md explains each choice):
//   Q1  blast radius size of real changes, per hop, and how often the fan-out cap truncates the walk
//   Q2  for changes that a later bug says it "is caused by": was that bug's footprint (its components,
//       the issues it links to) inside Ouch's walk built from what existed before the change was resolved?
//       Compared with the same measure for every other bug filed in the 90 days after the change.
//   Q3  verdict mix for a human and for an agent (default clearance anchored on the change itself)
//   Q4  worked examples with the path Ouch would show
// No prediction claim is made or measured.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Graph, walk, pathTo, assess, propagate, DEFAULT_CONDUITS } from '../engine/index.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CACHE = join(ROOT, 'data', 'realworld', 'mdev-issues.json');
export const RESULTS = join(ROOT, 'data', 'realworld', 'results.json');

/** Product settings, as in scripts/replay-eval.mjs: maxHops 4, the engine's default fan-out cap (200). */
export const MAX_HOPS = 4;
export const WINDOW = { from: '2023-01-01', to: '2025-01-01' };
export const WORK_TYPES = ['Task', 'New Feature', 'Sub-Task', 'Technical task', 'Epic', 'Improvement'];
export const BASELINE_DAYS = 90;
const DAY = 86400000;

/** Same shape as forge/src/graphSource.js defaultClearance (copied so this script needs no Forge imports). */
export const defaultClearance = (issueKey) => ({
  anchors: [issueKey], reach: 1, denyTypes: ['decision', 'customer', 'incident', 'goal'], guardHops: 2,
});

/** Mapping rule for node types. A Blocker or Critical bug, or any bug labelled regression*, is incident-like. */
export function nodeTypeOf(issueType, priority, labels = []) {
  if (issueType === 'Bug' && (priority === 'Blocker' || priority === 'Critical' || labels.some((l) => /^regression/i.test(l)))) return 'incident';
  return 'work';
}

/** Jira link type -> edge type. Edges point the way the outward description reads (A causes B: A -> B). */
export const LINK_EDGE = {
  'Problem/Incident': 'caused', Blocks: 'blocks', Duplicate: 'duplicates', Relates: 'relates',
  PartOf: 'part_of', 'Issue split': 'split_to',
};

const num = (k) => Number(k.split('-')[1]);
const ms = (iso) => Date.parse(iso);

export function loadCache(path = CACHE) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/**
 * Index the cache. Linked MDEV issues that were not fetched are placed in time by their key number
 * (MDEV keys are issued in creation order): below the smallest fetched key means created before the
 * fetch window (kept, type from the link's embedded issue type and priority, no components or links of
 * their own); above the largest means created after it (dropped). Other projects' issues are dropped.
 */
export function buildIndex(cache) {
  const issues = new Map();
  for (const i of cache.issues) issues.set(i.k, { ...i, crMs: ms(i.cr), rdMs: i.rd ? ms(i.rd) : null });
  const nums = [...issues.keys()].map(num);
  const minNum = Math.min(...nums);
  const maxNum = Math.max(...nums);
  const old = new Map();
  const dropped = { otherProject: 0, afterWindow: 0, missingInRange: 0 };
  const seen = new Set();
  for (const i of issues.values()) {
    for (const [, , k, t, p] of i.ln) {
      if (issues.has(k) || seen.has(k)) continue;
      seen.add(k);
      if (!k.startsWith('MDEV-')) dropped.otherProject++;
      else if (num(k) < minNum) old.set(k, { k, t, p });
      else if (num(k) > maxNum) dropped.afterWindow++;
      else dropped.missingInRange++;
    }
  }
  // Regression pairs: change C "causes" bug R (from either side of the link).
  const causes = new Map();
  const addCause = (c, r) => {
    if (!issues.has(c) || !issues.has(r) || c === r) return;
    if (!causes.has(c)) causes.set(c, new Set());
    causes.get(c).add(r);
  };
  for (const i of issues.values()) {
    for (const [type, dir, k] of i.ln) {
      if (type !== 'Problem/Incident') continue;
      if (dir === 'o') addCause(i.k, k); else addCause(k, i.k);
    }
  }
  return { issues, old, minNum, maxNum, dropped, causes };
}

const inWindow = (i) => i.rd && i.rd >= WINDOW.from && i.rd < WINDOW.to && i.r === 'Fixed';
export const workChanges = (idx) => [...idx.issues.values()].filter((i) => inWindow(i) && WORK_TYPES.includes(i.t)).sort((a, b) => a.k.localeCompare(b.k));
export const bugFixChanges = (idx) => [...idx.issues.values()].filter((i) => inWindow(i) && i.t === 'Bug').sort((a, b) => a.k.localeCompare(b.k));

/**
 * Builds the graph incrementally in creation order, so one pass over changes sorted by cutoff time gives
 * each change the graph as it stood at its cutoff: every issue created before the cutoff, and every link
 * between two such issues (link creation times are not in the API, see the doc).
 * config: { components: bool, versions: bool, links: bool }
 */
export function makeBuilder(idx, config) {
  const g = new Graph();
  const seenEdge = new Set();
  const edge = (from, to, type) => {
    if (!g.nodes.has(from) || !g.nodes.has(to) || from === to) return;
    const key = from < to ? `${from}|${to}|${type}` : `${to}|${from}|${type}`;
    if (seenEdge.has(key)) return;
    seenEdge.add(key);
    g.addEdge({ from, to, type });
  };
  for (const o of idx.old.values()) g.addNode({ id: o.k, type: nodeTypeOf(o.t, o.p), label: `${o.k} (filed before 2021)`, attrs: { t: o.t } });
  const ordered = [...idx.issues.values()].sort((a, b) => a.crMs - b.crMs || num(a.k) - num(b.k));
  let next = 0;
  const add = (i) => {
    g.addNode({ id: i.k, type: nodeTypeOf(i.t, i.p, i.l), label: `${i.k} ${i.s}`, attrs: { t: i.t, p: i.p } });
    if (config.components) {
      for (const c of i.c) {
        const id = `comp:${c}`;
        if (!g.nodes.has(id)) g.addNode({ id, type: 'service', label: `component ${c}` });
        edge(i.k, id, 'part_of');
      }
    }
    if (config.versions) {
      for (const v of i.fv) {
        const id = `ver:${v}`;
        if (!g.nodes.has(id)) g.addNode({ id, type: 'goal', label: `release ${v}` });
        edge(i.k, id, 'targets');
      }
    }
    if (config.links) {
      for (const [type, dir, k] of i.ln) {
        const t = LINK_EDGE[type] || 'linked';
        if (dir === 'o') edge(i.k, k, t); else edge(k, i.k, t);
      }
    }
    if (i.pa) edge(i.k, i.pa, 'subtask_of');
    for (const s of i.st) edge(s, i.k, 'subtask_of');
  };
  return {
    graph: g,
    /** Add every issue created strictly before t (ms). */
    advanceTo(t) {
      while (next < ordered.length && ordered[next].crMs < t) add(ordered[next++]);
    },
  };
}

/** The graph minus some edges (the ground-truth "causes" link must never be on the path it is scored by). */
function without(graph, banned) {
  if (!banned.size) return graph;
  const ok = (e) => !banned.has(e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`);
  return {
    nodes: graph.nodes, edges: graph.edges.filter(ok),
    node: (id) => graph.node(id),
    neighbours: (id) => graph.neighbours(id).filter(({ edge }) => ok(edge)),
  };
}

/** Where a bug lives at time t: its components, itself if it already existed, and the issues it links to that existed. */
function footprint(idx, g, bug, exclude) {
  const out = [];
  if (g.nodes.has(bug.k)) out.push({ id: bug.k, kind: 'issue' });
  for (const c of bug.c) if (g.nodes.has(`comp:${c}`)) out.push({ id: `comp:${c}`, kind: 'component' });
  for (const [, , k] of bug.ln) if (!exclude.has(k) && g.nodes.has(k)) out.push({ id: k, kind: 'linked issue' });
  return out;
}

const closest = (fp, dist) => {
  let best = null;
  for (const f of fp) {
    const d = dist.get(f.id);
    if (d != null && d > 0 && (!best || d < best.hop)) best = { ...f, hop: d };
  }
  return best;
};

const quant = (xs, q) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 1e-9))];
};
export const summary = (xs) => ({ n: xs.length, mean: xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null, median: quant(xs, 0.5), p90: quant(xs, 0.9), max: xs.length ? Math.max(...xs) : null, zero: xs.filter((x) => x === 0).length });

/**
 * One pass over a set of changes with one graph configuration.
 * opts: { config, conduits, cutoff: 'resolved'|'created', q1, q2, q3, examples: [changeKeys], clearances }
 * clearances (scripts/stop-rate.mjs): { name: (changeKey) => clearance }; with q3, row.q3.held[name] says whether
 * the workflow guard would hold an agent's move with that clearance (a stop verdict or any clearance breach).
 */
export function runPass(idx, changes, opts) {
  const { config, conduits, cutoff = 'resolved', q1 = false, q2 = false, q3 = false, examples = [], clearances = null } = opts;
  // 'created': the graph as it stood when the change was filed (the change itself included).
  const cut = (c) => (cutoff === 'created' ? c.crMs + 1 : c.rdMs);
  const order = [...changes].sort((a, b) => cut(a) - cut(b) || a.k.localeCompare(b.k));
  const b = makeBuilder(idx, config);
  const bugs = [...idx.issues.values()].filter((i) => i.t === 'Bug').sort((a, b2) => a.crMs - b2.crMs || a.k.localeCompare(b2.k));
  const rows = [];
  for (const c of order) {
    const T = cut(c);
    b.advanceTo(T);
    const g = b.graph;
    if (!g.nodes.has(c.k)) { rows.push({ key: c.k, skipped: 'not in graph at cutoff' }); continue; }
    const regs = [...(idx.causes.get(c.k) || [])].map((k) => idx.issues.get(k)).filter((r) => r.t === 'Bug');
    const banned = new Set(regs.map((r) => (c.k < r.k ? `${c.k}|${r.k}` : `${r.k}|${c.k}`)));
    const view = without(g, banned);
    const row = { key: c.k, type: c.t, resolved: c.rd.slice(0, 10) };
    const prop = propagate(view, [c.k], { maxHops: MAX_HOPS, conduits });
    if (q1) {
      const perHop = [0, 0, 0, 0];
      const highPerHop = [0, 0, 0, 0];
      for (const [id, d] of prop.dist) {
        if (d === 0) continue;
        for (let h = d; h <= MAX_HOPS; h++) {
          perHop[h - 1]++;
          if (['incident', 'goal', 'decision', 'customer'].includes(view.node(id).type)) highPerHop[h - 1]++;
        }
      }
      row.q1 = { perHop, highPerHop, truncated: prop.truncated, components: c.c.length, degree: view.neighbours(c.k).length };
    }
    let human = null;
    let agent = null;
    if (q3 || examples.includes(c.k)) {
      const incidents = [];
      for (const e of view.edges) {
        if (e.type !== 'caused' || e.from === c.k) continue;
        if (view.node(e.to).type === 'incident') incidents.push({ id: e.to, label: view.node(e.to).label, path: [e.from, e.to] });
      }
      const humanRes = assess(view, { epicenters: [c.k], actor: { id: 'human', kind: 'human' }, maxHops: MAX_HOPS, conduits }, { incidents });
      agent = assess(view, { epicenters: [c.k], actor: { id: 'agent', kind: 'agent', clearance: defaultClearance(c.k) }, maxHops: MAX_HOPS, conduits }, { incidents });
      row.q3 = {
        human: { score: humanRes.score, verdict: humanRes.verdict, matched: humanRes.incidents.length },
        agent: { score: agent.score, verdict: agent.verdict, breach: agent.breach ? agent.breach.kind : null },
      };
      human = humanRes;
      if (clearances) {
        row.q3.held = {};
        for (const [name, clr] of Object.entries(clearances)) {
          const a = assess(view, { epicenters: [c.k], actor: { id: 'agent', kind: 'agent', clearance: clr(c.k) }, maxHops: MAX_HOPS, conduits }, { incidents });
          row.q3.held[name] = a.verdict === 'stop' || !!a.breach;
        }
        row.q3.regression = regs.length > 0;
      }
    }
    if (q2 && regs.length) {
      row.q2 = regs.map((r) => {
        const exclude = new Set([c.k]);
        const fp = footprint(idx, view, r, exclude);
        const hit = closest(fp, prop.dist);
        const rankInRadius = hit && human ? human.hits.findIndex((h) => h.id === hit.id) + 1 : null;
        return { bug: r.k, bugPriority: r.p, bugCreatedBeforeCutoff: r.crMs < T, footprint: fp.length, hit, rankInRadius, radius: human ? human.hits.length : null };
      });
      const causedByC = new Set(regs.map((r) => r.k));
      const later = bugs.filter((x) => x.crMs >= T && x.crMs < T + BASELINE_DAYS * DAY && !causedByC.has(x.k) && x.k !== c.k);
      let hits = 0;
      let withFp = 0;
      for (const x of later) {
        const fp = footprint(idx, view, x, new Set([c.k]));
        if (fp.length) withFp++;
        if (closest(fp, prop.dist)) hits++;
      }
      row.baseline = { later: later.length, withFootprint: withFp, hits };
    }
    if (examples.includes(c.k)) {
      const pathLabels = (p) => p.map((id) => view.node(id).label);
      row.example = {
        summary: c.s, components: c.c, radius: human.hits.length, counts: human.counts, truncated: human.truncated,
        reasons: human.reasons, topHits: human.hits.slice(0, 5).map((h) => ({ hops: h.hops, type: h.type, label: h.label, path: pathLabels(h.path) })),
        agentBreach: agent.breach ? { reason: agent.breach.reason, path: pathLabels(agent.breach.path) } : null,
        regressions: (row.q2 || []).map((q) => {
          const r = idx.issues.get(q.bug);
          return { ...q, summary: r.s, components: r.c, path: q.hit ? pathLabels(pathTo(prop, q.hit.id)) : null, rankInRadius: q.hit ? human.hits.findIndex((h) => h.id === q.hit.id) + 1 : null };
        }),
      };
    }
    rows.push(row);
  }
  rows.sort((a, b2) => a.key.localeCompare(b2.key));
  return rows;
}

const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : null);

function q1Summary(rows) {
  const r = rows.filter((x) => x.q1);
  return {
    changes: r.length,
    perHop: [1, 2, 3, 4].map((h) => ({ hop: h, nodes: summary(r.map((x) => x.q1.perHop[h - 1])), high: summary(r.map((x) => x.q1.highPerHop[h - 1])) })),
    truncated: r.filter((x) => x.q1.truncated).length,
    noComponent: r.filter((x) => x.q1.components === 0).length,
    isolated: r.filter((x) => x.q1.degree === 0).length,
  };
}

function q2Summary(rows) {
  const r = rows.filter((x) => x.q2);
  const pairs = r.flatMap((x) => x.q2);
  const hitPairs = pairs.filter((p) => p.hit);
  const byHop = {};
  const byKind = {};
  for (const p of hitPairs) {
    byHop[p.hit.hop] = (byHop[p.hit.hop] || 0) + 1;
    byKind[p.hit.kind] = (byKind[p.hit.kind] || 0) + 1;
  }
  const changesAny = r.filter((x) => x.q2.some((p) => p.hit)).length;
  const base = r.reduce((s, x) => ({ later: s.later + x.baseline.later, hits: s.hits + x.baseline.hits, withFootprint: s.withFootprint + x.baseline.withFootprint }), { later: 0, hits: 0, withFootprint: 0 });
  const after = pairs.filter((p) => !p.bugCreatedBeforeCutoff);
  const ranks = hitPairs.filter((p) => p.rankInRadius).map((p) => p.rankInRadius);
  return {
    changesWithRegression: r.length,
    afterCutoff: { pairs: after.length, hit: after.filter((p) => p.hit).length, hitPct: pct(after.filter((p) => p.hit).length, after.length) },
    rankOfHit: ranks.length ? { ...summary(ranks), top10: ranks.filter((x) => x <= 10).length } : null,
    pairs: pairs.length,
    pairsWithFootprint: pairs.filter((p) => p.footprint > 0).length,
    bugCreatedBeforeCutoff: pairs.filter((p) => p.bugCreatedBeforeCutoff).length,
    pairsHit: hitPairs.length, pairsHitPct: pct(hitPairs.length, pairs.length),
    changesAnyHit: changesAny, changesAnyHitPct: pct(changesAny, r.length),
    byHop, byKind,
    baseline: { ...base, hitPct: pct(base.hits, base.later) },
  };
}

function q3Summary(rows) {
  const r = rows.filter((x) => x.q3);
  const count = (who) => ({
    pass: r.filter((x) => x.q3[who].verdict === 'pass').length,
    warn: r.filter((x) => x.q3[who].verdict === 'warn').length,
    stop: r.filter((x) => x.q3[who].verdict === 'stop').length,
  });
  return {
    changes: r.length, human: count('human'), agent: count('agent'),
    agentBreach: r.filter((x) => x.q3.agent.breach).length,
    humanScore: summary(r.map((x) => x.q3.human.score)),
    humanMatchedIncident: r.filter((x) => x.q3.human.matched > 0).length,
  };
}

export const CONFIGS = {
  A: { name: 'A: components as services', config: { components: true, versions: false, links: true }, conduits: DEFAULT_CONDUITS },
  B: { name: 'B: links only (what graphSource.js builds), work items as conduits', config: { components: false, versions: false, links: true }, conduits: ['code', 'service', 'work'] },
  AV: { name: 'A plus fix versions as goal nodes', config: { components: true, versions: true, links: true }, conduits: DEFAULT_CONDUITS },
  A_nolinks: { name: 'A without issue links (components, parent, subtasks only)', config: { components: true, versions: false, links: false }, conduits: DEFAULT_CONDUITS },
};

/** Worked examples (chosen after the first run, see the doc). */
export const EXAMPLES = ['MDEV-31856', 'MDEV-33454', 'MDEV-26974'];

/** Everything in the doc. Pure function of the cache. */
export function evaluate(cache, { examples = EXAMPLES } = {}) {
  const idx = buildIndex(cache);
  const work = workChanges(idx);
  const fixes = bugFixChanges(idx);
  const byType = {};
  for (const c of work) byType[c.t] = (byType[c.t] || 0) + 1;
  const all = [...idx.issues.values()];
  const linkTypes = {};
  for (const i of all) for (const [t] of i.ln) linkTypes[t] = (linkTypes[t] || 0) + 1;
  const data = {
    fetched: all.length, oldLinked: idx.old.size, dropped: idx.dropped,
    incidentLike: all.filter((i) => nodeTypeOf(i.t, i.p, i.l) === 'incident').length,
    bugs: all.filter((i) => i.t === 'Bug').length,
    components: new Set(all.flatMap((i) => i.c)).size,
    withComponent: all.filter((i) => i.c.length).length,
    withLink: all.filter((i) => i.ln.length).length,
    linkEntries: linkTypes,
    causesPairs: [...idx.causes.values()].reduce((s, x) => s + x.size, 0),
    workChanges: work.length, workByType: byType, bugFixChanges: fixes.length,
  };

  const A = runPass(idx, work, { ...CONFIGS.A, q1: true, q2: true, q3: true, examples });
  const B = runPass(idx, work, { ...CONFIGS.B, q1: true, q2: true, q3: true, examples });
  const AV = runPass(idx, work, { ...CONFIGS.AV, q3: true });
  const Acreated = runPass(idx, work, { ...CONFIGS.A, cutoff: 'created', q2: true });
  const Anolinks = runPass(idx, work, { ...CONFIGS.A_nolinks, q2: true });
  const Afix = runPass(idx, fixes, { ...CONFIGS.A, q2: true });
  const Bfix = runPass(idx, fixes, { ...CONFIGS.B, q2: true });

  return {
    data,
    q1: { A: q1Summary(A), B: q1Summary(B) },
    q2: {
      A: q2Summary(A), B: q2Summary(B), A_createdCutoff: q2Summary(Acreated), A_noLinks: q2Summary(Anolinks),
      bugFixes_A: q2Summary(Afix), bugFixes_B: q2Summary(Bfix),
    },
    q3: { A: q3Summary(A), B: q3Summary(B), AV: q3Summary(AV) },
    examples: Object.fromEntries(examples.map((k) => [k, { A: A.find((r) => r.key === k)?.example || null, B: B.find((r) => r.key === k)?.example || null }])),
    regressionPairsA: A.filter((r) => r.q2).flatMap((r) => r.q2.map((p) => ({ change: r.key, ...p }))),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const t0 = Date.now();
  const res = evaluate(loadCache());
  writeFileSync(RESULTS, JSON.stringify(res, null, 1));
  const { regressionPairsA, examples, ...rest } = res;
  console.log(JSON.stringify(rest, null, 1));
  console.log(`\nwrote ${RESULTS} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
