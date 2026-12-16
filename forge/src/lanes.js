// Collision radar and lane holding: two AI agents working on changes whose blast radii meet on the same service,
// code or high-risk item (OWASP ASI08 cascading failures; MAST FM-2.5). No Forge imports: the lane registry is
// injected (index.js backs it with Forge SQL, tests with test/memStores.js), and so is the realtime ping.
//
// A lane is an AI agent's claim on the part of the graph its work item reaches:
//   { id, issueKey, agentId, nodes: [{ id, type }], shared, via, openedAtMs, expiresAtMs, releasedAtMs, collided: [keys] }
// nodes are the item itself, the code and services its change reaches, and the high-risk items (customer,
// incident, decision, goal) within reach. People, teams, agents, pages and plain work items never count: a shared
// person or team would link every change to everything (the engine v1 lesson).
//
// Rules
//   - A lane opens when an agent starts work: assignment (trigger walk), a validator-allowed move into an
//     In Progress status, or an MCP/Rovo agent check with a taskKey that did not stop. Opening again merges the
//     nodes and extends the expiry. A lane is released when its item moves to a Done status, when the item is
//     assigned to someone else, or after LANE_TTL_MS.
//   - The first agent holds the lane. Another agent whose change overlaps it on a shared node collides: its verdict
//     is at least warn, and stop if a shared node is a service or a high-risk item. The workflow validator blocks
//     the second agent's guarded transitions while the collision lasts.
//   - A person's approval (Ouch panel) of the second agent's item lets it through and opens its lane as shared: the
//     overlap is then shown, not enforced.
//   - Lanes opened by an MCP or Rovo check (via 'mcp' / 'rovo') run on a person's token: their holder is the calling
//     user's account, not an app. They never block an app agent in the workflow validator (blocksAgents), and are
//     only opened for a verified task (graphSource.agentClearance) with a check inside clearance that did not stop.
//   - The validator decides a lane lock by insert, re-read, decide: a move into In Progress opens its lane first,
//     re-reads the open lanes and then applies "earliest lane holds" (openedAtMs, then the auto-increment id), so two
//     agents moving at once see the same order and exactly one goes through; the other drops the lane it opened.
//     There is no unique index on (issue, agent, open): a duplicate open lane of one agent on one item (two inserts
//     at once) is released on the next start, keeping the earliest.
//   - People are never blocked: a person's check shows the overlap as information only.
//   - Realtime pings carry no issue data, only { phase: 'lanes' } on the channel of each item involved.

export const LANE_TTL_MS = 24 * 60 * 60 * 1000;
export const HIGH_RISK = ['customer', 'incident', 'decision', 'goal'];
/** Node types a lane is made of, besides the item itself. */
export const LANE_TYPES = new Set(['service', 'code', ...HIGH_RISK]);
/** Shared node types that make a collision a stop rather than a warn. */
const STOP_TYPES = new Set(['service', ...HIGH_RISK]);
export const MAX_LANE_NODES = 120;
export const LANES_PHASE = 'lanes';
/** Entry points whose lanes are held by a person's token (the MCP/Rovo caller), not by an app account. */
export const USER_VIAS = new Set(['mcp', 'rovo']);
/** Whether a lane can hold against an app agent in the workflow validator: not one opened on a person's token. */
export const blocksAgents = (lane) => !USER_VIAS.has(lane.via);
const KEY_RE = /^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$/;
const RANK = { pass: 0, warn: 1, stop: 2 };

export const channelOf = (issueKey) => `ouch-issue-${issueKey}`;

/** The nodes of a lane, from an assessment of issueKey: the item, code and services reached, high-risk items reached. */
export function laneNodes(graph, result, issueKey) {
  const out = new Map();
  const self = graph.node(issueKey);
  if (self) out.set(issueKey, self.type);
  for (const h of result.hits || []) {
    if (!LANE_TYPES.has(h.type) || !KEY_RE.test(h.id)) continue;
    out.set(h.id, h.type);
  }
  return [...out].slice(0, MAX_LANE_NODES).map(([id, type]) => ({ id, type }));
}

export const isOpen = (lane, nowMs) => !lane.releasedAtMs && Number(lane.expiresAtMs) > nowMs;
/** a was opened before b (ties: the lower id). */
export const earlier = (a, b) => a.openedAtMs < b.openedAtMs || (a.openedAtMs === b.openedAtMs && Number(a.id) < Number(b.id));

/** Nodes in both lists that count for a collision (service, code, high-risk), with their type. */
export function sharedNodes(mine, theirs) {
  const t = new Map(theirs.map((n) => [n.id, n.type]));
  return mine.filter((n) => t.has(n.id) && LANE_TYPES.has(n.type || t.get(n.id))).map((n) => ({ id: n.id, type: n.type || t.get(n.id) }));
}

const severityOf = (shared) => (shared.some((n) => STOP_TYPES.has(n.type)) ? 'stop' : 'warn');
const byWeight = (a, b) => (STOP_TYPES.has(b.type) - STOP_TYPES.has(a.type)) || a.id.localeCompare(b.id);

/**
 * Where a change (its lane nodes) meets the open lanes of other agents.
 *   agentIds   the agent(s) making the change ([] for a person or an unassigned what-if)
 *   laneItem   the work item the change belongs to (its own lane, if any, is on this item)
 *   issueKey   the item checked (lanes on it or on laneItem are this change's own, never a collision)
 *   human      a person: every overlap is information, never a collision
 * Returns { own, overlapping: [{ lane, shared, holdsFirst }], collision | null }. collision is the earliest lane
 * that holds against this change: { with: { agentAccountId, itemKey }, shared: [keys], sharedNodes, heldSince,
 * severity, approved }. approved: this change's own lane was opened with a person's approval, so the collision is
 * shown but does not change the verdict.
 */
export function collisionFor({ nodes, lanes = [], nowMs, agentIds = [], laneItem, issueKey, human = false }) {
  const mine = new Set(agentIds.filter(Boolean));
  const ownItems = new Set([laneItem, issueKey].filter(Boolean));
  const open = lanes.filter((l) => isOpen(l, nowMs));
  const own = open.filter((l) => mine.has(l.agentId) && l.issueKey === laneItem).sort((a, b) => (earlier(a, b) ? -1 : 1))[0] ?? null;
  const holding = open.filter((l) => ownItems.has(l.issueKey)).sort((a, b) => (earlier(a, b) ? -1 : 1))[0] ?? null;
  const ref = own ?? (human ? holding : null);
  const overlapping = open
    .filter((l) => !ownItems.has(l.issueKey) && !mine.has(l.agentId))
    .map((l) => ({ lane: l, shared: sharedNodes(nodes, l.nodes || []).sort(byWeight) }))
    .filter((o) => o.shared.length)
    .map((o) => ({ ...o, holdsFirst: !ref || earlier(o.lane, ref) }))
    .sort((a, b) => (earlier(a.lane, b.lane) ? -1 : 1));
  if (human) return { own: holding, overlapping, collision: null };
  const first = overlapping.find((o) => o.holdsFirst);
  const collision = first ? {
    with: { agentAccountId: first.lane.agentId, itemKey: first.lane.issueKey },
    shared: first.shared.map((n) => n.id),
    sharedNodes: first.shared,
    heldSince: first.lane.openedAtMs,
    severity: severityOf(first.shared),
    approved: own?.shared === true,
  } : null;
  return { own, overlapping, collision };
}

/** The display name of an account if the graph has it (an assignee read by this caller), else null. */
export const nameIn = (graph) => (accountId) => (accountId ? graph?.node(`user:${accountId}`)?.label ?? null : null);
const listOf = (items) => (items.length <= 1 ? items.join('') : items.length === 2 ? `${items[0]} and ${items[1]}` : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

/** "PAY-4 Checkout and PAY-3 Payments API" (labels where the graph has them, at most 3, then "and N more"). */
export function sharedText(keys, graph) {
  const label = (k) => (graph?.node(k)?.label && String(graph.node(k).label).startsWith(k) ? graph.node(k).label : k);
  const shown = keys.slice(0, 3).map(label);
  if (keys.length > 3) shown.push(`${keys.length - 3} more`);
  return listOf(shown);
}

/** The reason line of a collision: "Overlaps PAY-4 Checkout and PAY-3 Payments API with the lane held by Coding agent on PAY-2". */
export function collisionReason(c, graph) {
  const who = nameIn(graph)(c.with.agentAccountId) ?? 'another AI agent';
  const base = `Overlaps ${sharedText(c.shared, graph)} with the lane held by ${who} on ${c.with.itemKey}`;
  return c.approved ? `${base} (shared: a person approved this work item)` : base;
}

/** The reason line a person sees: the overlap, as information. */
export function overlapInfo(o, graph) {
  const who = nameIn(graph)(o.lane.agentId) ?? 'an AI agent';
  return `For information: overlaps ${sharedText(o.shared.map((n) => n.id), graph)} with the lane held by ${who} on ${o.lane.issueKey}`;
}

/** A result with the collision applied: verdict raised to the collision's severity (unless approved), reason first. */
export function applyCollision(result, collision, graph) {
  if (!collision) return result;
  const verdict = collision.approved || RANK[result.verdict] >= RANK[collision.severity] ? result.verdict : collision.severity;
  return { ...result, verdict, collision, reasons: [collisionReason(collision, graph), ...result.reasons] };
}

const hhmm = (ms) => new Date(ms).toISOString().slice(11, 16);

/** The same words as validator.approveHint(key) (lanes.js does not import the validator, which imports it). */
const approveHint = (key) => `Ask a person to approve it in the Ouch panel on ${KEY_RE.test(String(key ?? '')) ? key : 'this work item'}.`;

/**
 * The validator's message for a collision: the shared keys (no summaries: the message is shown to whoever moves the
 * item and stored in validator_decisions), the holding item, and how to proceed. key: the work item being moved,
 * named in the approval hint (validator.approveHint wording, which the activity page strips as the hint). note: an
 * optional " (…)" aside put before the hint.
 */
export function collisionMessage(c, key = null, note = '') {
  const shared = sharedText(c.shared, null);
  // Two sentences: what clashes, then what to do (wait, or the approve hint, which the activity page strips).
  return `Ouch held this move: another AI agent has been working on ${shared} through ${c.with.itemKey} since ${hhmm(c.heldSince)} UTC${note}. `
    + `Wait until ${c.with.itemKey} is done, or ${approveHint(key).replace(/^A/, 'a')}`;
}

/**
 * The panel's lanes block. holding: the lane on this item (the earliest, if several). overlapping: other agents'
 * lanes that share nodes with this change, earliest first; holdsFirst says whether that lane was there first.
 */
export function lanesOut(info, graph) {
  if (!info) return { holding: null, overlapping: [] };
  const name = nameIn(graph);
  const h = info.own;
  return {
    holding: h ? {
      agent: { accountId: h.agentId, name: name(h.agentId) }, itemKey: h.issueKey, since: h.openedAtMs, expiresAt: h.expiresAtMs,
      // Only nodes the caller's own graph holds: a lane's other nodes may be items the caller cannot open.
      shared: h.shared === true, nodes: (h.nodes || []).map((n) => n.id).filter((id) => !!graph?.node(id)),
    } : null,
    overlapping: info.overlapping.map((o) => ({
      agent: { accountId: o.lane.agentId, name: name(o.lane.agentId) }, itemKey: o.lane.issueKey,
      shared: o.shared.map((n) => n.id), heldSince: o.lane.openedAtMs, holdsFirst: o.holdsFirst,
    })),
  };
}

/** Node ids to colour amber in the 3D view: every node shared with an overlapping lane. */
export const sharedKeys = (info) => new Set((info?.overlapping || []).flatMap((o) => o.shared.map((n) => n.id)));

// ---------- the registry (I/O through an injected store) ----------

/**
 * The lane registry for one invocation.
 * store:
 *   listOpen(nowMs) -> lanes                         (open lanes: not released, not expired)
 *   insert(lane) -> id
 *   update(id, { nodes, expiresAtMs, shared, collided })
 *   release(ids, { atMs, why })
 *   event({ kind: 'opened' | 'collision' | 'released', issueKey, agentId, otherIssue, otherAgent, shared, via, atMs })
 * publish(channel, payload) sends a realtime ping; payloads are always { phase: 'lanes' }.
 * Reads are cached per invocation; writes refresh the cache.
 */
export function laneDesk(store, { publish = async () => {}, log = () => {}, now = Date.now, ttlMs = LANE_TTL_MS } = {}) {
  let cache = null;
  const open = async () => {
    if (!cache) cache = await store.listOpen(now());
    return cache;
  };
  const ping = async (keys) => {
    for (const k of new Set(keys.filter(Boolean))) {
      try { await publish(channelOf(k), { phase: LANES_PHASE }); } catch (e) { log(`lane ping not sent: ${e.message}`); }
    }
  };

  /** The open lanes read again from the store (after a write, to see what other instances wrote meanwhile). */
  const refresh = async () => { cache = null; return open(); };

  /**
   * Opens (or refreshes) the lane of agentId on issueKey and reports new collisions with lanes held before it.
   * Returns { lane, collision, created } (created: a new row was inserted by this call).
   */
  async function start({ issueKey, agentId, nodes, via, shared = false }) {
    if (!issueKey || !agentId) return null;
    const t = now();
    const lanes = await open();
    let lane = lanes.find((l) => l.issueKey === issueKey && l.agentId === agentId && isOpen(l, t));
    let created = false;
    if (lane) {
      const merged = [...new Map([...(lane.nodes || []), ...nodes].map((n) => [n.id, n])).values()].slice(0, MAX_LANE_NODES);
      lane = { ...lane, nodes: merged, expiresAtMs: t + ttlMs, shared: lane.shared || shared };
      await store.update(lane.id, { nodes: lane.nodes, expiresAtMs: lane.expiresAtMs, shared: lane.shared, collided: lane.collided || [] });
      cache = lanes.map((l) => (l.id === lane.id ? lane : l));
    } else {
      lane = { issueKey, agentId, nodes: nodes.slice(0, MAX_LANE_NODES), shared, via, openedAtMs: t, expiresAtMs: t + ttlMs, releasedAtMs: null, collided: [] };
      lane.id = await store.insert(lane);
      created = true;
      cache = [...lanes, lane];
      await store.event({ kind: 'opened', issueKey, agentId, otherIssue: null, otherAgent: null, shared: null, via, atMs: t });
      // Lanes held by others on the same nodes: their panels show this new overlap.
      await ping([issueKey, ...lanes.filter((l) => l.agentId !== agentId && l.issueKey !== issueKey && isOpen(l, t) && sharedNodes(lane.nodes, l.nodes || []).length).map((l) => l.issueKey)]);
    }
    const { collision } = collisionFor({ nodes: lane.nodes, lanes: cache, nowMs: t, agentIds: [agentId], laneItem: issueKey, issueKey });
    if (collision && !(lane.collided || []).includes(collision.with.itemKey)) {
      lane.collided = [...(lane.collided || []), collision.with.itemKey];
      await store.update(lane.id, { nodes: lane.nodes, expiresAtMs: lane.expiresAtMs, shared: lane.shared, collided: lane.collided });
      await store.event({
        kind: 'collision', issueKey, agentId, otherIssue: collision.with.itemKey, otherAgent: collision.with.agentAccountId,
        shared: collision.shared, via, atMs: t,
      });
      await ping([issueKey, collision.with.itemKey]);
    }
    return { lane, collision, created };
  }

  /** Releases one lane by id (the validator dropping the lane it just opened when it lost a race). */
  async function drop(lane, why = 'collision') {
    const t = now();
    await store.release([lane.id], { atMs: t, why });
    if (cache) cache = cache.map((l) => (l.id === lane.id ? { ...l, releasedAtMs: t } : l));
    await store.event({ kind: 'released', issueKey: lane.issueKey, agentId: lane.agentId, otherIssue: null, otherAgent: null, shared: null, via: why, atMs: t });
    await ping([lane.issueKey]);
  }

  /** Releases duplicate open lanes of one agent on one item (two inserts at once), keeping the earliest. */
  async function dedupe({ issueKey, agentId }) {
    const t = now();
    const mine = (await refresh()).filter((l) => l.issueKey === issueKey && l.agentId === agentId && isOpen(l, t)).sort((a, b) => (earlier(a, b) ? -1 : 1));
    if (mine.length < 2) return mine[0] ?? null;
    const extra = mine.slice(1);
    await store.release(extra.map((l) => l.id), { atMs: t, why: 'duplicate' });
    cache = cache.map((l) => (extra.some((x) => x.id === l.id) ? { ...l, releasedAtMs: t } : l));
    return mine[0];
  }

  /**
   * Releases the open lanes on issueKey (of every agent, or all but keepAgentId). why: 'done' | 'reassigned' (stored
   * as the event's via). Pings the item and every item whose open lane overlapped a released one.
   */
  async function release({ issueKey, keepAgentId = null, why = 'done' }) {
    const t = now();
    const lanes = await open();
    const gone = lanes.filter((l) => l.issueKey === issueKey && isOpen(l, t) && l.agentId !== keepAgentId);
    if (!gone.length) return [];
    await store.release(gone.map((l) => l.id), { atMs: t, why });
    cache = lanes.map((l) => (gone.includes(l) ? { ...l, releasedAtMs: t } : l));
    const touched = [issueKey];
    for (const g of gone) {
      await store.event({ kind: 'released', issueKey, agentId: g.agentId, otherIssue: null, otherAgent: null, shared: null, via: why, atMs: t });
      for (const l of cache) if (isOpen(l, t) && sharedNodes(g.nodes || [], l.nodes || []).length) touched.push(l.issueKey);
    }
    await ping(touched);
    return gone;
  }

  return { open, refresh, start, release, drop, dedupe };
}
