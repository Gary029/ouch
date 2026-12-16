// The Jira admin page "Ouch: agents": what Ouch decided about AI agents (and the people who checked
// changes through Rovo or MCP), the per-agent kill switch, and the per-project clearance settings.
// No Forge imports: Jira and the Forge SQL tables are injected, so tests run it in memory.
//
// Only Jira admins reach it: the page is a jira:adminPage, its resolver is its own function that refuses any
// other module, and every call also asks Jira whether the signed-in user has the ADMINISTER permission.
// Rows carry only what Ouch already stored; display names are read as the admin, from the work items.
import { validAccountId } from './graphSource.js';
import {
  validateSettings, validScope, DEFAULT_SCOPE, BUILT_IN, PROTECTABLE_TYPES, REACH_RANGE, GUARD_RANGE, SERVICE_BUDGET_RANGE, HIGH_RISK_BUDGET_RANGE, describeSettings,
} from './settings.js';
import { paginate, PAGE_SIZE } from './activityView.js';

export { paginate, csvCell, toCsv, CSV_COLUMNS, PAGE_SIZE } from './activityView.js';

export const ACTIVITY_MODULE = 'ouch-activity';
export const PAUSED_MESSAGE = 'Ouch: this agent is paused by an admin';
/** Periods the page offers, in days. */
export const DAY_OPTIONS = [1, 7, 30, 90];
export const DEFAULT_DAYS = 7;
/** Most rows read per table for one period; the page says when the period holds more. */
export const ROW_CAP = 2000;
/** Most display-name lookups per page load. */
export const NAME_LOOKUPS = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
const NEEDS_AUTH = 'NEEDS_AUTHENTICATION_ERR';
const REASON_MAX = 200;

const cut = (s, n = REASON_MAX) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------- access ----------

class Refused extends Error {}

/** True if the signed-in user (jira runs as them) holds Jira's ADMINISTER permission. Fails closed. */
export async function isJiraAdmin(jira) {
  try {
    const r = await jira('/rest/api/3/mypermissions?permissions=ADMINISTER');
    return r?.permissions?.ADMINISTER?.havePermission === true;
  } catch (e) {
    if (e?.name === NEEDS_AUTH) throw e;
    return false;
  }
}

async function guard(req, jira) {
  if (req?.context?.moduleKey !== ACTIVITY_MODULE) throw new Refused('This can only be used from the Ouch: agents page.');
  if (!req.context.accountId) throw new Refused('Sign in to Jira to use this page.');
  if (!(await isJiraAdmin(jira))) throw new Refused('Only Jira admins can use this page.');
  return req.context.accountId;
}

/** Runs fn, turning refusals and bad input into { ok: false, error } and hiding anything unexpected. */
async function answer(fn, log = console.error) {
  try {
    return await fn();
  } catch (e) {
    if (e?.name === NEEDS_AUTH) throw e;
    if (e instanceof Refused || e?.userFacing) return { ok: false, error: e.message };
    log('activity page failed', e?.message);
    return { ok: false, error: 'Something went wrong. Check the app logs for details.' };
  }
}
const bad = (message) => Object.assign(new Error(message), { userFacing: true });

// ---------- query ----------

/** The filters the page sends, checked. */
export function parseQuery(p = {}) {
  const days = p.days == null || p.days === '' ? DEFAULT_DAYS : Number(p.days);
  if (!DAY_OPTIONS.includes(days)) throw bad(`Choose one of ${DAY_OPTIONS.join(', ')} days`);
  let agent = null;
  if (p.agent != null && p.agent !== '') {
    try { agent = validAccountId(p.agent); } catch { throw bad('Not a valid Atlassian account id'); }
  }
  const page = Math.max(1, Math.trunc(Number(p.page)) || 1);
  return { days, blockedOnly: p.blockedOnly === true, agent, page, all: p.all === true };
}

// ---------- rows ----------

/** The one-line reason of a check: the pause, else the clearance breach, else the first reason. */
export function oneLine(reasons) {
  let list = reasons;
  if (typeof list === 'string') {
    try { list = JSON.parse(list); } catch { list = [list]; }
  }
  if (!Array.isArray(list) || !list.length) return '';
  const pick = list.find((r) => String(r).startsWith(PAUSED_MESSAGE)) ?? list.find((r) => /^Outside clearance/.test(String(r))) ?? list[0];
  return cut(pick);
}

// The approval hint at the end of a refusal (validator.approveHint), in every wording stored so far.
const HINT_RE = /\s*(A person can review and add the label [\w-]+ to let it through|(?:If a person removed it on purpose, )?[Aa] person can approve it in the Ouch panel on (?:this work item|[A-Z][A-Z0-9_]{0,9}-\d{1,9})|(?:If someone removed it on purpose, |Try again in a minute, or |Wait until [A-Z][A-Z0-9_]{0,9}-\d{1,9} is done, or )?[Aa]sk a person to approve it in the Ouch panel on (?:this work item|[A-Z][A-Z0-9_]{0,9}-\d{1,9})(?:, or hand it to the AI agent working on [A-Z][A-Z0-9_]{0,9}-\d{1,9})?|Approve it in the Ouch panel on (?:this work item|[A-Z][A-Z0-9_]{0,9}-\d{1,9}))\.?/;
const decisionReason = (d) => {
  if (d.decision === 'overridden') return 'A person approved it in the Ouch panel';
  if (d.decision === 'blocked' || d.decision === 'would-block') return cut(String(d.message ?? '').replace(HINT_RE, ''));
  return d.verdict ? `Ouch verdict ${d.verdict}` : '';
};
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const tsMs = (v) => (num(v) == null ? null : Math.round(Number(v) * 1000));

/**
 * Rows from the three tables, newest first:
 *   checks     verdicts:            { id, issue_key, actor_kind, actor_id, via, score, verdict, reasons, ts (epoch s) }
 *   decisions  validator_decisions: { id, issue_key, actor_id, decision, verdict, source, message, approved_by, score, simulated_by, ts }
 *              simulated_by: the person who clicked the panel's "try an AI agent move" (source 'simulated')
 *   pauses     agent_pause_events:  { id, account_id, action, by_account, at_ms }
 *   lanes      lane_events:         { id, issue_key, agent_id, kind, other_issue, other_agent, shared, via, at_ms }
 * A check's chain (verdicts.chain, JSON [{ itemKey, accountId }]) is the delegation chain, the delegate first.
 */
export function toRows({ checks = [], decisions = [], pauses = [], lanes = [] } = {}) {
  const rows = [];
  for (const c of checks) {
    rows.push({
      id: `c${c.id}`, kind: 'check', atMs: tsMs(c.ts), issueKey: c.issue_key ?? null,
      actorKind: c.actor_kind === 'agent' ? 'agent' : 'person', actorId: c.actor_id ?? null, via: c.via ?? null,
      outcome: c.verdict, score: num(c.score), reason: oneLine(c.reasons), approvedBy: null, by: null, chain: chainOf(c.chain),
    });
  }
  for (const l of lanes) {
    const kind = LANE_OUTCOME[l.kind];
    if (!kind) continue;
    rows.push({
      id: `l${l.id}`, kind: 'lane', atMs: num(l.at_ms), issueKey: l.issue_key ?? null,
      actorKind: 'agent', actorId: l.agent_id ?? null, via: l.via ?? null,
      outcome: kind, score: null, reason: laneReason(l), approvedBy: null, by: null, otherIssue: l.other_issue ?? null, otherAgent: l.other_agent ?? null,
    });
  }
  for (const d of decisions) {
    // The workflow guard's marker for the panel's simulated move (no actor): the simulated row stands for it.
    if (d.actor_id == null && d.source === 'guard-check') continue;
    rows.push({
      id: `v${d.id}`, kind: 'validator', atMs: tsMs(d.ts), issueKey: d.issue_key ?? null,
      actorKind: 'agent', actorId: d.actor_id ?? null, via: 'validator',
      outcome: d.decision, score: num(d.score), reason: decisionReason(d), approvedBy: d.approved_by ?? null, by: d.simulated_by ?? null,
      ...(d.source === 'simulated' ? { simulated: true } : {}),
      ...(d.mover ? { mover: String(d.mover) } : {}),
    });
  }
  for (const p of pauses) {
    rows.push({
      id: `p${p.id}`, kind: 'pause', atMs: num(p.at_ms), issueKey: null,
      actorKind: 'agent', actorId: p.account_id, via: null,
      outcome: p.action === 'pause' ? 'paused' : 'resumed', score: null, reason: '', approvedBy: null, by: p.by_account ?? null,
    });
  }
  return rows.sort((a, b) => (b.atMs ?? 0) - (a.atMs ?? 0) || b.id.localeCompare(a.id));
}

const LANE_OUTCOME = { opened: 'lane opened', collision: 'collision', released: 'lane released' };
const RELEASE_WHY = { done: 'the work item is done', reassigned: 'the work item was assigned to someone else', expired: 'it expired', deadline: 'the check ran out of time, so the move was held', collision: 'another AI agent’s lane was there first, so the move was refused', duplicate: 'a duplicate of the same agent’s lane' };
function jsonList(v) {
  if (Array.isArray(v)) return v;
  try { const x = JSON.parse(v ?? '[]'); return Array.isArray(x) ? x : []; } catch { return []; }
}
function chainOf(v) {
  const list = jsonList(v).filter((l) => l && typeof l === 'object').map((l) => ({ itemKey: l.itemKey ?? null, accountId: l.accountId ?? null }));
  return list.length > 1 ? list : null;
}
function laneReason(l) {
  if (l.kind === 'collision') {
    const shared = jsonList(l.shared).map(String);
    const list = shared.length > 3 ? `${shared.slice(0, 3).join(', ')} and ${shared.length - 3} more` : shared.join(', ');
    return cut(`Overlaps ${list || 'shared items'} with the lane held on ${l.other_issue ?? 'another work item'}`);
  }
  if (l.kind === 'released') return RELEASE_WHY[l.via] ? `Released: ${RELEASE_WHY[l.via]}` : 'Released';
  return '';
}

export function filterRows(rows, { blockedOnly = false, agent = null } = {}) {
  return rows.filter((r) => (!agent || r.actorId === agent) && (!blockedOnly || (r.kind === 'validator' && (r.outcome === 'blocked' || r.outcome === 'overridden'))));
}

const period = (days) => (days === 1 ? 'Last 24 hours' : `Last ${days} days`);

/**
 * "Last 7 days: 12 agent checks, 3 stopped, 1 approved by a person." The page's words: a blocked validator decision
 * reads "stopped" and an overridden one "approved" (the stored outcomes stay blocked and overridden).
 */
export function summarize(rows, days) {
  const checks = rows.filter((r) => r.kind === 'check' && r.actorKind === 'agent').length;
  const blocked = rows.filter((r) => r.kind === 'validator' && r.outcome === 'blocked').length;
  const overridden = rows.filter((r) => r.kind === 'validator' && r.outcome === 'overridden').length;
  const wouldBlock = rows.filter((r) => r.kind === 'validator' && r.outcome === 'would-block').length;
  const collisions = rows.filter((r) => r.kind === 'lane' && r.outcome === 'collision').length;
  return `${period(days)}: ${plural(checks, 'agent check')}, ${blocked} stopped, ${overridden} approved by a person${wouldBlock ? `, ${wouldBlock} would have been stopped (observe only)` : ''}${collisions ? `, ${plural(collisions, 'lane collision')}` : ''}.`;
}

/** Most work items in the page's "Needs attention" list. */
export const ATTENTION_MAX = 20;

/**
 * "Needs attention": work items whose latest workflow-validator decision in the period is a stop (blocked), newest
 * first, one per work item. A later decision on the same item (it went through, or a person's approval let it
 * through) clears it; so does an approval recorded since (approved: Set of work item keys with a live approval).
 * rows: toRows(...) output, newest first.
 */
export function needsAttention(rows, { approved = new Set(), limit = ATTENTION_MAX } = {}) {
  const latest = new Map();
  for (const r of rows) {
    if (r.kind !== 'validator' || !r.issueKey) continue;
    const cur = latest.get(r.issueKey);
    if (!cur || (r.atMs ?? 0) > (cur.atMs ?? 0)) latest.set(r.issueKey, r);
  }
  return [...latest.values()]
    .filter((r) => r.outcome === 'blocked' && !approved.has(r.issueKey))
    .sort((a, b) => (b.atMs ?? 0) - (a.atMs ?? 0) || b.id.localeCompare(a.id))
    .slice(0, limit);
}

const VIA = { mcp: 'through MCP', rovo: 'through Rovo', trigger: 'on assignment', panel: 'in the panel', validator: 'on a move to In Progress' };
const person = (id, names) => (id ? names.get(id) || 'a person' : 'a person');

// ---------- people acting through Rovo or MCP ----------
//
// Rovo and MCP checks are assessed as an AI agent (the security review: the client may be an AI using a person's
// login), but they run as the signed-in person, so the account Ouch records for them is that person's. The page
// must not present that person as an AI agent: it names them "Dewi (through Rovo)", and pausing them only makes
// Ouch's Rovo/MCP checks for their login answer stop. The validator never blocks a person's own Jira moves.

/** Entry points that run as the signed-in person. */
export const THROUGH = { rovo: 'Rovo', mcp: 'MCP' };
const throughOf = (r) => ((r.kind === 'check' || r.kind === 'lane') && THROUGH[r.via] ? r.via : null);
/** Rows that show an account acts as an AI agent's own app account (not through a person's login). */
const agentEvidence = (r) => r.kind === 'validator' || (r.kind === 'check' && r.via !== 'panel' && !THROUGH[r.via]) || (r.kind === 'lane' && r.outcome !== 'lane released' && !THROUGH[r.via]);

/**
 * Which accounts are people acting through Rovo or MCP: Map accountId -> { through: ['rovo', 'mcp'] }.
 * types: Map accountId -> Jira accountType ('app', 'atlassian', 'customer'), where looked up. An account Jira says
 * is not an app is a person; one Jira says is an app is not. Without a type, an account seen only through Rovo or
 * MCP (no assignment check, validator decision or lane of its own) is a person: those calls run as the person.
 */
export function rovoMcpPeople(rows, types = new Map()) {
  const seen = new Map();
  for (const r of rows) {
    if (!r.actorId) continue;
    const s = seen.get(r.actorId) ?? { through: new Set(), agent: false };
    const t = throughOf(r);
    if (t) s.through.add(t);
    if (agentEvidence(r)) s.agent = true;
    seen.set(r.actorId, s);
  }
  for (const id of types.keys()) if (!seen.has(id)) seen.set(id, { through: new Set(), agent: false });
  const out = new Map();
  for (const [id, s] of seen) {
    const type = types.get(id);
    const isPerson = type ? type !== 'app' : s.through.size > 0 && !s.agent;
    if (isPerson) out.set(id, { through: Object.keys(THROUGH).filter((v) => s.through.has(v)) });
  }
  return out;
}

const throughWords = (through) => (through.length ? through.map((v) => THROUGH[v]).join(' and ') : 'Rovo or MCP');
/** "Dewi (through Rovo)", or "A person through MCP" without a name. */
export function personThroughLabel(name, through) {
  return name ? `${name} (through ${throughWords(through)})` : `A person through ${throughWords(through)}`;
}

/** The page's columns for one row: who, what happened, in words. people: rovoMcpPeople(...). */
export function describeRow(r, names = new Map(), people = new Map()) {
  const caller = r.actorId ? people.get(r.actorId) : null;
  const actor = caller ? personThroughLabel(names.get(r.actorId), throughOf(r) ? [r.via] : caller.through)
    : r.actorKind === 'agent' ? names.get(r.actorId) || 'AI agent' : names.get(r.actorId) || 'Person';
  let what;
  if (r.kind === 'check') {
    what = `Checked ${VIA[r.via] ?? ''}: ${r.outcome}`.replace(' :', ':');
    if (r.chain) what = `${what} (${chainWords(r.chain, names)})`;
  } else if (r.kind === 'lane') {
    what = r.outcome === 'lane opened' ? `Lane opened ${VIA[r.via] ?? ''}`.trim()
      : r.outcome === 'collision' ? `Collision with ${names.get(r.otherAgent) || 'another AI agent'} on ${r.otherIssue ?? 'another work item'}`
        : 'Lane released';
  } else if (r.kind === 'validator') {
    what = r.simulated ? `Validator: ${r.outcome} (simulated AI agent move, tried by ${person(r.by, names)})`
      : r.outcome === 'overridden' ? `Validator: overridden, approved by ${person(r.approvedBy, names)}` : `Validator: ${r.outcome}`;
  }
  else what = r.outcome === 'paused' ? `Paused by ${person(r.by, names)}` : `Resumed by ${person(r.by, names)}`;
  return {
    atMs: r.atMs, issueKey: r.issueKey, actor, actorKind: r.actorKind, actorId: r.actorId, kind: r.kind, outcome: r.outcome,
    what, score: r.score, reason: r.reason, approvedBy: r.approvedBy, by: r.by, ...(r.chain ? { chain: r.chain } : {}),
    ...(caller ? { person: true } : {}), ...(r.simulated ? { simulated: true } : {}),
  };
}

/** "PAY-13 Coding agent acting for PAY-2 Triage agent". */
export function chainWords(chain, names = new Map()) {
  return chain.map((l) => `${l.itemKey ?? 'account'} ${names.get(l.accountId) || 'AI agent'}`).join(' acting for ');
}

// ---------- kill switch ----------

/** The latest pause event per account: Map accountId -> { paused, by, atMs }. Events in any order. */
export function pauseState(events = []) {
  const latest = new Map();
  for (const e of events) {
    const at = num(e.at_ms) ?? 0;
    const cur = latest.get(e.account_id);
    if (!cur || at > cur.atMs || (at === cur.atMs && Number(e.id) > cur.id)) latest.set(e.account_id, { paused: e.action === 'pause', by: e.by_account ?? null, atMs: at, id: Number(e.id) || 0 });
  }
  return latest;
}

/**
 * Whether an account is paused, from its latest event ({ action, by_account, at_ms } or null).
 * Returns { paused: true, by, atMs } or null.
 */
export function pausedFrom(latest) {
  return latest && latest.action === 'pause' ? { paused: true, by: latest.by_account ?? null, atMs: num(latest.at_ms) } : null;
}

// ---------- display names ----------

/**
 * Display names for accounts, read as the admin from data Ouch can already see with read:jira-work: an agent's
 * name from the assignee of a work item it appears on. Anyone not found keeps a plain label ("AI agent",
 * "a person"); the page links their Atlassian profile instead. At most NAME_LOOKUPS reads.
 * types (optional Map) collects the account type of each assignee found.
 */
export async function resolveNames(jira, rows, types = null) {
  const names = new Map();
  const itemOf = new Map();
  for (const r of rows) if (r.actorId && r.issueKey && !itemOf.has(r.actorId)) itemOf.set(r.actorId, r.issueKey);
  const lookups = [...itemOf].slice(0, NAME_LOOKUPS);
  await Promise.all(lookups.map(async ([id, key]) => {
    try {
      const issue = await jira(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=assignee`);
      const a = issue?.fields?.assignee;
      if (a?.accountId === id && a.displayName) names.set(id, String(a.displayName).slice(0, 80));
      if (a?.accountId === id && types && typeof a.accountType === 'string') types.set(id, a.accountType);
    } catch (e) {
      if (e?.name === NEEDS_AUTH) throw e;
    }
  }));
  return names;
}

/**
 * The account type (and display name) of accounts seen through Rovo or MCP whose type is not known yet, asked of
 * Jira as the admin (GET /rest/api/3/user, read:jira-user). At most NAME_LOOKUPS reads; a failed read leaves the
 * account to rovoMcpPeople's fallback.
 */
export async function resolveTypes(jira, ids, types, names) {
  await Promise.all(ids.filter((id) => !types.has(id)).slice(0, NAME_LOOKUPS).map(async (id) => {
    try {
      const u = await jira(`/rest/api/3/user?accountId=${encodeURIComponent(id)}`);
      if (u?.accountId !== id) return;
      if (typeof u.accountType === 'string') types.set(id, u.accountType);
      if (u.displayName && !names.has(id)) names.set(id, String(u.displayName).slice(0, 80));
    } catch (e) {
      if (e?.name === NEEDS_AUTH) throw e;
    }
  }));
}

// ---------- resolver handlers ----------

/**
 * deps:
 *   jira(path, opts)                      Jira as the signed-in admin
 *   readActivity({ sinceMs, limit })  ->  { checks, decisions, pauses, lanes }  (rows since sinceMs, newest first, at most limit each)
 *   readPauseEvents()                 ->  every pause event (for the current state)
 *   approvedKeys(keys)                ->  (optional) the keys among these with a live approval (approvals table)
 *   now() -> ms
 */
export function listActivity(req, deps) {
  return answer(async () => {
    await guard(req, deps.jira);
    const q = parseQuery(req.payload);
    const now = (deps.now ?? Date.now)();
    const sinceMs = now - q.days * DAY_MS;
    const raw = await deps.readActivity({ sinceMs, limit: ROW_CAP });
    const truncated = ['checks', 'decisions', 'pauses', 'lanes'].some((k) => (raw[k]?.length ?? 0) >= ROW_CAP);
    const all = toRows(raw).filter((r) => r.atMs == null || r.atMs >= sinceMs);
    const state = pauseState(await deps.readPauseEvents());
    const paused = [...state].filter(([, s]) => s.paused).map(([accountId, s]) => ({ accountId, by: s.by, atMs: s.atMs }));

    const forAgent = filterRows(all, { agent: q.agent });
    const shown = filterRows(forAgent, { blockedOnly: q.blockedOnly });
    const pageOut = q.all ? { rows: shown.slice(0, ROW_CAP), page: 1, pages: 1, total: shown.length } : paginate(shown, q.page, PAGE_SIZE);
    // Needs attention: stopped agent moves no one has approved yet (the whole period, every agent).
    let attention = needsAttention(all, { limit: ATTENTION_MAX * 2 });
    if (deps.approvedKeys && attention.length) {
      try {
        const approved = new Set(await deps.approvedKeys(attention.map((r) => r.issueKey)));
        attention = attention.filter((r) => !approved.has(r.issueKey));
      } catch (e) {
        if (e?.name === NEEDS_AUTH) throw e;
        (deps.log ?? console.error)('activity page: approvals not read', e?.message);
      }
    }
    attention = attention.slice(0, ATTENTION_MAX);

    // Names for the rows on this page, plus the agents in the filter list.
    const agentIds = [...new Set([...all.filter((r) => r.actorKind === 'agent' && r.actorId).map((r) => r.actorId), ...paused.map((p) => p.accountId)])];
    const types = new Map();
    const names = await resolveNames(deps.jira, [...attention, ...pageOut.rows, ...agentIds.map((id) => all.find((r) => r.actorId === id && r.issueKey)).filter(Boolean)], types);
    // Accounts seen through Rovo or MCP, or with no row of an agent's own (a pause only): ask Jira whether they are people.
    const throughIds = new Set(all.filter((r) => r.actorId && throughOf(r)).map((r) => r.actorId));
    const ownRows = new Set(all.filter((r) => r.actorId && agentEvidence(r)).map((r) => r.actorId));
    const askIds = [...new Set([...pageOut.rows.map((r) => r.actorId), ...agentIds])].filter((id) => id && (throughIds.has(id) || !ownRows.has(id)));
    await resolveTypes(deps.jira, askIds, types, names);
    const people = rovoMcpPeople(all, types);
    const entry = (id) => {
      const p = people.get(id);
      return p ? { name: names.get(id) || null, label: personThroughLabel(names.get(id), p.through), person: true, through: p.through } : { name: names.get(id) || null };
    };
    return {
      ok: true,
      days: q.days, blockedOnly: q.blockedOnly, agent: q.agent,
      summary: summarize(forAgent, q.days),
      rows: pageOut.rows.map((r) => describeRow(r, names, people)),
      attention: attention.map((r) => describeRow(r, names, people)),
      page: pageOut.page, pages: pageOut.pages, total: pageOut.total, pageSize: PAGE_SIZE, truncated,
      agents: agentIds.map((id) => ({ accountId: id, ...entry(id), paused: state.get(id)?.paused === true })),
      paused: paused.map((p) => ({ ...p, ...entry(p.accountId) })),
    };
  }, deps.log);
}

/**
 * Pause or resume an agent. payload { accountId, paused: true | false }. Records who and when, as a new event;
 * a request that changes nothing records nothing.
 * deps: jira, readPauseEvents(accountId?) -> events, recordPause({ accountId, action, by, atMs }), now
 */
export function setPause(req, deps) {
  return answer(async () => {
    const by = await guard(req, deps.jira);
    let accountId;
    try { accountId = validAccountId(String(req.payload?.accountId ?? '').trim()); } catch { throw bad('Not a valid Atlassian account id'); }
    if (typeof req.payload?.paused !== 'boolean') throw bad('Say whether to pause or resume the agent');
    const want = req.payload.paused;
    const cur = pauseState(await deps.readPauseEvents(accountId)).get(accountId);
    if ((cur?.paused === true) === want) return { ok: true, accountId, paused: want, changed: false };
    const atMs = (deps.now ?? Date.now)();
    await deps.recordPause({ accountId, action: want ? 'pause' : 'resume', by, atMs });
    return { ok: true, accountId, paused: want, changed: true, by, atMs };
  }, deps.log);
}

// ---------- clearance settings ----------

const settingsRow = (r) => ({
  scope: r.scope, reach: num(r.reach), guardHops: num(r.guard_hops),
  denyTypes: String(r.deny_types ?? '').split(',').filter(Boolean),
  hubCap: r.hub_cap == null ? BUILT_IN.hubCap : Number(r.hub_cap) === 1 || r.hub_cap === true,
  maxServiceChanges: num(r.max_service_changes) ?? BUILT_IN.maxServiceChanges,
  maxHighRisk: num(r.max_high_risk) ?? BUILT_IN.maxHighRisk,
  enforce: r.enforce == null ? true : Number(r.enforce) !== 0,
  updatedBy: r.updated_by ?? null, updatedAtMs: num(r.updated_at_ms),
});
const LATER_FIELDS = ['hubCap', 'maxServiceChanges', 'maxHighRisk', 'enforce'];

/**
 * The saved settings and what the page needs to edit them.
 * deps: jira, readSettings() -> [{ scope, reach, guard_hops, deny_types, updated_by, updated_at_ms }]
 */
export function getSettings(req, deps) {
  return answer(async () => {
    await guard(req, deps.jira);
    const rows = (await deps.readSettings()).map(settingsRow);
    const def = rows.find((r) => r.scope === DEFAULT_SCOPE) || null;
    return {
      ok: true,
      builtIn: { ...BUILT_IN, denyTypes: [...BUILT_IN.denyTypes], text: describeSettings({ scope: 'built-in', ...BUILT_IN }) },
      default: def,
      projects: rows.filter((r) => r.scope !== DEFAULT_SCOPE).sort((a, b) => a.scope.localeCompare(b.scope)),
      types: PROTECTABLE_TYPES, reachRange: REACH_RANGE, guardRange: GUARD_RANGE,
      serviceBudgetRange: SERVICE_BUDGET_RANGE, highRiskBudgetRange: HIGH_RISK_BUDGET_RANGE,
    };
  }, deps.log);
}

/**
 * Saves settings for one scope. payload { scope: '*' | project key, reach, guardHops, denyTypes, hubCap?,
 * maxServiceChanges?, maxHighRisk?, enforce? }. A field the payload leaves out keeps its saved value for that scope (a page
 * that does not know a field yet never resets it), else its built-in value.
 * deps: jira, saveSettings({ scope, reach, guardHops, denyTypes, hubCap, maxServiceChanges, maxHighRisk, enforce, by, atMs }),
 * readSettings, now
 */
export function saveSettings(req, deps) {
  return answer(async () => {
    const by = await guard(req, deps.jira);
    const p = { ...(req.payload || {}) };
    let scope; let v;
    try { scope = validScope(p.scope); } catch (e) { throw bad(e.message); }
    if (LATER_FIELDS.some((f) => p[f] == null) && deps.readSettings) {
      const saved = (await deps.readSettings()).map(settingsRow).find((r) => r.scope === scope);
      if (saved) for (const f of LATER_FIELDS) if (p[f] == null) p[f] = saved[f];
    }
    try { v = validateSettings(p); } catch (e) { throw bad(e.message); }
    const atMs = (deps.now ?? Date.now)();
    await deps.saveSettings({ scope, ...v, by, atMs });
    return { ok: true, scope, ...v, text: describeSettings({ scope: scope === DEFAULT_SCOPE ? 'default' : 'project', projectKey: scope === DEFAULT_SCOPE ? null : scope, ...v }) };
  }, deps.log);
}

/** Removes the settings of one scope (a project then follows the default again). deps: jira, deleteSettings(scope) */
export function removeSettings(req, deps) {
  return answer(async () => {
    await guard(req, deps.jira);
    let scope;
    try { scope = validScope(req.payload?.scope); } catch (e) { throw bad(e.message); }
    await deps.deleteSettings(scope);
    return { ok: true, scope };
  }, deps.log);
}

// ---------- app accounts: which apps are AI agents ----------

/** Most app accounts per list. */
export const MAX_APP_ACCOUNTS = 50;
export const APP_KINDS = ['agent', 'not-agent'];

/** { agents: [accountId], notAgents: [accountId] } from app_accounts rows ({ account_id, kind }). */
export function appListsFrom(rows = []) {
  const ok = (r) => { try { validAccountId(r.account_id); return true; } catch { return false; } };
  const valid = rows.filter(ok);
  return { agents: valid.filter((r) => r.kind === 'agent').map((r) => r.account_id), notAgents: valid.filter((r) => r.kind === 'not-agent').map((r) => r.account_id) };
}

/**
 * The admin's lists of app accounts: "Apps that are AI agents" and "Apps that are not AI agents".
 * deps: jira, readAppAccounts() -> [{ account_id, kind, updated_by, updated_at_ms }]
 * Returns { ok, agents: [{ accountId, updatedBy, updatedAtMs }], notAgents: [...], max }.
 */
export function getAppAccounts(req, deps) {
  return answer(async () => {
    await guard(req, deps.jira);
    const rows = await deps.readAppAccounts();
    const out = (kind) => rows.filter((r) => r.kind === kind).map((r) => ({ accountId: r.account_id, updatedBy: r.updated_by ?? null, updatedAtMs: num(r.updated_at_ms) }));
    return { ok: true, agents: out('agent'), notAgents: out('not-agent'), max: MAX_APP_ACCOUNTS };
  }, deps.log);
}

/**
 * Puts an app account on a list, or takes it off. payload { accountId, kind: 'agent' | 'not-agent' | null }
 * (null removes it). An account is on at most one list.
 * deps: jira, readAppAccounts, saveAppAccount({ accountId, kind, by, atMs }), deleteAppAccount(accountId), now
 */
export function setAppAccount(req, deps) {
  return answer(async () => {
    const by = await guard(req, deps.jira);
    let accountId;
    try { accountId = validAccountId(String(req.payload?.accountId ?? '').trim()); } catch { throw bad('Not a valid Atlassian account id'); }
    const kind = req.payload?.kind ?? null;
    if (kind !== null && !APP_KINDS.includes(kind)) throw bad('Say whether the app is an AI agent or not');
    if (kind === null) {
      await deps.deleteAppAccount(accountId);
      return { ok: true, accountId, kind: null };
    }
    const full = `At most ${MAX_APP_ACCOUNTS} apps per list`;
    const before = await deps.readAppAccounts();
    const was = before.find((r) => r.account_id === accountId) ?? null;
    if (was?.kind !== kind && before.filter((r) => r.kind === kind && r.account_id !== accountId).length >= MAX_APP_ACCOUNTS) throw bad(full);
    const atMs = (deps.now ?? Date.now)();
    await deps.saveAppAccount({ accountId, kind, by, atMs });
    // Save, re-read, decide (two admins at the last free slot): in (saved time, account id) order the first
    // MAX_APP_ACCOUNTS entries of a list stay; an account this call added beyond them is taken off again.
    if (was?.kind !== kind) {
      const order = (r) => [Number(r.updated_at_ms) || 0, String(r.account_id)];
      const after = [...new Map((await deps.readAppAccounts()).filter((r) => r.kind === kind).map((r) => [r.account_id, r])).values()]
        .sort((x, y) => order(x)[0] - order(y)[0] || order(x)[1].localeCompare(order(y)[1]));
      if (after.findIndex((r) => r.account_id === accountId) >= MAX_APP_ACCOUNTS) {
        await deps.deleteAppAccount(accountId);
        if (was) await deps.saveAppAccount({ accountId, kind: was.kind, by: was.updated_by ?? by, atMs: Number(was.updated_at_ms) || atMs });
        throw bad(full);
      }
    }
    return { ok: true, accountId, kind, by, atMs };
  }, deps.log);
}
