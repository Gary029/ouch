// Ouch's verdict on a work item, mirrored into the issue entity property "ouchVerdict" (PROPERTY_KEY) so Jira can
// search it (JQL: issue.property[ouchVerdict].verdict = stop, or the aliases ouchVerdict = stop, ouchScore > 50;
// indexed by jira:entityProperty) and the issue context badge can show it without running an assessment.
//
// ADVISORY ONLY. The property is a mirror for people (search, the badge): no check reads it. The workflow validator,
// the panel and the Rovo/MCP checks decide from the graph, the approvals table and the assignment snapshot, never
// from this property, so anyone who can edit an item's properties can change what the badge shows but never what
// Ouch allows. (The graph conventions live in the separate "ouch" property: graphSource.js, delegation.js.)
// Fields of other writers in this property are kept as they are.
//
//   verdict       go | check | stop   the item's verdict for a person (pass, warn, stop); an agent's if no person's yet
//   score         0..100              the score behind verdict
//   agentVerdict  go | check | stop | null   the verdict for the AI agent the item is assigned to (null: none)
//   agentScore    number | null
//   breach        boolean             the agent's change is outside its clearance
//   decision      'approved' | 'paused' | null   an approval the validator would honour now (validator.js
//                 approvalInForce: for the agent holding the item, after its last reassignment and assignment
//                 snapshot, not voided by a removed link or label) / the agent is paused
//   updatedAt     ISO date-time of the last change to the fields above
//
// Written only when one of those fields changed, so a walk that finds the same verdict writes nothing.
// Merge on write: the value is read again just before the PUT and this walk's fields are applied to what is there
// then, so a person's walk and an agent's walk on the same item do not overwrite each other's fields (the walker
// also runs the two walks of an item created already assigned to an agent one after the other).
// Never throws: a failed read or write is logged and the walk goes on.

export const PROPERTY_KEY = 'ouchVerdict';
const WORDS = { pass: 'go', warn: 'check', stop: 'stop' };
const OWN = ['verdict', 'score', 'agentVerdict', 'agentScore', 'breach', 'decision'];

/** Engine verdict (pass, warn, stop) to the word people see (go, check, stop); anything else is null. */
export const verdictWord = (v) => WORDS[v] ?? null;
const scoreOf = (s) => (Number.isFinite(Number(s)) && s !== null && s !== '' ? Math.round(Number(s)) : null);

/**
 * The next property value from the previous one and one walk.
 *   actorKind      'human' | 'agent'  whose walk this was
 *   result         { verdict, score, breach, paused }  the walk's result (an agent's after pause and lanes)
 *   approved       true | false | undefined   an approval in force for the item (undefined: could not be read)
 *   agentAssigned  true | false | undefined   the item is assigned to an app account (undefined: not known)
 */
export function nextValue(prev, { actorKind, result = {}, approved, agentAssigned } = {}, now = () => new Date()) {
  const base = prev && typeof prev === 'object' && !Array.isArray(prev) ? prev : {};
  const word = verdictWord(result.verdict);
  const score = scoreOf(result.score);
  const own = {
    verdict: base.verdict ?? null,
    score: base.score ?? null,
    agentVerdict: base.agentVerdict ?? null,
    agentScore: base.agentScore ?? null,
    breach: base.breach === true,
    decision: base.decision ?? null,
  };
  if (actorKind === 'agent') {
    own.agentVerdict = word;
    own.agentScore = score;
    own.breach = !!result.breach;
    if (own.verdict == null) { own.verdict = word; own.score = score; }
    if (own.decision !== 'approved' || approved === false) own.decision = result.paused ? 'paused' : null;
  } else {
    own.verdict = word;
    own.score = score;
    if (agentAssigned === false) { own.agentVerdict = null; own.agentScore = null; own.breach = false; if (own.decision === 'paused') own.decision = null; }
  }
  if (approved === true) own.decision = 'approved';
  else if (approved === false && own.decision === 'approved') own.decision = null;
  const changed = OWN.some((k) => base[k] !== own[k]) || !base.updatedAt;
  return { changed, value: { ...base, ...own, updatedAt: changed ? now().toISOString() : base.updatedAt } };
}

async function call(client, path, opts) {
  const res = await client.requestJira(path, {
    headers: { Accept: 'application/json', ...(opts?.body ? { 'Content-Type': 'application/json' } : {}) },
    ...opts,
  });
  return res;
}

/** The current "ouch" property of an item: its value, {} when it has none. Throws on any other failure. */
export async function readProperty(client, key) {
  const res = await call(client, `/rest/api/3/issue/${encodeURIComponent(key)}/properties/${PROPERTY_KEY}`, { method: 'GET' });
  if (res.status === 404) return {};
  if (!res.ok) throw new Error(`property read failed (${res.status})`);
  const text = await res.text();
  const value = text ? JSON.parse(text)?.value : null;
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/**
 * Mirrors one walk into the item's "ouch" property. client.requestJira(path, init) -> Response-like
 * ({ status, ok, text() }); in Forge, api.asApp() with a trusted route. Returns { written, value?, error? }.
 */
export async function writeVerdictProperty(client, key, walk, { now, log = (...a) => console.warn(...a) } = {}) {
  try {
    if (!verdictWord(walk?.result?.verdict)) return { written: false, error: 'no verdict' };
    const prev = await readProperty(client, key);
    let { changed, value } = nextValue(prev, walk, now);
    if (!changed) return { written: false, value };
    // Merge on write: another walk may have written since the first read. Apply only this walk's fields to the
    // latest value (nextValue changes only the fields of this walk's kind).
    const latest = await readProperty(client, key);
    if (JSON.stringify(latest) !== JSON.stringify(prev)) {
      ({ changed, value } = nextValue(latest, walk, now));
      if (!changed) return { written: false, value };
    }
    const res = await call(client, `/rest/api/3/issue/${encodeURIComponent(key)}/properties/${PROPERTY_KEY}`, { method: 'PUT', body: JSON.stringify(value) });
    if (!res.ok) throw new Error(`property write failed (${res.status})`);
    return { written: true, value };
  } catch (e) {
    log('verdict property not written', key, e?.message ?? String(e));
    return { written: false, error: e?.message ?? String(e) };
  }
}

const LOZENGE = { go: 'success', check: 'moved', stop: 'removed' };
const TITLE = { go: 'Go', check: 'Check', stop: 'Stop' };

/**
 * The badge for an item from its "ouch" property: the worse of the person's and the agent's verdict.
 * { label: 'Stop 55' | 'Check 43' | 'Go', lozenge, verdict, score, agent } or null when Ouch has no verdict yet.
 */
export function badgeOf(value) {
  const v = value && typeof value === 'object' ? value : {};
  const rank = { go: 0, check: 1, stop: 2 };
  const person = rank[v.verdict] != null ? { verdict: v.verdict, score: scoreOf(v.score), agent: false } : null;
  const agent = rank[v.agentVerdict] != null ? { verdict: v.agentVerdict, score: scoreOf(v.agentScore), agent: true } : null;
  const pick = !person ? agent : !agent ? person
    : rank[agent.verdict] > rank[person.verdict] || (rank[agent.verdict] === rank[person.verdict] && (agent.score ?? 0) > (person.score ?? 0)) ? agent : person;
  if (!pick) return null;
  const label = pick.verdict === 'go' || pick.score == null ? TITLE[pick.verdict] : `${TITLE[pick.verdict]} ${pick.score}`;
  return { label: v.decision === 'approved' && pick.verdict !== 'go' ? `${label} · approved` : label, lozenge: LOZENGE[pick.verdict], ...pick };
}
