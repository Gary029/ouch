// Handoff when a change is stopped: who can take it from here. A person (the next expert of what the change
// reaches, the same rule as the panel's "Hand to") and, if one exists, another AI agent already working nearby
// whose clearance covers this change (an open lane or an assignment in the graph). No Forge imports.
import { checkClearance } from './engine/index.js';
import { isOpen } from './lanes.js';

const KEY_RE = /^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$/;

/**
 * The person who knows the riskiest hit best, as { id, label, accountId }: the next expert (engine nextExpert) of a
 * single point inside the radius, otherwise the closest person in the radius. accountId is set only for real Jira
 * users (graph ids "user:<accountId>"); demo people have none. Never an agent.
 */
export function reviewerOf({ graph, result, extras }) {
  const inRadius = new Set(result.hits.map((h) => h.id));
  const sp = (extras.singlePoints || []).find((s) => s.sole.some((x) => inRadius.has(x.id)) && s.next);
  const pick = sp ? sp.next : result.hits.filter((h) => h.type === 'person').sort((a, b) => a.hops - b.hops)[0];
  if (!pick) return null;
  const id = String(pick.id);
  if (graph.node(id)?.type === 'agent') return null;
  return { id, label: pick.label || graph.node(id)?.label || 'a teammate', accountId: id.startsWith('user:') ? id.slice(5) : null };
}

/** Agents assigned to work items in the graph: [{ accountId, itemKey }] (real Jira app accounts only). */
function assignedInGraph(graph) {
  const out = [];
  for (const e of graph.edges) {
    if (e.type !== 'worked_on') continue;
    const [item, who] = KEY_RE.test(e.from) ? [e.from, e.to] : [e.to, e.from];
    const n = graph.node(who);
    if (n?.type === 'agent' && who.startsWith('user:') && KEY_RE.test(item)) out.push({ accountId: who.slice(5), itemKey: item });
  }
  return out.sort((a, b) => a.itemKey.localeCompare(b.itemKey) || a.accountId.localeCompare(b.accountId));
}

/**
 * An agent other than the checker whose clearance (anchored on its own work item, with this project's reach,
 * guard and protected types) covers this change: no breach of that clearance. Open lanes first (earliest first),
 * then assignments in the graph.
 */
export function coveringAgent({ graph, issueKey, lanes = [], nowMs, checkerIds = [], settings }) {
  const skip = new Set(checkerIds.filter(Boolean));
  const fromLanes = lanes.filter((l) => isOpen(l, nowMs)).sort((a, b) => a.openedAtMs - b.openedAtMs).map((l) => ({ accountId: l.agentId, itemKey: l.issueKey, lane: true }));
  const seen = new Set();
  for (const c of [...fromLanes, ...assignedInGraph(graph)]) {
    const k = `${c.accountId}|${c.itemKey}`;
    if (skip.has(c.accountId) || seen.has(k)) continue;
    seen.add(k);
    if (!graph.nodes.has(c.itemKey)) continue;
    const clearance = { anchors: [c.itemKey], reach: settings?.reach ?? 1, guardHops: settings?.guardHops ?? 2, denyTypes: settings?.denyTypes ?? [] };
    if (!checkClearance(graph, [issueKey], clearance)) return c;
  }
  return null;
}

/**
 * The handoff block of a stopped verdict: { person: { id, label, accountId } | null, agent: { accountId, name,
 * itemKey, via: 'lane' | 'assignment' } | null, why }.
 */
export function handoffFor({ graph, result, extras, issueKey, lanes, nowMs, checkerIds, settings }) {
  const person = reviewerOf({ graph, result, extras });
  const c = coveringAgent({ graph, issueKey, lanes, nowMs, checkerIds, settings });
  const agent = c ? { accountId: c.accountId, name: graph.node(`user:${c.accountId}`)?.label ?? null, itemKey: c.itemKey, via: c.lane ? 'lane' : 'assignment' } : null;
  const parts = [];
  if (person) parts.push(`${person.label} knows what this change reaches best`);
  if (agent) parts.push(`the AI agent on ${agent.itemKey} has a clearance that covers this change`);
  const why = parts.length ? `${parts.join('; ')}.` : 'No one nearby was found: pick a reviewer in Jira.';
  return { person, agent, why };
}

/**
 * One short sentence: "Hand it to Budi, or the AI agent working on PAY-1." With names: false (the workflow
 * validator's message and the verdict cached for it) no display name: the person is "the person the Ouch panel
 * names on this work item".
 */
export function handoffSentence(h, { names = true } = {}) {
  if (!h || (!h.person && !h.agent)) return '';
  const agentText = h.agent ? `the AI agent working on ${h.agent.itemKey}` : null;
  const personText = h.person ? (names ? h.person.label : 'the person the Ouch panel names on this work item') : null;
  const who = [personText, agentText].filter(Boolean).join(', or ');
  return `Hand it to ${who}.`;
}
