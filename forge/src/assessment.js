// The core of every check, with no Forge imports: the Jira client is injected, so tests run it on test/fakeJira.js.
// index.js wires it to the panel, the Rovo actions, the MCP tools and the assignment trigger.
import { assess, walk, pathTo, staleOnDecision, soleOwnership, nextExpert } from './engine/index.js';
import { buildGraph, conduitsFor, agentClearance, noAssignment, validKey } from './graphSource.js';
import { builtInFor, projectOf } from './settings.js';
import { PAUSED_MESSAGE } from './activity.js';

/**
 * Who Ouch assumes makes the change, and why. `via` is the entry point the call came through:
 *   mcp      always an AI agent: the MCP server exists for AI clients, and the MCP tools are separate
 *            actions with their own handlers, so a caller cannot talk its way into a human check.
 *   trigger  actorKind decided by onChange from the assignee's account type.
 *   rovo     the Rovo agent says who makes the change (actorKind input); a person unless it says agent.
 *   panel    the person/agent switch in the issue panel.
 */
export function resolveActor({ via, actorKind } = {}) {
  const said = String(actorKind ?? '').trim().toLowerCase();
  const agent = said === 'agent';
  switch (via) {
    case 'mcp':
      return { kind: 'agent', why: `assessed as an AI agent: called through MCP${said && !agent ? ` (the caller said "${said.slice(0, 20)}", but MCP calls are always checked as an agent)` : ''}` };
    case 'trigger':
      return agent
        ? { kind: 'agent', why: 'assessed as an AI agent: the work item was assigned to an app account' }
        : { kind: 'human', why: 'assessed as a person: the work item was changed by a person' };
    case 'rovo':
      return agent
        ? { kind: 'agent', why: 'assessed as an AI agent: Rovo said an AI agent makes the change' }
        : { kind: 'human', why: said === 'human' ? 'assessed as a person: Rovo said a person makes the whole change' : 'assessed as a person: no actor kind was given' };
    case 'panel':
      return agent
        ? { kind: 'agent', why: 'assessed as an AI agent: the panel’s agent view (an agent assigned this work item)' }
        : { kind: 'human', why: 'assessed as a person: the panel’s person view' };
    default:
      throw new Error(`unknown entry point ${via}`);
  }
}

/**
 * The clearance for an agent arriving through `via`.
 *   panel    what-if view: an agent whose task is the work item the panel is open on.
 *   rovo/mcp the agent's stated taskKey; without one, the calling user's open assigned items.
 *   trigger  the open items assigned to the agent's app account, including the item just assigned.
 * Reach, guard distance and protected types come from the settings of the checked item's project:
 * settingsFor(projectKey) (settings.js settingsReader, one per invocation) or, without it, the built-in ones.
 * Every entry point (panel, Rovo, MCP, assignment trigger, workflow validator) comes through here.
 * The result's `settings` says which settings applied.
 */
export async function clearanceFor(client, via, { issueKey, taskKey, agentAccountId, settingsFor } = {}) {
  const project = projectOf(issueKey);
  const settings = settingsFor ? await settingsFor(project) : builtInFor(project);
  const c = await (async () => {
    if (via === 'panel') return agentClearance(client, { taskKey: issueKey, settings });
    if (via === 'trigger') {
      if (!agentAccountId) return noAssignment('assignee', 'the agent’s account is unknown, so every change is outside clearance', {}, settings);
      return agentClearance(client, { agentAccountId, include: [issueKey], settings });
    }
    return agentClearance(client, { taskKey, settings });
  })();
  return { ...c, settings };
}

/** The app accounts assigned to issueKey in the graph (agent nodes next to it), without the "user:" prefix. */
export function assignedAgents(graph, issueKey) {
  return graph.neighbours(issueKey)
    .map(({ id }) => graph.node(id))
    .filter((n) => n?.type === 'agent' && n.id.startsWith('user:'))
    .map((n) => n.id.slice(5));
}

/** A result turned to stop because the agent is paused. The score and reasons of the graph stay. */
export function pausedResult(result) {
  return { ...result, verdict: 'stop', paused: true, reasons: [`${PAUSED_MESSAGE}.`, ...result.reasons] };
}

/**
 * Builds the graph around issueKey and assesses it for actor ({ kind, why, accountId? }) with the given clearance.
 * graphLimits ({ maxDepth, maxIssues }) narrows the walk, for callers on a short time budget (the workflow validator).
 * pausedFor(accountId) -> { paused } | null is the kill switch: for an agent whose account is paused, the verdict
 * is stop. The account is actor.accountId (the MCP/Rovo caller, the assigned agent for the trigger) or, when it
 * is not known (the panel's what-if view), the app accounts assigned to the item. `rawResult` is the verdict
 * before the pause, so a cached verdict does not outlive a resume.
 */
export async function runAssessment(client, issueKey, { actor, clearance = null, graphLimits, pausedFor } = {}) {
  if (!actor || !['human', 'agent'].includes(actor.kind)) throw new Error('runAssessment needs an actor');
  if (actor.kind === 'agent' && !clearance) throw new Error('an agent is always assessed against a clearance');
  const { graph, incidents } = await buildGraph(client, issueKey, graphLimits);
  if (!graph.nodes.has(issueKey)) throw new Error(`Ouch cannot open ${issueKey}: it does not exist or you cannot see it`);
  const engineActor = { kind: actor.kind, clearance: actor.kind === 'agent' ? clearance : null };
  // Impact travels through issues labelled ouch-type-code/service. On a site without those labels every
  // issue is a work item, so fall back to treating work items as conduits.
  const conduits = conduitsFor(graph);
  const result = assess(graph, { epicenters: [issueKey], actor: engineActor, maxHops: 4, conduits }, { incidents });
  const epi = graph.node(issueKey);
  const extras = {};
  if (epi?.type === 'decision') extras.stale = staleOnDecision(graph, issueKey);
  const people = [...graph.nodes.values()].filter((n) => n.type === 'person' || n.type === 'agent');
  extras.singlePoints = people
    .map((p) => {
      const sole = soleOwnership(graph, p.id);
      return sole.length ? { id: p.id, label: p.label, sole, next: nextExpert(graph, p.id, sole.map((s) => s.id)) } : null;
    })
    .filter(Boolean);
  extras.handTo = pickReviewer(graph, result, extras.singlePoints);
  let out = result;
  if (actor.kind === 'agent' && pausedFor) {
    const ids = actor.accountId ? [actor.accountId] : assignedAgents(graph, issueKey);
    const states = await Promise.all(ids.map((id) => pausedFor(id)));
    if (states.some((s) => s?.paused)) out = pausedResult(result);
  }
  return { key: issueKey, graph, result: out, rawResult: result, extras, actor, clearance: engineActor.clearance };
}

function pickReviewer(graph, result, singlePoints) {
  // The human who knows the riskiest hit best: the next expert of a single point inside the radius,
  // otherwise the closest person in the radius.
  const inRadius = new Set(result.hits.map((h) => h.id));
  const sp = singlePoints.find((s) => s.sole.some((x) => inRadius.has(x.id)) && s.next);
  if (sp) return sp.next.label;
  const person = result.hits.filter((h) => h.type === 'person').sort((a, b) => a.hops - b.hops)[0];
  return person ? person.label : null;
}

export const serialiseGraph = (g, result) => {
  const dist = Object.fromEntries(result.hits.map((h) => [h.id, h.hops]));
  return {
    nodes: [...g.nodes.values()].map((n) => ({ id: n.id, type: n.type, label: n.label, hops: dist[n.id] ?? null })),
    edges: g.edges.map((e) => ({ from: e.from, to: e.to, type: e.type })),
  };
};

const clearanceOut = (c) => (c ? { anchors: c.anchors, basis: c.basis?.source ?? null, note: c.basis?.note ?? null, settings: c.settings?.text ?? null } : null);

export const summary = ({ key, result, extras, actor, clearance }) => ({
  workItem: key,
  verdict: result.verdict,
  score: result.score,
  actor: actor.kind,
  assessedAs: actor.why,
  clearance: clearanceOut(clearance),
  reasons: result.reasons,
  handTo: result.verdict === 'pass' ? null : extras.handTo,
  hitCounts: result.counts,
  breach: result.breach ? { reason: result.breach.reason, path: result.breach.path } : null,
  incidents: result.incidents,
  stale: extras.stale,
  ...(result.paused ? { paused: PAUSED_MESSAGE } : {}),
});

const keyFrom = (p = {}) => validKey(p.issueKey || p.context?.jira?.issueKey);

/**
 * check-change (Rovo) and check-change-mcp (MCP). Returns the full assessment; summary() is the tool output.
 * opts: { settingsFor, pausedFor, callerId } — callerId is the account the call runs as (from the Forge context,
 * never from the payload); a paused caller checked as an agent gets stop.
 */
export async function checkChangeVia(client, payload = {}, via, { settingsFor, pausedFor, callerId } = {}) {
  if (via !== 'rovo' && via !== 'mcp') throw new Error(`check-change is not served via ${via}`);
  const key = keyFrom(payload);
  const actor = { ...resolveActor({ via, actorKind: payload.actorKind }), accountId: callerId ?? null };
  const clearance = actor.kind === 'agent' ? await clearanceFor(client, via, { issueKey: key, taskKey: payload.taskKey, settingsFor }) : null;
  return runAssessment(client, key, { actor, clearance, pausedFor: callerId ? pausedFor : undefined });
}

/** context-pack (Rovo) and context-pack-mcp (MCP): always for an agent about to work on the item. */
export async function contextPackVia(client, payload = {}, via, { settingsFor, pausedFor, callerId } = {}) {
  if (via !== 'rovo' && via !== 'mcp') throw new Error(`context-pack is not served via ${via}`);
  const key = keyFrom(payload);
  const actor = { ...(via === 'mcp' ? resolveActor({ via }) : { kind: 'agent', why: 'assessed as an AI agent: a context pack is for an agent about to work on the item' }), accountId: callerId ?? null };
  const clearance = await clearanceFor(client, via, { issueKey: key, taskKey: payload.taskKey, settingsFor });
  const { graph, result, extras } = await runAssessment(client, key, { actor, clearance, pausedFor: callerId ? pausedFor : undefined });
  const decisions = graph.edges
    .filter((e) => e.type === 'built_on' && (e.from === key || e.to === key))
    .map((e) => {
      const d = graph.node(e.to === key ? e.from : e.to);
      return { decision: d.label, builtOnVersion: e.attrs.version, currentVersion: d.attrs.version, stale: (e.attrs.version ?? 0) < (d.attrs.version ?? 0) };
    });
  return {
    workItem: key,
    assessedAs: actor.why,
    clearance: clearanceOut(clearance),
    insideClearance: !result.breach,
    decisions,
    owners: graph.neighbours(key).filter(({ id }) => ['person', 'agent'].includes(graph.node(id).type)).map(({ id }) => graph.node(id).label),
    onlyExperts: extras.singlePoints.map((s) => ({ person: s.label, only: s.sole.map((x) => x.label), next: s.next?.label })),
    pastIncidents: result.incidents,
    customerImpact: result.hits.filter((h) => h.type === 'customer').map((h) => ({ what: h.label, hops: h.hops })),
    ...(result.paused ? { paused: PAUSED_MESSAGE } : {}),
    rule: result.paused
      ? `${PAUSED_MESSAGE}. Make no changes until an admin resumes it.`
      : clearance.anchors.length
      ? `Ask a human before changing anything outside ${clearance.anchors.join(', ')} and their direct links.`
      : 'No assignment was found: ask a human before changing anything.',
  };
}

/** explain-path (Rovo and MCP): no actor involved. */
export async function explainPathWith(client, payload = {}) {
  const key = keyFrom(payload);
  const target = String(payload.target || '').trim();
  const { graph } = await buildGraph(client, key);
  if (!graph.nodes.has(key)) throw new Error(`Ouch cannot open ${key}: it does not exist or you cannot see it`);
  const w = walk(graph, [key], { maxHops: 6 });
  const id = graph.nodes.has(target) ? target : target ? [...graph.nodes.values()].find((n) => n.label.toLowerCase().includes(target.toLowerCase()))?.id : undefined;
  if (!id || !w.dist.has(id)) return { workItem: key, target, reachable: false };
  return { workItem: key, target: graph.node(id).label, hops: w.dist.get(id), path: pathTo(w, id).map((x) => graph.node(x).label) };
}
