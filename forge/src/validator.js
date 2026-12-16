// Ouch's Jira workflow validator: an AI agent's work item cannot move through a guarded transition while
// Ouch's verdict for it is "stop". No Forge imports: the Jira client and the Forge SQL cache are injected,
// so tests run it on test/fakeJira.js. index.js wires it to the jira:workflowValidator module.
//
// Rules
//   - Kill switch: an agent paused by an admin (Ouch agent activity page) is blocked on every guarded transition,
//     before anything else is looked at, and the ouch-approved label does not let it through.
//   - Only work items assigned to an app account (an AI agent) are checked. Human-assigned items always pass:
//     Ouch never blocks people.
//   - Override: the label ouch-approved lets an agent's item through, but only if the most recent add of that
//     label (issue changelog) was made by a person. An agent adding the label itself does not count.
//   - A fresh verdict already recorded for this item and agent (assignment trigger or an earlier transition)
//     is reused if it is younger than FRESH_MS and the item has not been updated since. Otherwise Ouch walks
//     the graph with tight caps (GRAPH_LIMITS) under a TIMEOUT_MS guard.
//   - If the check fails or times out, the agent's item is blocked (fail closed) and the message says how to
//     get it through.
import { validKey } from './graphSource.js';
import { resolveActor, clearanceFor, runAssessment } from './assessment.js';
import { PAUSED_MESSAGE } from './activity.js';

export const OVERRIDE_LABEL = 'ouch-approved';
/** A recorded verdict younger than this is reused instead of walking the graph again. */
export const FRESH_MS = 10 * 60 * 1000;
/**
 * Most time the graph walk may take before the agent's item is blocked as "could not check". Forge does not
 * document a separate limit for validator functions; the synchronous invocation limit is 25 s, so the walk
 * gets well under half of it and the rest is left for the issue read, the changelog read and the SQL writes.
 */
export const TIMEOUT_MS = 9000;
/** Tighter than the panel's walk (maxDepth 6, maxIssues 80): breadth-first, so the items nearest the change load first. */
export const GRAPH_LIMITS = { maxDepth: 4, maxIssues: 40 };
const MAX_MESSAGE = 400;
const CHANGELOG_PAGE = 100;

const statusOf = (e) => Number(/\((\d{3})\)/.exec(e?.message || '')?.[1]) || null;
const KEY_RE = /^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$/;
const a = (word) => `${/^[aeiou]/i.test(word) ? 'an' : 'a'} ${word}`;
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Jira timestamps look like 2026-12-16T10:00:00.000+0700; Date.parse wants +07:00. */
export function parseJiraTime(s) {
  if (!s) return NaN;
  return Date.parse(String(s).replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
}

const overrideHint = `A person can review and add the label ${OVERRIDE_LABEL} to let it through.`;
export const stopMessage = (why) => cut(`Ouch stopped this: ${why}. ${overrideHint}`, MAX_MESSAGE);
export const pausedMessage = () => `${PAUSED_MESSAGE}. A Jira admin can resume it on the Ouch agent activity page (Apps).`;
export const unsureMessage = (why) => cut(`Ouch couldn't check this change (${why}), so an AI agent's work item is held. ${overrideHint}`, MAX_MESSAGE);

/**
 * Why a "stop" verdict stops, in one line, using only what is on the blocking path: the work item keys along
 * it, and the type and label of the node it ends at. Nothing about other hits, anchors or people.
 */
export function stopReason(graph, result) {
  const name = (id) => (KEY_RE.test(id) ? id : graph.node(id)?.type === 'agent' ? 'an agent' : graph.node(id)?.type === 'team' ? 'a team' : 'a person');
  const pathText = (path) => {
    if (!path?.length) return '';
    const last = path[path.length - 1];
    const end = graph.node(last);
    const endText = KEY_RE.test(last) && end?.label ? end.label : name(last);
    return [...path.slice(0, -1).map(name), endText].join(' → ');
  };
  const b = result.breach;
  if (b) {
    if (b.kind === 'denied-type') return `${pathText(b.path)} (${a(graph.node(b.node)?.type || 'protected item')} outside the agent's clearance)`;
    if (b.kind === 'outside-reach') return `${b.node} is outside the AI agent's assigned work`;
    return 'the AI agent has no open assigned work, so every change is outside its clearance';
  }
  const top = (result.hits || []).filter((h) => ['customer', 'incident', 'decision', 'goal'].includes(h.type)).sort((a, b) => a.hops - b.hops || b.contribution - a.contribution)[0];
  return top ? `risk ${result.score}/100, ${pathText(top.path)} (${a(top.type)})` : `risk ${result.score}/100`;
}

/**
 * Who last added labelName, from the issue changelog (oldest first, paged). Returns the author
 * ({ accountId, accountType }) or null if no add is recorded (for example a label set when the item was created).
 */
export async function lastLabelAdd(jira, key, labelName = OVERRIDE_LABEL) {
  const base = `/rest/api/3/issue/${encodeURIComponent(key)}/changelog`;
  const first = await jira(`${base}?startAt=0&maxResults=${CHANGELOG_PAGE}`);
  const pages = [first];
  const total = Number(first.total) || 0;
  const got = (first.values || []).length;
  if (total > got) pages.push(await jira(`${base}?startAt=${Math.max(0, total - CHANGELOG_PAGE)}&maxResults=${CHANGELOG_PAGE}`));
  const entries = pages.at(-1).values || [];
  for (let i = entries.length - 1; i >= 0; i--) {
    const h = entries[i];
    for (const it of h.items || []) {
      if (it.field !== 'labels') continue;
      const from = String(it.fromString || '').split(/\s+/);
      const to = String(it.toString || '').split(/\s+/);
      if (to.includes(labelName) && !from.includes(labelName)) return h.author ? { accountId: h.author.accountId, accountType: h.author.accountType } : { accountId: null, accountType: null };
    }
  }
  return null;
}

function withTimeout(promise, ms) {
  let timer;
  const guard = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error(`timed out after ${ms} ms`), { timeout: true })), ms); });
  return Promise.race([promise, guard]).finally(() => clearTimeout(timer));
}

/**
 * Decides one transition. Payload from Jira: { issue: { key, id }, transition: { from, to }, user, configuration }.
 * jira(path, opts) reads as the app. deps:
 *   cachedVerdict({ issueKey, accountId }) -> { verdict, score, reason, atMs } | null   (latest recorded agent verdict)
 *   saveVerdict({ issueKey, accountId, verdict, score, reason, atMs })                  (so a retry can reuse it)
 *   recordDecision({ issueKey, transitionTo, accountId, decision, verdict, source, message, score?, approvedBy? })
 *     approvedBy: the account that added ouch-approved (from the changelog), on an override
 *   pausedFor(accountId) -> { paused } | null                                           (the kill switch)
 *   settingsFor(projectKey) -> resolved settings                                        (settings.js settingsReader)
 *   now() -> ms, log(msg), timeoutMs, freshMs, graphLimits
 * Returns { result, errorMessage? } as Jira expects, plus `decision` and `source` for logs and tests
 * (Jira ignores extra fields).
 */
export async function validateTransition(payload = {}, jira, deps = {}) {
  const {
    cachedVerdict = async () => null, saveVerdict = async () => {}, recordDecision = async () => {},
    pausedFor = async () => null, settingsFor,
    now = Date.now, log = () => {}, timeoutMs = TIMEOUT_MS, freshMs = FRESH_MS, graphLimits = GRAPH_LIMITS,
  } = deps;
  const transitionTo = String(payload.transition?.to?.id ?? payload.transition?.to?.name ?? payload.transition?.to ?? '').slice(0, 64) || null;
  const done = async (out, rec) => {
    try { await recordDecision({ transitionTo, ...rec, decision: out.decision, source: out.source, message: out.errorMessage ?? null }); } catch (e) { log(`decision not recorded: ${e.message}`); }
    return out;
  };
  const allow = (source, extra = {}) => ({ result: true, decision: source === 'override' ? 'overridden' : 'allowed', source, ...extra });
  const block = (source, errorMessage) => ({ result: false, errorMessage, decision: 'blocked', source });

  let key;
  try { key = validKey(payload.issue?.key); } catch {
    // The create transition can run before the item has a key. Ouch only guards existing agent work.
    log(`validator: no usable work item key (${String(payload.issue?.key ?? 'none').slice(0, 20)}), allowed`);
    return done(allow('no-key'), { issueKey: null, accountId: null });
  }

  let issue;
  try {
    issue = await jira(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=assignee,labels,updated`);
  } catch (e) {
    // Without the item Ouch cannot tell whether an agent holds it, and it never blocks people, so it lets
    // the transition through and logs why. (Jira itself refuses transitions on items that do not exist.)
    log(`validator: ${key} could not be read (${statusOf(e) === 404 ? 'not found' : e.message}), allowed`);
    return done(allow(statusOf(e) === 404 ? 'not-found' : 'unreadable'), { issueKey: key, accountId: null });
  }
  const assignee = issue.fields?.assignee;
  if (assignee?.accountType !== 'app') return done(allow('human'), { issueKey: key, accountId: null });
  const accountId = assignee.accountId;
  const rec = { issueKey: key, accountId };

  // Kill switch. If the pause cannot be read, the normal check runs (and itself fails closed).
  try {
    if ((await pausedFor(accountId))?.paused) return done(block('paused', pausedMessage()), rec);
  } catch (e) {
    log(`validator: pause state of the agent on ${key} not read (${e.message}); checking as usual`);
  }

  // Override by a person.
  let agentLabelled = false;
  if ((issue.fields.labels || []).includes(OVERRIDE_LABEL)) {
    try {
      const by = await lastLabelAdd(jira, key);
      if (by && by.accountType && by.accountType !== 'app') return done(allow('override'), { ...rec, ...(by.accountId ? { approvedBy: by.accountId } : {}) });
      agentLabelled = true;
      log(`validator: ${key} has ${OVERRIDE_LABEL} but it was ${by ? 'added by an app account' : 'not added through a recorded change'}; not accepted`);
    } catch (e) {
      agentLabelled = true;
      log(`validator: changelog of ${key} could not be read (${e.message}); ${OVERRIDE_LABEL} not accepted`);
    }
  }
  const labelNote = agentLabelled ? ` (the ${OVERRIDE_LABEL} label on it was not added by a person, so it does not count)` : '';
  const decide = (verdict, reason, source) => (verdict === 'stop' ? block(source, stopMessage(`${reason}${labelNote}`)) : allow(source, { verdict }));

  // A fresh recorded verdict for this item and agent, if the item has not changed since.
  try {
    const c = await cachedVerdict({ issueKey: key, accountId });
    const updated = parseJiraTime(issue.fields.updated);
    if (c && now() - c.atMs <= freshMs && Number.isFinite(updated) && updated <= c.atMs && ['pass', 'warn', 'stop'].includes(c.verdict)) {
      const out = decide(c.verdict, c.reason || `risk ${c.score}/100`, 'cache');
      return done(out, { ...rec, verdict: c.verdict, score: c.score });
    }
  } catch (e) {
    log(`validator: cached verdict for ${key} not read (${e.message}); walking the graph`);
  }

  // Walk the graph as the agent, anchored on its own open assignments (this item included), read as the app.
  let out;
  try {
    out = await withTimeout((async () => {
      const actor = resolveActor({ via: 'trigger', actorKind: 'agent' });
      const clearance = await clearanceFor(jira, 'trigger', { issueKey: key, agentAccountId: accountId, settingsFor });
      return runAssessment(jira, key, { actor, clearance, graphLimits });
    })(), timeoutMs);
  } catch (e) {
    log(`validator: assessment of ${key} failed: ${e.message}`);
    const why = e.timeout ? `the check took longer than ${Math.round(timeoutMs / 1000)} s` : 'the check failed';
    return done(block(e.timeout ? 'timeout' : 'error', unsureMessage(why)), rec);
  }
  const { graph, result } = out;
  const reason = result.verdict === 'stop' ? stopReason(graph, result) : null;
  try { await saveVerdict({ ...rec, verdict: result.verdict, score: result.score, reason, atMs: now() }); } catch (e) { log(`verdict not cached: ${e.message}`); }
  return done(decide(result.verdict, reason, 'computed'), { ...rec, verdict: result.verdict, score: result.score });
}

