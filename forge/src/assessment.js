// The core of every check, with no Forge imports: the Jira client is injected, so tests run it on test/fakeJira.js.
// index.js wires it to the panel, the Rovo actions, the MCP tools and the assignment trigger.
import { assess, walk, pathTo, staleOnDecision, soleOwnership, nextExpert, HUB_DECAY_V3 } from './engine/index.js';
import { buildGraph, conduitsFor, agentClearance, noAssignment, validKey } from './graphSource.js';
import { builtInFor, projectOf } from './settings.js';
import { PAUSED_MESSAGE } from './activity.js';
import { laneNodes, collisionFor, applyCollision, overlapInfo, lanesOut, sharedKeys, nameIn } from './lanes.js';
import { withDelegation, resolveDelegated, delegationOut, chainText } from './delegation.js';
import { handoffFor } from './handoff.js';

/**
 * Who Ouch assumes makes the change, and why. `via` is the entry point the call came through:
 *   mcp      always an AI agent: the MCP server exists for AI clients, and the MCP tools are separate
 *            actions with their own handlers, so a caller cannot talk its way into a human check.
 *   trigger  actorKind decided by onChange from the assignee's account type.
 *   rovo     the Rovo agent says who makes the change (actorKind input); an AI agent unless it says "human"
 *            explicitly (Rovo itself making or proposing any part of the change is an agent's change).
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
      if (said === 'human') return { kind: 'human', why: 'assessed as a person: Rovo said a person makes the whole change' };
      return agent
        ? { kind: 'agent', why: 'assessed as an AI agent: Rovo said an AI agent makes the change' }
        : { kind: 'agent', why: `assessed as an AI agent: Rovo did not say a person makes the whole change${said ? ` (it said "${said.slice(0, 20)}")` : ''}` };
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
 * Delegation (delegation.js): onBehalfOf (MCP/Rovo input) or the property ouch.delegatedFrom on the agent's own
 * work item (taskKey, else issueKey) makes the clearance the intersection of the chain's clearances; the result
 * then carries `delegation`, resolved on the graph by runAssessment. A rejected chain fails closed.
 */
export async function clearanceFor(client, via, { issueKey, taskKey, agentAccountId, settingsFor, onBehalfOf, includeIssue = true } = {}) {
  const project = projectOf(issueKey);
  const settings = settingsFor ? await settingsFor(project) : builtInFor(project);
  const c = await (async () => {
    // The panel's what-if is about the item itself, not a task an agent claims: no assignment check.
    if (via === 'panel') return agentClearance(client, { taskKey: issueKey, taskOwner: false, settings });
    if (via === 'trigger') {
      if (!agentAccountId) return noAssignment('assignee', 'the agent’s account is unknown, so every change is outside clearance', {}, settings);
      // includeIssue: the item was just assigned to this agent (the search index may lag). The validator passes
      // false when the agent moving the item is not its assignee.
      return agentClearance(client, { agentAccountId, include: includeIssue ? [issueKey] : [], settings });
    }
    return agentClearance(client, { taskKey, settings });
  })();
  const own = { ...c, settings };
  const hasTask = taskKey != null && String(taskKey).trim() !== '';
  const delegateKey = via === 'panel' || via === 'trigger' || !hasTask ? issueKey : validKey(taskKey);
  const stated = onBehalfOf != null && String(onBehalfOf).trim() !== '';
  // Nothing to narrow without anchors, unless the caller states a delegation (recorded, and checked for loops).
  if (!own.anchors.length && !stated) return own;
  return withDelegation(client, own, { delegateKey, delegateAgentId: agentAccountId ?? null, onBehalfOf: stated ? onBehalfOf : null, settingsFor });
}

/** The app accounts assigned to issueKey in the graph (agent nodes next to it), without the "user:" prefix. */
export function assignedAgents(graph, issueKey) {
  return graph.neighbours(issueKey)
    .map(({ id }) => graph.node(id))
    .filter((n) => n?.type === 'agent' && n.id.startsWith('user:'))
    .map((n) => n.id.slice(5));
}

/** Said when the kill switch cannot be read for an agent's MCP/Rovo check: treated as paused (fail closed). */
export const PAUSE_UNREADABLE = 'Ouch could not read whether this AI agent is paused, so it is treated as paused: make no changes and try again later';

/** A result turned to stop because the agent is paused (or its pause state could not be read). The score and reasons of the graph stay. */
export function pausedResult(result, { unreadable = false } = {}) {
  return { ...result, verdict: 'stop', paused: true, ...(unreadable ? { pauseUnreadable: true } : {}), reasons: [`${unreadable ? PAUSE_UNREADABLE : PAUSED_MESSAGE}.`, ...result.reasons] };
}

/**
 * Builds the graph around issueKey and assesses it for actor ({ kind, why, accountId? }) with the given clearance.
 * graphLimits ({ maxDepth, maxIssues }) narrows the walk, for callers on a short time budget (the workflow validator).
 * pausedFor(accountId) -> { paused } | null is the kill switch: for an agent whose account is paused, the verdict
 * is stop. The account is actor.accountId (the MCP/Rovo caller, the assigned agent for the trigger) or, when it
 * is not known (the panel's what-if view), the app accounts assigned to the item. `rawResult` is the verdict
 * before the pause and before any lane collision, so a cached verdict outlives neither a resume nor a release.
 * settings: resolved project settings for a person's check (an agent's come with its clearance); hubCap on
 * passes the engine's hub cap (HUB_DECAY_V3).
 * lanes: { open: [lanes] | null, laneItem?, nowMs? } turns on the collision radar (lanes.js). open null means the
 * registry could not be read: an agent's verdict is then at least warn (fail closed), a person's is unchanged.
 * A stopped verdict gets a handoff (handoff.js) in extras.handoff.
 */
export async function runAssessment(client, issueKey, { actor, clearance = null, graphLimits, pausedFor, settings = null, lanes = null, signal = null } = {}) {
  if (!actor || !['human', 'agent'].includes(actor.kind)) throw new Error('runAssessment needs an actor');
  if (actor.kind === 'agent' && !clearance) throw new Error('an agent is always assessed against a clearance');
  const { graph, incidents } = await buildGraph(client, issueKey, { ...(graphLimits || {}), signal });
  if (!graph.nodes.has(issueKey)) throw new Error(`Ouch cannot open ${issueKey}: it does not exist or you cannot see it`);
  const effective = actor.kind === 'agent' ? resolveDelegated(graph, clearance) : null;
  const engineActor = { kind: actor.kind, clearance: effective };
  const applied = (actor.kind === 'agent' ? clearance?.settings : settings) ?? null;
  // Impact travels through issues labelled ouch-type-code/service. On a site without those labels every
  // issue is a work item, so fall back to treating work items as conduits.
  const conduits = conduitsFor(graph);
  const change = { epicenters: [issueKey], actor: engineActor, maxHops: 4, conduits, ...(applied?.hubCap ? { hubDecay: HUB_DECAY_V3 } : {}) };
  let result = assess(graph, change, { incidents });
  const d = clearance?.delegation;
  if (actor.kind === 'agent' && d) {
    const text = chainText(d.links, nameIn(graph));
    result = d.error
      ? { ...result, reasons: [`Delegation rejected: ${d.error.message}`, ...result.reasons] }
      : { ...result, reasons: [...result.reasons, `Delegated: ${text}; the clearance is the overlap of every clearance in the chain`] };
  }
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
  const agentIds = actor.kind === 'agent' ? (actor.accountId ? [actor.accountId] : assignedAgents(graph, issueKey)) : [];
  let out = result;
  extras.laneNodes = laneNodes(graph, result, issueKey);
  const nowMs = lanes?.nowMs ?? Date.now();
  if (lanes) {
    if (lanes.open == null) {
      if (actor.kind === 'agent') {
        out = { ...out, verdict: out.verdict === 'stop' ? 'stop' : 'warn', lanesUnreadable: true, reasons: ['Ouch could not read the lane registry, so it cannot rule out another AI agent working on the same part', ...out.reasons] };
      }
    } else {
      const info = collisionFor({ nodes: extras.laneNodes, lanes: lanes.open, nowMs, agentIds, laneItem: lanes.laneItem ?? issueKey, issueKey, human: actor.kind === 'human' });
      await maskHidden(client, graph, info);
      extras.lanes = info;
      if (actor.kind === 'agent') out = applyCollision(out, info.collision, graph);
      else if (info.overlapping.length) out = { ...out, reasons: [...out.reasons, ...info.overlapping.slice(0, 2).map((o) => overlapInfo(o, graph))] };
    }
  }
  if (actor.kind === 'agent' && pausedFor) {
    const ids = agentIds;
    const states = await Promise.all(ids.map((id) => pausedFor(id)));
    // pausedFor may answer { paused: true, unreadable: true } (MCP/Rovo: an unreadable kill switch fails closed).
    if (states.some((s) => s?.paused)) out = pausedResult(out, { unreadable: states.some((s) => s?.paused && s.unreadable) });
  }
  if (out.verdict === 'stop') {
    extras.handoff = handoffFor({ graph, result: out, extras, issueKey, lanes: lanes?.open || [], nowMs, checkerIds: agentIds, settings: applied ?? builtInFor(projectOf(issueKey)) });
  }
  return { key: issueKey, graph, result: out, rawResult: result, extras, actor, clearance: engineActor.clearance };
}

/**
 * Lanes on work items the caller cannot open keep their place but lose the item key (itemKey "hidden"): Ouch never
 * names an item to someone who cannot see it. Items in the caller's graph are visible; others are checked (at most 5).
 */
async function maskHidden(client, graph, info) {
  const unknown = [...new Set(info.overlapping.map((o) => o.lane.issueKey).filter((k) => !graph.nodes.has(k)))].slice(0, 5);
  const seen = new Map(await Promise.all(unknown.map(async (k) => [k, await client(`/rest/api/3/issue/${encodeURIComponent(k)}?fields=summary`).then(() => true, () => false)])));
  const hide = (l) => (graph.nodes.has(l.issueKey) || seen.get(l.issueKey) ? l : { ...l, issueKey: HIDDEN_ITEM });
  info.overlapping = info.overlapping.map((o) => ({ ...o, lane: hide(o.lane) }));
  if (info.collision && !graph.nodes.has(info.collision.with.itemKey) && !seen.get(info.collision.with.itemKey)) {
    info.collision = { ...info.collision, with: { ...info.collision.with, itemKey: HIDDEN_ITEM } };
  }
}
/** Stands in for the key of a lane's work item the caller cannot open. */
export const HIDDEN_ITEM = 'a work item you cannot open';

function pickReviewer(graph, result, singlePoints) {
  // The human who knows the riskiest hit best: the next expert of a single point inside the radius,
  // otherwise the closest person in the radius.
  const inRadius = new Set(result.hits.map((h) => h.id));
  const sp = singlePoints.find((s) => s.sole.some((x) => inRadius.has(x.id)) && s.next);
  if (sp) return sp.next.label;
  const person = result.hits.filter((h) => h.type === 'person').sort((a, b) => a.hops - b.hops)[0];
  return person ? person.label : null;
}

/** The panel's graph. shared: node ids another agent's open lane also holds (the 3D view colours them amber). */
export const serialiseGraph = (g, result, shared = new Set()) => {
  const dist = Object.fromEntries(result.hits.map((h) => [h.id, h.hops]));
  return {
    nodes: [...g.nodes.values()].map((n) => ({ id: n.id, type: n.type, label: n.label, hops: dist[n.id] ?? null, ...(shared.has(n.id) ? { shared: true } : {}) })),
    edges: g.edges.map((e) => ({ from: e.from, to: e.to, type: e.type })),
  };
};

const clearanceOut = (c) => (c ? { anchors: c.anchors, basis: c.basis?.source ?? null, note: c.basis?.note ?? null, settings: c.settings?.text ?? null } : null);

const collisionOut = (c) => (c ? { with: { ...c.with }, shared: [...c.shared], heldSince: c.heldSince, severity: c.severity, approved: c.approved } : null);

export const summary = ({ key, graph, result, extras, actor, clearance }) => ({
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
  ...(result.paused ? { paused: result.pauseUnreadable ? PAUSE_UNREADABLE : PAUSED_MESSAGE } : {}),
  collision: collisionOut(result.collision),
  lanes: lanesOut(extras.lanes, graph),
  handoff: result.verdict === 'stop' ? extras.handoff ?? null : null,
  delegation: delegationOut(clearance, nameIn(graph)),
});

/** Shared node ids for serialiseGraph. */
export const sharedNodeIds = (out) => sharedKeys(out.extras?.lanes);

const keyFrom = (p = {}) => validKey(p.issueKey || p.context?.jira?.issueKey);

/**
 * check-change (Rovo) and check-change-mcp (MCP). Returns the full assessment; summary() is the tool output.
 * opts: { settingsFor, pausedFor, callerId } — callerId is the account the call runs as (from the Forge context,
 * never from the payload); a paused caller checked as an agent gets stop.
 */
export async function checkChangeVia(client, payload = {}, via, { settingsFor, pausedFor, callerId, lanes } = {}) {
  if (via !== 'rovo' && via !== 'mcp') throw new Error(`check-change is not served via ${via}`);
  const key = keyFrom(payload);
  const actor = { ...resolveActor({ via, actorKind: payload.actorKind }), accountId: callerId ?? null };
  const clearance = actor.kind === 'agent' ? await clearanceFor(client, via, { issueKey: key, taskKey: payload.taskKey, settingsFor, onBehalfOf: payload.onBehalfOf }) : null;
  const settings = actor.kind === 'human' && settingsFor ? await settingsFor(projectOf(key)) : null;
  return runAssessment(client, key, { actor, clearance, settings, pausedFor: callerId ? pausedFor : undefined, lanes: lanesFor(lanes, payload) });
}

/** The lanes option for a Rovo/MCP check: the agent's own lane is on its taskKey (else the item checked). */
function lanesFor(lanes, payload) {
  if (!lanes) return null;
  let laneItem = null;
  try { laneItem = payload.taskKey ? validKey(payload.taskKey) : null; } catch { laneItem = null; }
  return { ...lanes, ...(laneItem ? { laneItem } : {}) };
}

/** context-pack (Rovo) and context-pack-mcp (MCP): always for an agent about to work on the item. */
export async function contextPackVia(client, payload = {}, via, { settingsFor, pausedFor, callerId, lanes } = {}) {
  if (via !== 'rovo' && via !== 'mcp') throw new Error(`context-pack is not served via ${via}`);
  const key = keyFrom(payload);
  const actor = { ...(via === 'mcp' ? resolveActor({ via }) : { kind: 'agent', why: 'assessed as an AI agent: a context pack is for an agent about to work on the item' }), accountId: callerId ?? null };
  const clearance = await clearanceFor(client, via, { issueKey: key, taskKey: payload.taskKey, settingsFor, onBehalfOf: payload.onBehalfOf });
  const { graph, result, extras } = await runAssessment(client, key, { actor, clearance, pausedFor: callerId ? pausedFor : undefined, lanes: lanesFor(lanes, payload) });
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
    ...(result.paused ? { paused: result.pauseUnreadable ? PAUSE_UNREADABLE : PAUSED_MESSAGE } : {}),
    lanes: lanesOut(extras.lanes, graph),
    collision: collisionOut(result.collision),
    delegation: delegationOut(clearance, nameIn(graph)),
    rule: result.paused
      ? (result.pauseUnreadable ? `${PAUSE_UNREADABLE}.` : `${PAUSED_MESSAGE}. Make no changes until an admin resumes it.`)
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

/** Whether an MCP/Rovo agent check may open a lane: a verified task, no clearance breach, not stopped, lanes read. */
export function laneMayOpen(out) {
  const basis = out?.clearance?.basis;
  return out?.actor?.kind === 'agent' && basis?.source === 'task' && basis.verified === true && !!basis.taskKey
    && (out.clearance.anchors || []).length > 0 && !out.result.breach && out.result.verdict !== 'stop' && !out.result.lanesUnreadable;
}

const countOf = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;

const COMMENT_KEY_RE = /^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$/;

/**
 * The comment the assignment trigger posts on an agent's item that is not a pass: counts only, no names and no keys
 * of other items. issueKey (the item commented on) is linked (/browse/KEY), so the reader lands on its Ouch panel.
 */
export function verdictComment(result, actor, clearance, issueKey = null) {
  // No labels of linked items here: readers of this comment may not be allowed to see them.
  const title = result.verdict === 'stop' ? 'Ouch stopped this change' : 'Ouch: check before you ship';
  const high = ['customer', 'incident', 'decision', 'goal'].map((t) => (result.counts[t] ? `${result.counts[t]} ${t}` : null)).filter(Boolean);
  const lines = [
    ...(result.paused ? [`${PAUSED_MESSAGE}.`] : []),
    `Risk ${result.score}/100.${result.breach ? ' The change reaches outside the agent\u2019s clearance.' : ''}`,
    // Counts only: no keys, names or chains (readers of this comment may not be allowed to see those items).
    ...(result.collision ? [`Overlaps ${countOf(result.collision.shared.length, 'item')} with another AI agent\u2019s lane.`] : []),
    ...(clearance?.delegation?.links?.length > 1 ? [`Delegation: this AI agent acts for ${countOf(clearance.delegation.links.length - 1, 'other AI agent')}; its clearance is the overlap of theirs.`] : []),
    `${actor.why[0].toUpperCase()}${actor.why.slice(1)}.`,
    clearance?.anchors.length
      ? `Clearance anchored on ${clearance.anchors.length} open work item(s) assigned to the agent.`
      : 'No assignment found for the agent, so every change is outside clearance.',
    high.length ? `Within the blast radius: ${high.join(', ')}.` : 'No customer, incident, decision or goal in the blast radius.',
    // The item's own key only, linked to it: the panel there shows the paths, who to hand it to, and Approve.
    COMMENT_KEY_RE.test(String(issueKey ?? ''))
      ? [{ type: 'text', text: 'Open the Ouch panel on ' }, { type: 'text', text: issueKey, marks: [{ type: 'link', attrs: { href: `/browse/${issueKey}` } }] }, { type: 'text', text: ' for the paths and who to hand it to, or approve it there.' }]
      : 'Open the Ouch panel on this work item for the paths and who to hand it to, or approve it there.',
    'Posted automatically by Ouch when this work item was assigned to an AI agent.',
  ];
  const para = (t) => ({ type: 'paragraph', content: typeof t === 'string' ? [{ type: 'text', text: t }] : t });
  return {
    type: 'doc', version: 1,
    content: [
      { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: title }] },
      { type: 'bulletList', content: lines.map((t) => ({ type: 'listItem', content: [para(t)] })) },
    ],
  };
}
