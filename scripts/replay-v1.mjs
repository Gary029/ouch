// Engine v1 (git b461ac1 engine/risk.js), kept verbatim for the replay's v1-vs-v2 comparison only.
// Not used by the product. Only the import path differs from the original.
// Ouch risk model: fixed, explainable weights. No AI takes part in a verdict.
import { walk, pathTo } from '../engine/graph.js';

export const WEIGHTS = {
  customer: 20, incident: 18, decision: 14, goal: 12, service: 8,
  work: 4, person: 3, team: 3, page: 3, agent: 3, code: 0,
};
export const CLOSENESS = [0, 1, 0.6, 0.35, 0.2];
export const THRESHOLDS = { warn: 35, stop: 75 };
export const INCIDENT_BONUS = 18;
export const BREACH_PENALTY = 25;
export const INCIDENT_COVERAGE = 0.5;
const HIGH = new Set(['customer', 'incident', 'decision', 'goal']);

export const weightOf = (n, weights = WEIGHTS) => (n ? weights[n.type] ?? 1 : 0);

/**
 * Share of each past incident's path that lies inside the blast radius.
 * An incident path is a list of node ids from the changed component to the incident.
 * Coverage >= 0.5 means "this change runs along a path that has broken before".
 */
export function matchIncidents(radiusEdges, incidents = []) {
  return incidents
    .map((inc) => {
      const keys = [];
      for (let i = 0; i < inc.path.length - 1; i++) {
        const [a, b] = [inc.path[i], inc.path[i + 1]];
        keys.push(a < b ? `${a}|${b}` : `${b}|${a}`);
      }
      const hit = keys.filter((k) => radiusEdges.has(k)).length;
      return { id: inc.id, label: inc.label, coverage: keys.length ? hit / keys.length : 0 };
    })
    .filter((m) => m.coverage >= INCIDENT_COVERAGE)
    .sort((a, b) => b.coverage - a.coverage);
}

/**
 * Agent clearance: a region of the graph an agent may change alone.
 *   anchors:    the work items the agent was assigned
 *   reach:      how many hops from an anchor the touched nodes may be
 *   denyTypes:  node types that must not sit within `guardHops` of the change
 *   guardHops:  how close a denied node may be before the change leaves the clearance
 * Returns the first breach with the path that caused it, or null.
 */
export function checkClearance(graph, epicenters, clearance) {
  if (!clearance) return null;
  const { anchors = [], reach = 1, denyTypes = [], guardHops = 2 } = clearance;
  const allowed = anchors.length ? walk(graph, anchors, { maxHops: reach }).dist : new Map();
  for (const id of [].concat(epicenters)) {
    if (!allowed.has(id)) {
      return { kind: 'outside-reach', node: id, path: [id], reason: `${label(graph, id)} is not within ${reach} hop(s) of the assigned work` };
    }
  }
  const near = walk(graph, epicenters, { maxHops: guardHops });
  const offenders = [...near.dist.entries()]
    .filter(([id, d]) => d > 0 && denyTypes.includes(graph.node(id).type))
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
  if (!offenders.length) return null;
  const [id] = offenders[0];
  const path = pathTo(near, id);
  return { kind: 'denied-type', node: id, path, reason: `reaches ${graph.node(id).type} "${label(graph, id)}" in ${path.length - 1} hop(s)` };
}

const label = (graph, id) => graph.node(id)?.label || id;

/**
 * Assess one change.
 * change = { epicenters: [ids], actor: { id, kind: 'human' | 'agent', clearance? }, maxHops? }
 * context = { incidents: [{id,label,path}] }
 */
export function assess(graph, change, context = {}) {
  const maxHops = change.maxHops ?? 3;
  const w = walk(graph, change.epicenters, { maxHops, weightOf: (n) => weightOf(n) });
  const hits = [];
  let base = 0;
  for (const [id, d] of w.dist) {
    if (d === 0) continue;
    const n = graph.node(id);
    const contribution = weightOf(n) * (CLOSENESS[d] ?? 0);
    base += contribution;
    hits.push({ id, type: n.type, label: n.label, hops: d, contribution: round(contribution), path: pathTo(w, id) });
  }
  hits.sort((a, b) => b.contribution - a.contribution || a.id.localeCompare(b.id));

  const incidents = matchIncidents(w.radiusEdges, context.incidents);
  const incidentScore = incidents.reduce((s, m) => s + INCIDENT_BONUS * m.coverage, 0);

  const breach = change.actor?.kind === 'agent' ? checkClearance(graph, change.epicenters, change.actor.clearance) : null;
  const breachScore = breach ? BREACH_PENALTY : 0;

  const score = Math.min(100, Math.round(base + incidentScore + breachScore));
  const verdict = breach && score >= THRESHOLDS.warn ? 'stop' : score > THRESHOLDS.stop ? 'stop' : score >= THRESHOLDS.warn ? 'warn' : 'pass';

  const counts = {};
  hits.forEach((h) => (counts[h.type] = (counts[h.type] || 0) + 1));

  const reasons = [];
  if (breach) reasons.push(`Outside clearance: ${breach.reason}`);
  incidents.forEach((m) => reasons.push(`Same path as ${m.label} (${Math.round(m.coverage * 100)}% of its path)`));
  hits.filter((h) => HIGH.has(h.type)).slice(0, 3).forEach((h) => reasons.push(`Reaches ${h.label} in ${h.hops} hop(s)`));

  return {
    score, verdict, counts, reasons, hits, incidents, breach,
    breakdown: { base: round(base), incidents: round(incidentScore), breach: breachScore },
    truncated: w.truncated,
  };
}

const round = (x) => Math.round(x * 100) / 100;
