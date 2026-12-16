// Teamwork Graph enrichment of "who to hand this to" (Preview API). No Forge imports: the caller injects
// twg(query, variables, operationName) -> parsed JSON ({ data, errors }), which in Forge wraps
// api.asUser().requestTeamworkGraph (only offered asUser; there is no asApp variant in @forge/api 8.6.1).
//
// Uses two CURATED queries (fields on the root Query of /graphql/twg), so nothing has to be registered first:
//   atlassianUserWorkItems(userId, roles: [ASSIGNED, UPDATED], since)   Jira work items a person recently worked on
//   atlassianUserInTeams(userId)                                         the teams that person is in
// Scopes: read:graph:user:atlassian, read:graph:issue:jira, read:graph:team:atlassian. A missing scope is not an
// error in Teamwork Graph: rows are left out. So "no rows" never changes the Jira pick; only rows do.
//
// Fallback: any error, a GraphQL `errors` array (Teamwork Graph answers some failures with HTTP 200), a timeout
// (TWG_TIMEOUT_MS for the whole enrichment) or no real Jira users in the graph keep the pick Ouch made from Jira
// (handoff.js reviewerOf) and say so in `source: 'jira'`.

import { reviewerOf } from './handoff.js';

export const TWG_TIMEOUT_MS = 2000;
/** How long an answered pick is reused for the same item and the same reached set (so the reviewer does not flip). */
export const PICK_TTL_MS = 60 * 60 * 1000;
/** Most picks kept in memory per function instance. */
export const PICK_MEMORY_MAX = 500;
/**
 * Forge SQL table for answered picks, keyed by work item and a hash of what the change reaches. index.js appends it
 * to the migrations it runs.
 */
export const REVIEWER_PICKS_MIGRATION = ['v027_reviewer_picks', `CREATE TABLE IF NOT EXISTS reviewer_picks (
       issue_key VARCHAR(32) NOT NULL,
       reach_hash VARCHAR(32) NOT NULL,
       source VARCHAR(16) NOT NULL,
       person TEXT,
       at_ms BIGINT NOT NULL,
       PRIMARY KEY (issue_key, reach_hash)
     )`];
/** Most people asked about per check (each costs one query, in parallel). */
export const TWG_MAX_PEOPLE = 5;
/** How far back "recently worked on" looks (ISO 8601 duration). */
export const TWG_SINCE = 'P30D';

export const RECENT_WORK_QUERY = `query ouch_recentWork($userId: ID!, $since: String!) {
  atlassianUserWorkItems(userId: $userId, roles: [ASSIGNED, UPDATED], since: $since, first: 25) {
    edges { node { __typename ... on JiraWorkItem { id } } }
  }
}`;

export const USER_TEAMS_QUERY = `query ouch_userTeams($userId: ID!) {
  atlassianUserInTeams(userId: $userId, first: 5) {
    edges { node { __typename ... on AtlassianTeam { id displayName } } }
  }
}`;

const ACCOUNT_RE = /^[A-Za-z0-9:_-]{1,128}$/;
export const userAri = (accountId) => `ari:cloud:identity::user/${accountId}`;
/** The Jira issue id at the end of a work item ARI (ari:cloud:jira:<cloudId>:issue/<id>), else null. */
export const issueIdOf = (ari) => /:issue\/(\d+)$/.exec(String(ari ?? ''))?.[1] ?? null;

class TwgError extends Error {}

async function ask(twg, query, variables, op) {
  const json = await twg(query, variables, op);
  if (!json || (Array.isArray(json.errors) && json.errors.length)) {
    throw new TwgError(json?.errors?.[0]?.message ? String(json.errors[0].message).slice(0, 200) : 'no data');
  }
  return json.data || {};
}
const nodesOf = (conn) => (conn?.edges || []).map((e) => e?.node).filter(Boolean);

/** Jira issue ids the person was assigned or updated in the last TWG_SINCE. */
export async function recentIssueIds(twg, accountId) {
  const data = await ask(twg, RECENT_WORK_QUERY, { userId: userAri(accountId), since: TWG_SINCE }, 'ouch_recentWork');
  return new Set(nodesOf(data.atlassianUserWorkItems).filter((n) => n.__typename === 'JiraWorkItem').map((n) => issueIdOf(n.id)).filter(Boolean));
}

/** Names of the person's teams. */
export async function teamNames(twg, accountId) {
  const data = await ask(twg, USER_TEAMS_QUERY, { userId: userAri(accountId) }, 'ouch_userTeams');
  return nodesOf(data.atlassianUserInTeams).filter((n) => n.__typename === 'AtlassianTeam' && n.displayName).map((n) => String(n.displayName).slice(0, 80));
}

/**
 * Real Jira people in the graph ("user:<accountId>", type person), the Jira pick first, then by distance from the
 * change. Demo people and agents are never asked about.
 */
export function candidates(graph, result, jiraPick) {
  const hops = new Map(result.hits.map((h) => [h.id, h.hops]));
  const people = [...graph.nodes.values()]
    .filter((n) => n.type === 'person' && n.id.startsWith('user:') && ACCOUNT_RE.test(n.id.slice(5)))
    .map((n) => ({ id: n.id, accountId: n.id.slice(5), label: n.label, hops: hops.get(n.id) ?? 99 }))
    .sort((a, b) => (b.id === jiraPick?.id) - (a.id === jiraPick?.id) || a.hops - b.hops || a.id.localeCompare(b.id));
  return people.slice(0, TWG_MAX_PEOPLE);
}

const withTimeout = (p, ms) => {
  let timer;
  return Promise.race([p, new Promise((_, reject) => { timer = setTimeout(() => reject(new TwgError(`no answer within ${ms} ms`)), ms); })])
    .finally(() => clearTimeout(timer));
};

/**
 * Who to hand the change to, with Teamwork Graph when it answers:
 *   the person who recently worked on the most items this change reaches (the epicenter and its radius), ties to
 *   the Jira pick, then to the closer person; with no such person, the Jira pick. Their teams are added.
 * Returns { source: 'teamwork-graph' | 'jira', person: { id, label, accountId, recentItems: [keys], teams: [names] }
 * | null, note }. jiraPick is handoff.js reviewerOf (or null).
 */
export async function teamworkPick({ twg, graph, result, issueKey, jiraPick, timeoutMs = TWG_TIMEOUT_MS }) {
  // answered: Teamwork Graph gave a real answer (rows or none), so the result may be cached; a timeout or error may not.
  const fallback = (note, answered = false) => ({ source: 'jira', person: jiraPick ? { ...jiraPick, recentItems: [], teams: [] } : null, note, answered });
  if (typeof twg !== 'function') return fallback('Teamwork Graph is not available here');
  const people = candidates(graph, result, jiraPick);
  if (!people.length) return fallback('no Jira users near this change to ask Teamwork Graph about');
  // Items the change reaches, by Jira issue id
  const reached = new Map();
  for (const id of [issueKey, ...result.hits.map((h) => h.id)]) {
    const iid = graph.node(id)?.attrs?.issueId;
    if (iid) reached.set(String(iid), id);
  }
  try {
    return await withTimeout((async () => {
      const recent = await Promise.all(people.map((p) => recentIssueIds(twg, p.accountId)));
      const scored = people.map((p, i) => ({ ...p, recentItems: [...recent[i]].filter((x) => reached.has(x)).map((x) => reached.get(x)).sort() }));
      const best = scored.filter((p) => p.recentItems.length).sort((a, b) => b.recentItems.length - a.recentItems.length || (b.id === jiraPick?.id) - (a.id === jiraPick?.id) || a.hops - b.hops)[0];
      const chosen = best || (jiraPick?.accountId ? scored.find((p) => p.id === jiraPick.id) : null);
      if (!chosen) return fallback('Teamwork Graph found no recent work on what this change reaches', true);
      const teams = await teamNames(twg, chosen.accountId);
      // No rows at all is what a declined scope looks like: nothing learned, keep the Jira answer as it was.
      if (!best && !teams.length) return fallback('Teamwork Graph returned no rows for these people (check the read:graph scopes); used Jira', true);
      return {
        answered: true,
        source: 'teamwork-graph',
        person: { id: chosen.id, label: chosen.label, accountId: chosen.accountId, recentItems: chosen.recentItems, teams },
        note: best ? `recently worked on ${best.recentItems.length} item(s) this change reaches` : 'Teamwork Graph found no recent work on what this change reaches; kept the Jira pick',
      };
    })(), timeoutMs);
  } catch (e) {
    return fallback(`Teamwork Graph did not answer (${e instanceof TwgError ? e.message : 'request failed'}); used Jira`);
  }
}

// ---------- one reviewer per item: the same person in every view and every run ----------

/**
 * A short, order-independent hash of what the change reaches (the item and every hit), so a cached pick is only
 * reused while the radius is the same. FNV-1a, 2 x 32 bits, as hex.
 */
export function reachHash(issueKey, result) {
  const ids = [String(issueKey), ...result.hits.map((h) => String(h.id))].sort().join('|');
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ ids.length;
  for (let i = 0; i < ids.length; i++) {
    const c = ids.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

const memory = new Map();
/** Clears the per-instance memory (tests). */
export const clearPickMemory = () => memory.clear();

/**
 * Cache of answered picks: memory first (this function instance), then the store (Forge SQL, shared by instances).
 * store: { get(issueKey, hash) -> { source, person, atMs } | null, put(issueKey, hash, { source, person, atMs }) }.
 * Entries older than ttlMs are ignored. A store that fails is skipped (the pick is made again), never fatal.
 */
export function pickCache(store = null, { ttlMs = PICK_TTL_MS, now = Date.now, log = () => {} } = {}) {
  const fresh = (v) => v && Number.isFinite(v.atMs) && now() - v.atMs < ttlMs && (v.source === 'teamwork-graph' || v.source === 'jira');
  return {
    async get(issueKey, hash) {
      const k = `${issueKey}|${hash}`;
      const m = memory.get(k);
      if (fresh(m)) return m;
      if (!store) return null;
      try {
        const v = await store.get(issueKey, hash);
        if (!fresh(v)) return null;
        memory.set(k, v);
        return v;
      } catch (e) {
        log(`reviewer pick not read: ${e.message}`);
        return null;
      }
    },
    async put(issueKey, hash, { source, person }) {
      const v = { source, person: person ? { id: person.id, label: person.label, accountId: person.accountId ?? null, recentItems: person.recentItems || [], teams: person.teams || [] } : null, atMs: now() };
      const k = `${issueKey}|${hash}`;
      memory.delete(k);
      memory.set(k, v);
      while (memory.size > PICK_MEMORY_MAX) memory.delete(memory.keys().next().value);
      if (!store) return;
      try {
        await store.put(issueKey, hash, v);
      } catch (e) {
        log(`reviewer pick not saved: ${e.message}`);
      }
    },
  };
}

/**
 * Who to ask for a review of this item, the same way for the panel's button and for askReview's comment, and the
 * same for the person view and the agent view (it only depends on what the change reaches, never on the actor):
 *   1. an answered pick cached for this item and reached set (less than PICK_TTL_MS old) is reused;
 *   2. else Teamwork Graph (teamworkPick, TWG_TIMEOUT_MS); an answered result is cached;
 *   3. else (timeout, error, no Teamwork Graph) the Jira pick, not cached, so a later answer can still be used.
 * Returns { source, person, note } with person { id, label, accountId, recentItems, teams } or null.
 */
export async function resolveReviewer({ twg, cache = null, graph, result, extras, issueKey, timeoutMs = TWG_TIMEOUT_MS }) {
  const jiraPick = reviewerOf({ graph, result, extras: extras || {} });
  const hash = reachHash(issueKey, result);
  const hit = cache ? await cache.get(issueKey, hash) : null;
  if (hit) {
    // A cached Teamwork Graph pick stays only while that person is still in the graph; a cached "Jira" answer is the
    // Jira rule, which is deterministic for the same reached set.
    if (hit.source === 'teamwork-graph' && hit.person && graph.nodes.has(hit.person.id)) {
      return { source: 'teamwork-graph', person: { ...hit.person }, note: 'reused the Teamwork Graph pick for this item', cached: true };
    }
    if (hit.source === 'jira') return { source: 'jira', person: jiraPick ? { ...jiraPick, recentItems: [], teams: [] } : null, note: 'Teamwork Graph found no better reviewer for this item', cached: true };
  }
  const pick = await teamworkPick({ twg, graph, result, issueKey, jiraPick, timeoutMs });
  if (pick.answered && cache) await cache.put(issueKey, hash, pick);
  const { answered, ...out } = pick;
  return out;
}

/** One clause for "why": "Budi (Payments team) worked on PAY-3, PAY-4 in the last 30 days". */
export function pickText(pick) {
  const p = pick?.person;
  if (!p || pick.source !== 'teamwork-graph') return null;
  const team = p.teams.length ? ` (${p.teams.slice(0, 2).join(', ')})` : '';
  const items = p.recentItems.length ? ` worked on ${p.recentItems.slice(0, 3).join(', ')}${p.recentItems.length > 3 ? ` and ${p.recentItems.length - 3} more` : ''} in the last 30 days` : ' knows what this change reaches best';
  return `${p.label}${team}${items}`;
}

/**
 * The panel output with the Teamwork Graph pick applied: handTo (warn and stop) and handoff.person (stop) become
 * the pick, and `teamwork` says where the pick came from. Nothing changes when the source is 'jira'.
 */
export function applyPick(out, pick) {
  const teamwork = { source: pick.source, note: pick.note, person: pick.person ? { label: pick.person.label, accountId: pick.person.accountId ?? null, recentItems: pick.person.recentItems, teams: pick.person.teams } : null };
  if (pick.source !== 'teamwork-graph' || !pick.person) return { ...out, teamwork };
  const text = pickText(pick);
  const next = { ...out, teamwork };
  if (out.verdict !== 'pass') next.handTo = pick.person.label;
  if (out.handoff) {
    const person = { id: pick.person.id, label: pick.person.label, accountId: pick.person.accountId };
    const agent = out.handoff.agent ? ` The AI agent on ${out.handoff.agent.itemKey} has a clearance that covers this change.` : '';
    next.handoff = { ...out.handoff, person, why: `${text}, according to Teamwork Graph.${agent}` };
  }
  return next;
}
