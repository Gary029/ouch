// Delegation chains: an AI agent acting for another agent (OWASP ASI03: a manager that delegates without
// least-privilege scoping; Okta: each hop "should have narrower permissions than the one before it").
// No Forge imports: the Jira client is injected.
//
// How a delegation is stated (either one; the MCP/Rovo input wins when both are present):
//   MCP/Rovo input onBehalfOf     the delegating agent's task key (PAY-2) or its Atlassian account id
//   Jira issue property "ouch"    { delegatedFrom: "PAY-2" } on the delegate's work item, the convention Ouch
//                                 already uses for builtOn, version and path
// Why a property and not an issue link type: the property is read in the same issue request Ouch already makes
// (properties=ouch), works on every site without an admin creating a link type (link type names differ per site and
// per language), and is set by the agent through the REST API it already uses. A forged or wrong claim cannot widen
// anything: the effective clearance is the intersection of every clearance in the chain, so a claim only narrows.
//
// Who may state a delegation:
//   - ouch.delegatedFrom is honoured only on a work item assigned to an app account (an AI agent). Jira does not
//     record who set an entity property (property changes are not in the changelog), so Ouch cannot check that the
//     agent or the item's assignee set it; this is a known limitation. A claim still only narrows.
//   - A delegator's work item (onBehalfOf PAY-2, or a delegatedFrom key) must be assigned to an app account, and its
//     clearance is anchored on it only after a JQL search `key = "PAY-2" AND assignee = "<that app>"` confirms it.
//     An item assigned to a person or to nobody is not an AI agent's task: the chain is rejected (fail closed).
//   - onBehalfOf as an account id: that account's open assigned work items are its clearance.
// The chain is followed through each delegator's own work item (its delegatedFrom property) up to
// MAX_DELEGATION_DEPTH hops. A loop (an item or an agent seen twice), a chain that is too deep, a malformed
// onBehalfOf or a delegator item that cannot be read fails closed: every change is outside clearance.
import { validKey, validAccountId, agentClearance, noAssignment } from './graphSource.js';
import { walk } from './engine/index.js';
import { PROTECTABLE_TYPES, projectOf, builtInFor } from './settings.js';

export const MAX_DELEGATION_DEPTH = 3;
const KEY_RE = /^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$/i;

class ChainError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

async function readItem(jira, key) {
  const issue = await jira(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=assignee&properties=ouch`);
  const a = issue?.fields?.assignee;
  const from = issue?.properties?.ouch?.delegatedFrom;
  return { accountId: a?.accountType === 'app' ? a.accountId : null, delegatedFrom: from == null || from === '' ? null : String(from).trim() };
}

/** "PAY-2" -> { itemKey }, an account id -> { accountId }, anything else -> error. */
function parseRef(ref) {
  const s = String(ref ?? '').trim();
  if (KEY_RE.test(s)) return { itemKey: validKey(s) };
  try { return { accountId: validAccountId(s) }; } catch { throw new ChainError('invalid', 'onBehalfOf is neither a work item key nor an account id'); }
}

/**
 * The delegation chain for an agent working on delegateKey: [{ itemKey, accountId }], the delegate first.
 * Returns { links, error } — links has one entry (no delegation) when nothing says the agent acts for another,
 * error is null or { code: 'cycle' | 'depth' | 'invalid' | 'unreadable' | 'unassigned', message }.
 */
export async function delegationChain(jira, { delegateKey, delegateAgentId = null, onBehalfOf = null, maxDepth = MAX_DELEGATION_DEPTH } = {}) {
  const links = [];
  try {
    const first = await readItem(jira, delegateKey).catch(() => ({ accountId: null, delegatedFrom: null }));
    links.push({ itemKey: delegateKey, accountId: delegateAgentId ?? first.accountId });
    // The property counts only on an item an AI agent holds (see the header).
    const fromProperty = first.accountId ? first.delegatedFrom : null;
    let next = onBehalfOf != null && String(onBehalfOf).trim() !== '' ? parseRef(onBehalfOf) : fromProperty ? parseRef(fromProperty) : null;
    while (next) {
      if (links.length - 1 >= maxDepth) throw new ChainError('depth', `the delegation chain is longer than ${maxDepth} hops`);
      if (next.itemKey && links.some((l) => l.itemKey === next.itemKey)) throw new ChainError('cycle', `the delegation chain loops back to ${next.itemKey}`);
      if (next.accountId) {
        if (links.some((l) => l.accountId === next.accountId)) throw new ChainError('cycle', 'the delegation chain loops back to an agent already in it');
        links.push({ itemKey: null, accountId: next.accountId });
        break; // an account has no work item to follow further
      }
      let item;
      try { item = await readItem(jira, next.itemKey); } catch { throw new ChainError('unreadable', `${next.itemKey} in the delegation chain cannot be opened`); }
      if (!item.accountId) throw new ChainError('unassigned', `${next.itemKey} in the delegation chain is not assigned to an AI agent`);
      if (item.accountId && links.some((l) => l.accountId === item.accountId)) throw new ChainError('cycle', 'the delegation chain loops back to an agent already in it');
      links.push({ itemKey: next.itemKey, accountId: item.accountId });
      next = item.delegatedFrom ? parseRef(item.delegatedFrom) : null;
    }
    return { links, error: null };
  } catch (e) {
    if (e instanceof ChainError) return { links, error: { code: e.code, message: e.message } };
    throw e;
  }
}

/**
 * The effective clearance of a chain of clearances (the delegate's first), on a loaded graph:
 *   anchors    only anchors (of any part) that lie inside every part's reach (walk from that part's anchors)
 *   reach      the smallest; guardHops the largest; denyTypes the union
 * A part's anchors outside the graph clear nothing here, as in engine checkClearance.
 */
export function intersectClearances(graph, parts) {
  const regions = parts.map((p) => {
    const present = (p.anchors || []).filter((a) => graph.nodes.has(a));
    return present.length ? walk(graph, present, { maxHops: p.reach }).dist : new Map();
  });
  const all = [...new Set(parts.flatMap((p) => p.anchors || []))];
  const anchors = all.filter((a) => regions.every((r) => r.has(a)));
  const deny = new Set(parts.flatMap((p) => p.denyTypes || []));
  return {
    anchors,
    reach: Math.min(...parts.map((p) => p.reach)),
    guardHops: Math.max(...parts.map((p) => p.guardHops)),
    denyTypes: [...PROTECTABLE_TYPES.filter((t) => deny.has(t)), ...[...deny].filter((t) => !PROTECTABLE_TYPES.includes(t))],
  };
}

const engineFields = (c) => ({ anchors: [...(c.anchors || [])], reach: c.reach, guardHops: c.guardHops, denyTypes: [...(c.denyTypes || [])] });

/**
 * Adds a delegation to the clearance of the delegate (from clearanceFor). Reads the chain; with a delegation, the
 * clearance carries `delegation: { links, parts, error }` and runAssessment narrows it on the graph
 * (resolveDelegated). A rejected chain gives a fail-closed clearance (no anchors) with the reason.
 * settingsFor(projectKey) resolves each delegator's own project settings.
 */
export async function withDelegation(jira, clearance, { delegateKey, delegateAgentId, onBehalfOf, settingsFor } = {}) {
  if (!delegateKey) return clearance;
  const { links, error } = await delegationChain(jira, { delegateKey, delegateAgentId, onBehalfOf });
  if (error) {
    const closed = noAssignment('delegation', `${error.message}, so every change is outside clearance`, { links }, clearance.settings ?? null);
    return { ...closed, settings: clearance.settings, delegation: { links, parts: [], error } };
  }
  if (links.length < 2) return clearance;
  const parts = [engineFields(clearance)];
  for (const l of links.slice(1)) {
    const project = projectOf(l.itemKey ?? delegateKey);
    const settings = settingsFor ? await settingsFor(project) : builtInFor(project);
    const c = l.itemKey
      ? await agentClearance(jira, { taskKey: l.itemKey, taskOwner: l.accountId, settings })
      : await agentClearance(jira, { agentAccountId: l.accountId, settings });
    parts.push(engineFields(c));
  }
  return { ...clearance, delegation: { links, parts, error: null } };
}

/** The clearance the engine checks: for a delegation, the intersection on this graph; otherwise unchanged. */
export function resolveDelegated(graph, clearance) {
  const d = clearance?.delegation;
  if (!d || d.error || d.parts.length < 2) return clearance;
  return { ...clearance, ...intersectClearances(graph, d.parts) };
}

/** "PAY-13 (Coding agent) acting for PAY-2 (Triage agent)". name(accountId) -> display name | null. */
export function chainText(links, name = () => null) {
  const one = (l) => {
    const who = (l.accountId && name(l.accountId)) || 'AI agent';
    return l.itemKey ? `${l.itemKey} (${who})` : `${who} (account …${String(l.accountId).slice(-6)})`;
  };
  return links.map(one).reduce((acc, s, i) => (i === 0 ? s : `${acc} acting for ${s}`), '');
}

/** The delegation block of a verdict, or null. */
export function delegationOut(clearance, name) {
  const d = clearance?.delegation;
  if (!d) return null;
  return {
    chain: d.links.map((l) => ({ itemKey: l.itemKey, accountId: l.accountId })),
    text: chainText(d.links, name),
    rejected: d.error ? d.error.message : null,
  };
}
