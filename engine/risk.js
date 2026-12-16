// Ouch risk model v2: fixed, explainable rules. No AI takes part in a verdict.
//
// v1 walked the graph undirected and added up node weights. In a dense workspace that reaches almost
// everything through people, teams and decisions, so every change scored 100 (blind replay, AUC 0.465).
// v2 changes three things, each measured in docs/replay-results.md:
//   1. Typed, directed propagation. Impact flows the way failures flow: change -> code -> its service ->
//      services that depend on it -> customers, goals, incidents. People, teams, agents, decisions, pages
//      and other work items are reached as context (they appear in the radius) but impact never travels
//      THROUGH them, so a shared team or decision no longer links every change to everything.
//   2. Incident matching anchored on the change. A past incident counts only if its path starts at a
//      file or service the change touches; its weight is the share of the incident path that the change's
//      own propagation runs along.
//   3. Diminishing returns. Raw points are mapped to 0..100 with 100 * (1 - exp(-raw / SCALE)), so the
//      score keeps ranking changes instead of piling up at the cap.
// A candidate v3 rule, a hub cap (option hubDecay), was evaluated and NOT adopted: on 40 fresh synthetic
// seeds it cut false warns only as much as raising the warn threshold would, at a larger loss of recall.
// It is kept as an option, off by default (HUB_DECAY 1). See docs/replay-results.md.
// The agent clearance check stays an independent hard rule: a breach stops a change with real impact and
// is at least a warn otherwise. Work items can be made conduits for unlabelled sites (assess option conduits).
import { walk, pathTo, edgeKey } from './graph.js';

export const WEIGHTS = {
  customer: 20, incident: 18, decision: 14, goal: 12, service: 8,
  work: 4, person: 3, team: 3, page: 3, agent: 3, code: 0,
};
export const CLOSENESS = [0, 1, 0.6, 0.35, 0.2, 0.1, 0.05];
export const THRESHOLDS = { warn: 35, stop: 75 };
export const INCIDENT_BONUS = 18;
export const BREACH_PENALTY = 25;
export const INCIDENT_COVERAGE = 0.5;
/** Raw points at which the score reaches 63 (1 - 1/e). Chosen on the tuning seed only (see docs/replay-results.md). */
export const SCALE = 100;
/** A past incident that started in another file of a touched service counts this much of a same-file one. */
export const SAME_SERVICE = 0.5;
/**
 * A clearance breach stops the change only when the change itself has real impact (raw points, before the
 * breach penalty). 10 is v1's effective rule (warn 35 minus penalty 25): about a service one hop away.
 */
export const BREACH_IMPACT_FLOOR = 10;
/**
 * Hub cap (candidate v3, not adopted). Among the nodes one reached node passes impact on to, the k-th
 * strongest counts hubDecay^k of its points. Evaluated with 0.5 ("a hub adds at most twice its strongest
 * child"); the shipped default 1 turns it off, which is exactly engine v2. See docs/replay-results.md.
 */
export const HUB_DECAY = 1;
/** The hub cap setting evaluated as v3 in docs/replay-results.md and docs/realworld-results.md. */
export const HUB_DECAY_V3 = 0.5;

const HIGH = new Set(['customer', 'incident', 'decision', 'goal']);
/**
 * Node types impact travels through by default. Everything else is an end point.
 * On a site with no code or service nodes (plain Jira, no ouch-type-* labels) the caller can pass
 * conduits ['code', 'service', 'work'] so linked work items still carry impact.
 */
export const DEFAULT_CONDUITS = ['code', 'service'];
/** Who and why: shown in the radius, never scored as impact, never walked through. */
const CONTEXT = new Set(['person', 'team', 'agent']);

export const weightOf = (n, weights = WEIGHTS) => (n ? weights[n.type] ?? 1 : 0);

/**
 * May impact move from u to v along this edge?
 *  - from code: to anything (its service, other code, the end points around it)
 *  - from a service: not back down into code or work items (a sibling file is not broken by a change)
 *  - along depends_on, between any two nodes: only from the provider (edge.to) to the consumer (edge.from).
 *    On a live site a Jira "Blocks" link becomes depends_on (forge/src/graphSource.js linkEdge), so this also
 *    holds between work items when they are conduits. Any other edge type (for example a plain Jira
 *    "Relates" link) is treated as undirected.
 */
function canFlow(graph, u, v, edge) {
  const a = graph.node(u).type;
  const b = graph.node(v).type;
  if (a === 'service' && (b === 'code' || b === 'work')) return false;
  if (edge.type === 'depends_on') return edge.to === u;
  return true;
}

/**
 * Directed impact walk. Like graph.walk (bounded BFS, parent pointers for every hit), but only
 * epicenters and conduit nodes are expanded, and only along edges where impact can flow.
 */
export function propagate(graph, epicenters, { maxHops = 4, fanoutCap = 200, conduits = DEFAULT_CONDUITS } = {}) {
  const conduit = new Set(conduits);
  const starts = [].concat(epicenters);
  const dist = new Map();
  const parent = new Map();
  let frontier = [];
  for (const id of starts) {
    if (!graph.nodes.has(id)) throw new Error(`unknown epicenter ${id}`);
    dist.set(id, 0);
    parent.set(id, null);
    frontier.push(id);
  }
  let truncated = false;
  for (let hop = 1; hop <= maxHops && frontier.length; hop++) {
    const next = [];
    const queued = new Set();
    for (const u of frontier) {
      if (dist.get(u) > 0 && !conduit.has(graph.node(u).type)) continue;
      for (const { id: v, edge } of graph.neighbours(u)) {
        if (dist.has(v) || queued.has(v) || !canFlow(graph, u, v, edge)) continue;
        queued.add(v);
        next.push({ v, u });
      }
    }
    next.sort((x, y) => weightOf(graph.node(y.v)) - weightOf(graph.node(x.v)) || x.v.localeCompare(y.v));
    if (next.length > fanoutCap) truncated = true;
    frontier = [];
    for (const { v, u } of next.slice(0, fanoutCap)) {
      dist.set(v, hop);
      parent.set(v, u);
      frontier.push(v);
    }
  }
  const pathEdges = new Set();
  for (const [v, u] of parent) if (u != null) pathEdges.add(edgeKey(u, v));
  return { dist, parent, pathEdges, truncated, conduits: conduit };
}

/**
 * What the change itself touches: the epicenters, code (or any non-service conduit) within two hops of them
 * (work item -> PR -> file), and the services that code is part of.
 */
export function touchedBy(graph, prop) {
  const files = new Set();
  const services = new Set();
  const fileLike = (t) => t === 'code' || (t !== 'service' && prop.conduits?.has(t));
  for (const [id, d] of prop.dist) {
    if (d === 0 || (fileLike(graph.node(id).type) && d <= 2)) files.add(id);
  }
  for (const [id, d] of prop.dist) {
    if (graph.node(id).type !== 'service') continue;
    const p = prop.parent.get(id);
    if (d === 0 || (p != null && files.has(p))) services.add(id);
  }
  return { files, services };
}

/**
 * Past incidents this change could repeat. An incident path is a list of node ids from the component
 * that broke to the incident. It matches only if it STARTS at something the change touches:
 *   same file (or the epicenter itself)          -> full weight
 *   another code file of a service the change touches (path[0] is code, path[1] a touched service)
 *                                                -> SAME_SERVICE weight
 * coverage = share of the incident path's edges that the change's own impact walk runs along.
 * typeOf(id) gives a node's type (unknown ids: undefined).
 */
export function matchIncidents({ pathEdges, touched, typeOf = () => undefined }, incidents = []) {
  return incidents
    .map((inc) => {
      const path = inc.path || [];
      const start = path[0];
      const anchor = touched.files.has(start) ? 1
        : typeOf(start) === 'code' && touched.services.has(path[1]) ? SAME_SERVICE : 0;
      let hit = 0;
      for (let i = 0; i < path.length - 1; i++) if (pathEdges.has(edgeKey(path[i], path[i + 1]))) hit++;
      const coverage = path.length > 1 ? hit / (path.length - 1) : 0;
      return { id: inc.id, label: inc.label, coverage, anchor, weight: anchor * coverage };
    })
    .filter((m) => m.anchor > 0 && m.coverage >= INCIDENT_COVERAGE)
    .sort((a, b) => b.weight - a.weight || b.coverage - a.coverage || String(a.id).localeCompare(String(b.id)));
}

/**
 * How much the matched incidents say about this change, in units of one same-file repeat.
 * Every incident that started in a file the change touches counts: each one is evidence that this file
 * breaks often. Incidents that started in another file of a touched service only show that the chain
 * from that service to customers is fragile, which one incident already proves: the strongest counts once.
 */
export function incidentEvidence(matches) {
  let sameFile = 0;
  let sameService = 0;
  for (const m of matches) {
    if (m.anchor >= 1) sameFile += m.weight;
    else sameService = Math.max(sameService, m.weight);
  }
  return sameFile + sameService;
}

/**
 * Agent clearance: a region of the graph an agent may change alone.
 *   anchors:    the work items the agent was assigned
 *   reach:      how many hops from an anchor the touched nodes may be
 *   denyTypes:  node types that must not sit within `guardHops` of the change
 *   guardHops:  how close a denied node may be before the change leaves the clearance
 *   guardVia:   which links the guard walk may follow (measured in docs/stop-rate.md; default 'any'):
 *                 'any'         every link, both ways (the shipped rule)
 *                 'no-context'  every link, but never THROUGH a person, team or agent (a shared assignee
 *                               does not put two work items next to each other)
 *                 'impact'      the change's own links (hop 1), then only the directed impact walk
 *                               (propagate, with `conduits`)
 *   decisions:  which decisions count (default 'any'). 'skip-current': not a decision the change is built on
 *               (built_on) at its current version, since the work was planned against the decision as it
 *               stands; a stale or merely linked decision still counts. 'skip-stale': the opposite, for
 *               comparison only. Both evaluated in docs/stop-rate.md.
 * Returns the first breach with the path that caused it, or null.
 */
export function checkClearance(graph, epicenters, clearance, { conduits = DEFAULT_CONDUITS } = {}) {
  if (!clearance) return null;
  const { anchors = [], reach = 1, denyTypes = [], guardHops = 2, guardVia = 'any', decisions = 'any' } = clearance;
  // Anchors outside the loaded graph (assigned work far away from this change) clear nothing here,
  // but still count as an assignment: the agent has one, this change is just not part of it.
  const present = anchors.filter((a) => graph.nodes.has(a));
  const allowed = present.length ? walk(graph, present, { maxHops: reach }).dist : new Map();
  for (const id of [].concat(epicenters)) {
    if (!allowed.has(id)) {
      const reason = anchors.length
        ? `${label(graph, id)} is outside the agent's assignment: not within ${hopCount(reach)} of ${anchorList(anchors)}`
        : 'no assignment found, so every change is outside clearance';
      return { kind: 'outside-reach', node: id, path: [id], reason };
    }
  }
  const near = guardWalk(graph, epicenters, guardHops, guardVia, conduits);
  const offenders = [...near.dist.entries()]
    .filter(([id, d]) => d > 0 && denyTypes.includes(graph.node(id).type) && decisionCounts(graph, epicenters, id, decisions))
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
  if (!offenders.length) return null;
  const [id] = offenders[0];
  const path = pathTo(near, id);
  return { kind: 'denied-type', node: id, path, reason: `reaches ${graph.node(id).type} "${label(graph, id)}" in ${hopCount(path.length - 1)}` };
}

/** 'current' | 'stale' if a change epicenter is built on this decision at its current / an older version, else null. */
function builtOn(graph, epicenters, id) {
  const current = graph.node(id).attrs?.version;
  let seen = null;
  for (const e of [].concat(epicenters)) {
    for (const { id: v, edge } of graph.neighbours(e)) {
      if (v !== id || edge.type !== 'built_on') continue;
      const ver = edge.attrs?.version;
      if (current == null || ver == null || ver < current) return 'stale';
      seen = 'current';
    }
  }
  return seen;
}
function decisionCounts(graph, epicenters, id, rule) {
  if (rule === 'any' || graph.node(id).type !== 'decision') return true;
  const b = builtOn(graph, epicenters, id);
  if (rule === 'skip-current') return b !== 'current';
  if (rule === 'skip-stale') return b !== 'stale';
  throw new Error(`unknown decisions rule ${rule}`);
}

/** The guard's walk for checkClearance: { dist, parent } over the nodes within guardHops. */
function guardWalk(graph, epicenters, guardHops, via, conduits) {
  if (via === 'any') return walk(graph, epicenters, { maxHops: guardHops });
  if (via === 'impact') return propagate(graph, epicenters, { maxHops: guardHops, conduits });
  if (via !== 'no-context') throw new Error(`unknown guardVia ${via}`);
  const starts = [].concat(epicenters);
  const dist = new Map(starts.map((id) => [id, 0]));
  const parent = new Map(starts.map((id) => [id, null]));
  let frontier = starts;
  for (let hop = 1; hop <= guardHops && frontier.length; hop++) {
    const next = [];
    for (const u of frontier) {
      if (dist.get(u) > 0 && CONTEXT.has(graph.node(u).type)) continue;
      for (const { id: v } of graph.neighbours(u)) {
        if (dist.has(v)) continue;
        dist.set(v, hop);
        parent.set(v, u);
        next.push(v);
      }
    }
    frontier = next;
  }
  return { dist, parent };
}

const label = (graph, id) => graph.node(id)?.label || id;
/** "1 hop", "3 hops". */
const hopCount = (n) => `${n} ${Number(n) === 1 ? 'hop' : 'hops'}`;
const anchorList = (anchors) => (anchors.length > 3 ? `${anchors.slice(0, 3).join(', ')} and ${anchors.length - 3} more` : anchors.join(', '));

/** 0..100 with diminishing returns: twice the raw points is never twice the score. */
export const squash = (raw) => Math.round(100 * (1 - Math.exp(-Math.max(0, raw) / SCALE)));

/**
 * Assess one change.
 * change = { epicenters: [ids], actor: { id, kind: 'human' | 'agent', clearance? }, maxHops?, conduits?, hubDecay? }
 * hubDecay defaults to HUB_DECAY (1, hub cap off); the replay passes HUB_DECAY_V3 to measure the candidate v3.
 * context = { incidents: [{id,label,path}] }
 */
export function assess(graph, change, context = {}) {
  const maxHops = change.maxHops ?? 3;
  const prop = propagate(graph, change.epicenters, { maxHops, conduits: change.conduits ?? DEFAULT_CONDUITS });
  const raws = [];
  for (const [id, d] of prop.dist) {
    if (d === 0) continue;
    const n = graph.node(id);
    raws.push({ id, n, d, points: CONTEXT.has(n.type) ? 0 : weightOf(n) * (CLOSENESS[d] ?? 0) });
  }
  // Hub cap (candidate v3, off by default): the nodes one reached node passes impact on to are ranked by
  // points; the k-th counts hubDecay^k of its points, so a hub adds at most 1 / (1 - hubDecay) times its
  // strongest child.
  // The change's own links (children of an epicenter) are the change's own evidence and count in full.
  const hubDecay = change.hubDecay ?? HUB_DECAY;
  const groups = new Map();
  for (const r of raws) {
    const p = prop.parent.get(r.id);
    const key = prop.dist.get(p) === 0 ? `self:${r.id}` : p;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  for (const g of groups.values()) {
    g.sort((a, b) => b.points - a.points || a.id.localeCompare(b.id));
    g.forEach((r, k) => (r.points *= hubDecay ** k));
  }
  const hits = [];
  let base = 0;
  for (const { id, n, d, points } of raws) {
    base += points;
    hits.push({ id, type: n.type, label: n.label, hops: d, contribution: round(points), path: pathTo(prop, id) });
  }
  hits.sort((a, b) => b.contribution - a.contribution || a.hops - b.hops || a.id.localeCompare(b.id));

  const touched = touchedBy(graph, prop);
  const incidents = matchIncidents({ pathEdges: prop.pathEdges, touched, typeOf: (id) => graph.node(id)?.type }, context.incidents);
  const incidentRaw = INCIDENT_BONUS * incidentEvidence(incidents);

  const breach = change.actor?.kind === 'agent' ? checkClearance(graph, change.epicenters, change.actor.clearance, { conduits: change.conduits ?? DEFAULT_CONDUITS }) : null;
  // Independent hard rule: an agent outside its clearance is stopped whenever the change has real impact.
  // A breach with trivial impact is not scored or stopped, but is at least a warn, so the verdict never
  // contradicts the "Outside clearance" reason.
  const impactRaw = base + incidentRaw;
  const breachStops = !!breach && impactRaw >= BREACH_IMPACT_FLOOR;
  const breachRaw = breachStops ? BREACH_PENALTY : 0;

  const raw = impactRaw + breachRaw;
  const score = squash(raw);
  const verdict = breachStops || score > THRESHOLDS.stop ? 'stop' : score >= THRESHOLDS.warn || breach ? 'warn' : 'pass';

  const counts = {};
  hits.forEach((h) => (counts[h.type] = (counts[h.type] || 0) + 1));

  const reasons = [];
  if (breach) reasons.push(`Outside clearance: ${breach.reason}`);
  incidents.forEach((m) => reasons.push(`Same path as ${m.label} (${Math.round(m.coverage * 100)}% of its path${m.anchor < 1 ? ', same service, another file' : ''})`));
  hits.filter((h) => HIGH.has(h.type)).slice(0, 3).forEach((h) => reasons.push(`Reaches ${h.label} in ${hopCount(h.hops)}`));

  // The panel shows "graph + incident path + clearance": share the squashed score out in proportion.
  const share = (x) => (raw > 0 ? round((score * x) / raw) : 0);
  return {
    score, verdict, counts, reasons, hits, incidents, breach,
    breakdown: {
      base: share(base), incidents: share(incidentRaw), breach: share(breachRaw),
      raw: { base: round(base), incidents: round(incidentRaw), breach: breachRaw, total: round(raw) },
    },
    truncated: prop.truncated,
  };
}

const round = (x) => Math.round(x * 100) / 100;
