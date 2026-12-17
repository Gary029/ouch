import api, { assumeTrustedRoute, getAppContext, privacy } from '@forge/api';
import Resolver from '@forge/resolver';
import { Queue } from '@forge/events';
import { publishGlobal } from '@forge/realtime';
import { sql } from '@forge/sql';
import { agentClearance, validKey, validAccountId } from './graphSource.js';
import { resolveActor, clearanceFor, runAssessment, approvalFor, assignedAgents, reachOf, summary, serialiseGraph, sharedNodeIds, checkChangeVia, contextPackVia, explainPathWith, verdictComment, laneMayOpen, agentOutput, packOutput, safely, postOnce, commentKey, walkWorthy, selfEvent } from './assessment.js';
import { loadDemo } from './admin.js';
import { demoKeyReader } from './demoKey.js';
import { withRetry, VALIDATOR_RETRY } from './retry.js';
import { askReview, approval, tryAgentMove, agentPause } from './panelActions.js';
import { validateTransition, stopReason, verdictInputs, knownAgentFrom, GUARD_SEEN } from './validator.js';
import { settingsReader, projectOf } from './settings.js';
import { MIGRATIONS, runMigrations, once } from './migrations.js';
import { laneDesk } from './lanes.js';
import { handoffSentence } from './handoff.js';
import { resolveReviewer, pickCache } from './teamwork.js';
import { listActivity, setPause, getSettings, saveSettings, removeSettings, pausedFrom, PAUSED_MESSAGE, getAppAccounts, setAppAccount, appListsFrom } from './activity.js';
import { writeVerdictProperty } from './verdictProperty.js';
import { runPersonalDataReport } from './privacy.js';

// Re-exported for modules that reuse Ouch's checks (for example a workflow validator).
export { agentClearance, validKey, resolveActor, clearanceFor, runAssessment };

// ---------- platform helpers ----------

// Reads as the signed-in user wherever a person or their agent asked (panel, Rovo, MCP), so Ouch never
// shows a work item the caller cannot open. The app identity is used only for the assignment trigger's walker.
const asUser = (path, opts) => request(api.asUser(), path, opts);
const jira = (path, opts) => request(api.asApp(), path, opts);
// The workflow validator's client: at most one retry, Retry-After capped at 1 s (the person moving the item waits).
const validatorJira = (path, opts) => request(api.asApp(), path, opts, VALIDATOR_RETRY);

/** As the app, without throwing on a Jira refusal: { status, body } (a refused transition is data for tryAgentMove). */
async function rawAsApp(path, { method = 'GET', body } = {}) {
  const res = await withRetry(() => api.asApp().requestJira(assumeTrustedRoute(path), {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), { method, path });
  const text = res.status === 204 ? '' : await res.text();
  let parsed = {};
  try { parsed = text ? JSON.parse(text) : {}; } catch { parsed = {}; }
  return { status: res.status, body: parsed };
}

/** As the signed-in user, without throwing on a Jira refusal: { status, body } (the demo loader's guard install). */
async function rawAsUser(path, { method = 'GET', body } = {}) {
  const res = await withRetry(() => api.asUser().requestJira(assumeTrustedRoute(path), {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), { method, path });
  const text = res.status === 204 ? '' : await res.text();
  let parsed = {};
  try { parsed = text ? JSON.parse(text) : {}; } catch { parsed = {}; }
  return { status: res.status, body: parsed };
}

/** The endpoint of a Jira path for a log line: no query string. */
export const jiraEndpoint = (path) => String(path).split('?')[0];

// Ouch's own app account (GET /rest/api/3/myself as the app returns the app user), once per function instance.
let selfPromise = null;
const selfAccountId = () => {
  selfPromise ??= jira('/rest/api/3/myself').then((me) => validAccountId(me?.accountId)).catch((e) => { selfPromise = null; throw e; });
  return selfPromise;
};

// Teamwork Graph (Preview), as the signed-in user only: @forge/api offers requestTeamworkGraph on asUser() and not
// on asApp(). Returns the parsed JSON; teamwork.js treats a GraphQL `errors` array as a failure.
async function twgAsUser(query, variables, operationName) {
  const res = await api.asUser().requestTeamworkGraph(query, variables, operationName);
  const text = await res.text();
  if (!res.ok) throw new Error(`Teamwork Graph request failed (${res.status})`);
  return text ? JSON.parse(text) : {};
}

// Only idempotent requests are retried (retry.js): a comment POST is sent once.
async function request(client, path, { method = 'GET', body } = {}, retry = {}) {
  const res = await withRetry(() => client.requestJira(assumeTrustedRoute(path), {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), { ...retry, method, path });
  if (res.status === 204) return {};
  if (!res.ok) {
    // Status and endpoint only: a Jira error body can echo field values (user content), which must not be logged.
    console.error(`Jira ${method} ${jiraEndpoint(path)} -> ${res.status}`);
    throw new Error(`Jira request failed (${res.status})`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : {};
}

// Migrations run lazily, once per function instance, before the first write or read: concurrent callers share one
// in-flight run, and a failed run is retried by the next call. runMigrations records which named migrations have
// run (in @forge/sql's __migrations table) and treats "already exists" DDL errors as applied (migrations.js).
// (teamwork.js REVIEWER_PICKS_MIGRATION is no longer run: its table stored names; MIGRATIONS v027/v028 replace it.)
const migrate = once(() => runMigrations(sql, MIGRATIONS, { log: (m) => console.warn(m) }));
// actorId: the account the check was for (the MCP/Rovo caller, the assigned agent on the trigger); via: the entry point.
// clearance: the agent's clearance; its delegation chain (if any) is recorded with the check.
const chainOf = (clearance) => {
  const links = clearance?.delegation?.links;
  return links && links.length > 1 ? JSON.stringify(links.map((l) => ({ itemKey: l.itemKey, accountId: l.accountId }))) : null;
};
async function recordVerdict(issueKey, actorKind, r, { actorId = null, via = null, clearance = null } = {}) {
  try {
    await migrate();
    await sql
      .prepare('INSERT INTO verdicts (issue_key, actor_kind, score, verdict, reasons, actor_id, via, chain) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bindParams(issueKey, actorKind, r.score, r.verdict, JSON.stringify(r.reasons), actorId, via, chainOf(clearance))
      .execute();
  } catch (e) {
    console.warn('verdict not recorded', e.message);
  }
}

// reach: the protected items in reach (assessment.protectedReach); via: 'assign' (the assignment walk: the agent's
// snapshot for the validator's tamper rule) or 'validator'.
async function saveAgentVerdict({ issueKey, accountId, verdict, score, reason, atMs, nodes = null, handoff = null, inputsHash = null, breach = null, reach = null, via = null }) {
  await migrate();
  await sql
    .prepare('INSERT INTO agent_verdicts (issue_key, actor_id, verdict, score, reason, at_ms, lane_nodes, handoff, inputs_hash, breach, reach, via) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bindParams(issueKey, accountId, verdict, score, reason, atMs, nodes ? JSON.stringify(nodes) : null, handoff || null, inputsHash, breach == null ? null : (breach ? 1 : 0), Array.isArray(reach) ? JSON.stringify(reach) : null, via)
    .execute();
}
const parseJson = (v, fallback) => { try { return v == null ? fallback : JSON.parse(v); } catch { return fallback; } };

async function cachedAgentVerdict({ issueKey, accountId }) {
  await migrate();
  const { rows } = await sql
    .prepare('SELECT verdict, score, reason, at_ms, lane_nodes, handoff, inputs_hash, breach, reach FROM agent_verdicts WHERE issue_key = ? AND actor_id = ? ORDER BY at_ms DESC, id DESC LIMIT 1')
    .bindParams(issueKey, accountId)
    .execute();
  const r = rows?.[0];
  if (!r) return null;
  const nodes = parseJson(r.lane_nodes, null);
  const reach = parseJson(r.reach, null);
  return { verdict: r.verdict, score: Number(r.score), reason: r.reason, atMs: Number(r.at_ms), nodes: Array.isArray(nodes) ? nodes : null, handoff: r.handoff || '', inputsHash: r.inputs_hash ?? null, breach: r.breach == null ? null : Number(r.breach) === 1, reach: Array.isArray(reach) ? reach : null };
}

/** The agent's assignment snapshot: the newest assignment walk's reach for it on the item, or null (validator.js). */
async function assignmentSnapshot({ issueKey, accountId }) {
  await migrate();
  const { rows } = await sql
    .prepare("SELECT at_ms, reach FROM agent_verdicts WHERE issue_key = ? AND actor_id = ? AND via = 'assign' ORDER BY at_ms DESC, id DESC LIMIT 1")
    .bindParams(issueKey, accountId)
    .execute();
  const r = rows?.[0];
  if (!r) return null;
  const reach = parseJson(r.reach, null);
  return Array.isArray(reach) ? { atMs: Number(r.at_ms), reach } : null;
}

// ---------- approvals (Forge SQL): written only by the panel's approval resolver ----------

const approvalStore = {
  async list(issueKey) {
    await migrate();
    const { rows } = await sql.prepare('SELECT agent_id, approved_by, at_ms, revoked_at_ms FROM approvals WHERE issue_key = ? ORDER BY at_ms DESC, id DESC LIMIT 50').bindParams(issueKey).execute();
    return (rows || []).map((r) => ({ agentId: r.agent_id, approvedBy: r.approved_by, atMs: Number(r.at_ms), revokedAtMs: r.revoked_at_ms == null ? null : Number(r.revoked_at_ms) }));
  },
  async add({ issueKey, agentId, approvedBy, atMs }) {
    await migrate();
    await sql.prepare('INSERT INTO approvals (issue_key, agent_id, approved_by, at_ms) VALUES (?, ?, ?, ?)').bindParams(issueKey, agentId, approvedBy, atMs).execute();
  },
  async liveKeys(keys) {
    const list = [...new Set(keys)].slice(0, 50);
    if (!list.length) return [];
    await migrate();
    const { rows } = await sql.prepare(`SELECT DISTINCT issue_key FROM approvals WHERE revoked_at_ms IS NULL AND issue_key IN (${list.map(() => '?').join(', ')})`).bindParams(...list).execute();
    return (rows || []).map((r) => r.issue_key);
  },
  async revoke({ issueKey, by, atMs }) {
    await migrate();
    await sql.prepare('UPDATE approvals SET revoked_at_ms = ?, revoked_by = ? WHERE issue_key = ? AND revoked_at_ms IS NULL').bindParams(atMs, by, issueKey).execute();
  },
};

/**
 * An account Ouch has already seen as an AI agent: a lane holder (not on a person's token), an agent verdict or a
 * pause event, except that a pause of an account seen through Rovo or MCP (a person's login) is not (knownAgentFrom).
 */
async function knownAgent(accountId) {
  await migrate();
  const { rows } = await sql.prepare(`SELECT
      EXISTS(SELECT 1 FROM lanes WHERE agent_id = ? AND (via IS NULL OR via NOT IN ('mcp', 'rovo'))) AS agent_lane,
      EXISTS(SELECT 1 FROM agent_verdicts WHERE actor_id = ?) AS agent_verdict,
      EXISTS(SELECT 1 FROM agent_pause_events WHERE account_id = ?) AS pause_event,
      (EXISTS(SELECT 1 FROM verdicts WHERE actor_id = ? AND via IN ('mcp', 'rovo'))
        OR EXISTS(SELECT 1 FROM lanes WHERE agent_id = ? AND via IN ('mcp', 'rovo'))) AS rovo_mcp_caller`)
    .bindParams(accountId, accountId, accountId, accountId, accountId).execute();
  const r = rows?.[0] || {};
  return knownAgentFrom({ agentLane: r.agent_lane, agentVerdict: r.agent_verdict, pauseEvent: r.pause_event, rovoMcpCaller: r.rovo_mcp_caller });
}

/** The panel's simulated agent move, on the activity page with the person who clicked. */
async function recordSimulated({ issueKey, transitionTo, actorId, decision, message, simulatedBy }) {
  await migrate();
  await sql.prepare('INSERT INTO validator_decisions (issue_key, transition_to, actor_id, decision, verdict, source, message, simulated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bindParams(issueKey, transitionTo || null, actorId ?? null, decision, null, 'simulated', message ?? null, simulatedBy ?? null).execute();
}

/**
 * The workflow guard's marker for the panel's simulated move (validator GUARD_SEEN, no actor), newest since sinceMs,
 * on the transition into transitionTo (the target status id) when it is given.
 */
async function guardSeen({ issueKey, transitionTo = null, sinceMs }) {
  await migrate();
  const to = transitionTo == null || transitionTo === '' ? null : String(transitionTo).slice(0, 64);
  const { rows } = await sql.prepare(`SELECT decision, message FROM validator_decisions
      WHERE issue_key = ? AND source = ? AND actor_id IS NULL AND created_at >= FROM_UNIXTIME(?) AND (? IS NULL OR transition_to = ?)
      ORDER BY created_at DESC, id DESC LIMIT 1`).bindParams(issueKey, GUARD_SEEN, Math.floor(sinceMs / 1000), to, to).execute();
  return rows?.[0] ? { decision: rows[0].decision, message: rows[0].message ?? null } : null;
}

// approvedBy: on an override, the account that added ouch-approved (the changelog author at decision time).
// mover: how the validator judged the account moving the item ('mover:assignee', 'mover:automation-fallback', ...).
async function recordDecision({ issueKey, transitionTo, accountId, decision, verdict, source, message, score, approvedBy, mover }) {
  await migrate();
  await sql
    .prepare('INSERT INTO validator_decisions (issue_key, transition_to, actor_id, decision, verdict, source, message, score, approved_by, mover) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bindParams(issueKey ?? null, transitionTo ?? null, accountId ?? null, decision, verdict ?? null, source, message ?? null, Number.isFinite(score) ? score : null, approvedBy ?? null, mover ? String(mover).slice(0, 32) : null)
    .execute();
}

// ---------- clearance settings and the kill switch (Forge SQL) ----------

const settingsStore = {
  async get(scope) {
    await migrate();
    const { rows } = await sql.prepare('SELECT reach, guard_hops, deny_types, hub_cap, max_service_changes, max_high_risk, enforce FROM clearance_settings WHERE scope = ?').bindParams(scope).execute();
    const r = rows?.[0];
    if (!r) return null;
    // NULL in a column added later: left out, so validateSettings applies the built-in value.
    const later = {
      ...(r.hub_cap == null ? {} : { hubCap: Number(r.hub_cap) === 1 }),
      ...(r.max_service_changes == null ? {} : { maxServiceChanges: Number(r.max_service_changes) }),
      ...(r.max_high_risk == null ? {} : { maxHighRisk: Number(r.max_high_risk) }),
      ...(r.enforce == null ? {} : { enforce: Number(r.enforce) !== 0 }),
    };
    return { reach: Number(r.reach), guardHops: Number(r.guard_hops), denyTypes: String(r.deny_types).split(',').filter(Boolean), ...later };
  },
};
/** A settings reader per invocation: each scope is read at most once per call. */
const newSettingsFor = () => settingsReader(settingsStore, { log: (m) => console.warn(m) });

// ---------- lane registry and daily budget (Forge SQL) ----------

const LANE_COLUMNS = 'id, issue_key, agent_id, nodes, shared, via, collided, opened_at_ms, expires_at_ms, released_at_ms';
const laneFrom = (r) => ({
  id: Number(r.id), issueKey: r.issue_key, agentId: r.agent_id, nodes: parseJson(r.nodes, []), shared: Number(r.shared) === 1,
  via: r.via ?? null, collided: parseJson(r.collided, []), openedAtMs: Number(r.opened_at_ms), expiresAtMs: Number(r.expires_at_ms),
  releasedAtMs: r.released_at_ms == null ? null : Number(r.released_at_ms),
});
const laneStore = {
  async listOpen(nowMs) {
    await migrate();
    const { rows } = await sql.prepare(`SELECT ${LANE_COLUMNS} FROM lanes WHERE released_at_ms IS NULL AND expires_at_ms > ? ORDER BY opened_at_ms, id LIMIT 500`).bindParams(nowMs).execute();
    return (rows || []).map(laneFrom);
  },
  async insert(l) {
    await migrate();
    const res = await sql
      .prepare('INSERT INTO lanes (issue_key, agent_id, nodes, shared, via, collided, opened_at_ms, expires_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bindParams(l.issueKey, l.agentId, JSON.stringify(l.nodes), l.shared ? 1 : 0, l.via ?? null, JSON.stringify(l.collided || []), l.openedAtMs, l.expiresAtMs)
      .execute();
    return Number(res.rows?.insertId);
  },
  async update(id, { nodes, expiresAtMs, shared, collided }) {
    await migrate();
    await sql.prepare('UPDATE lanes SET nodes = ?, expires_at_ms = ?, shared = ?, collided = ? WHERE id = ?')
      .bindParams(JSON.stringify(nodes), expiresAtMs, shared ? 1 : 0, JSON.stringify(collided || []), id).execute();
  },
  async release(ids, { atMs, why }) {
    await migrate();
    for (const id of ids) {
      await sql.prepare('UPDATE lanes SET released_at_ms = ?, released_why = ? WHERE id = ? AND released_at_ms IS NULL').bindParams(atMs, why, id).execute();
    }
  },
  async event({ kind, issueKey, agentId, otherIssue, otherAgent, shared, via, atMs }) {
    await migrate();
    await sql.prepare('INSERT INTO lane_events (issue_key, agent_id, kind, other_issue, other_agent, shared, via, at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bindParams(issueKey, agentId, kind, otherIssue ?? null, otherAgent ?? null, shared ? JSON.stringify(shared) : null, via ?? null, atMs).execute();
  },
};
/** The lane registry for one invocation. Pings are data-free ({ phase: 'lanes' }) on ouch-issue-<key>. */
const newLanes = () => laneDesk(laneStore, { publish: (channel, payload) => publishGlobal(channel, payload), log: (m) => console.warn(m) });
/** Open lanes, or null if they cannot be read (an agent's check then fails closed to at least warn). */
const openLanesOrNull = (desk) => desk.open().catch((e) => { console.warn('lanes not read', e.message); return null; });

const budgetStore = {
  async usage(day) {
    await migrate();
    const { rows } = await sql.prepare('SELECT id, issue_key, agent_id, services, high_risk, at_ms FROM agent_changes WHERE day = ? ORDER BY id LIMIT 5000').bindParams(day).execute();
    return (rows || []).map((r) => ({ id: Number(r.id), issueKey: r.issue_key, agentId: r.agent_id, services: parseJson(r.services, []), highRisk: Number(r.high_risk) || 0, atMs: Number(r.at_ms) }));
  },
  async record(r) {
    await migrate();
    const res = await sql.prepare('INSERT INTO agent_changes (issue_key, agent_id, day, services, high_risk, at_ms) VALUES (?, ?, ?, ?, ?, ?)')
      .bindParams(r.issueKey, r.agentId, r.day, JSON.stringify(r.services), r.highRisk, r.atMs).execute();
    const id = Number(res.rows?.insertId);
    return Number.isFinite(id) && id > 0 ? id : null;
  },
  async remove(id) {
    await migrate();
    await sql.prepare('DELETE FROM agent_changes WHERE id = ?').bindParams(id).execute();
  },
};

async function pausedFor(accountId) {
  if (!accountId) return null;
  await migrate();
  const { rows } = await sql
    .prepare('SELECT action, by_account, at_ms FROM agent_pause_events WHERE account_id = ? ORDER BY at_ms DESC, id DESC LIMIT 1')
    .bindParams(accountId)
    .execute();
  return pausedFrom(rows?.[0] ?? null);
}
/** For the panel's what-if and the assignment walk, where a failed read must not break the check: logged, treated as not paused. */
const pausedOrNot = (accountId) => pausedFor(accountId).catch((e) => { console.warn('pause state not read', e.message); return null; });
/** For an AI agent's MCP/Rovo check: an unreadable kill switch counts as paused (fail closed), with its own reason. */
const pausedOrStop = (accountId) => pausedFor(accountId).catch((e) => { console.warn('pause state not read; treated as paused', e.message); return { paused: true, unreadable: true }; });

/** The account a Forge function runs as (the Rovo or MCP caller), from the platform context, never the payload. */
function callerOf(context) {
  const id = context?.principal?.accountId ?? context?.accountId;
  try { return id ? validAccountId(id) : null; } catch { return null; }
}

// ---------- reviewer picks (teamwork.js resolveReviewer) ----------

// Answered Teamwork Graph picks per work item and reached set, so the panel's reviewer does not flip between runs
// and askReview mentions the same person the button names. Rows older than PICK_TTL_MS are ignored on read.
// Account ids only (migrations.js v027): names are read from the graph when the pick is used.
const reviewerPickStore = {
  async get(issueKey, hash) {
    await migrate();
    const { rows } = await sql.prepare('SELECT source, account_id, at_ms FROM reviewer_accounts WHERE issue_key = ? AND reach_hash = ?').bindParams(issueKey, hash).execute();
    const r = rows?.[0];
    return r ? { source: r.source, accountId: r.account_id ?? null, atMs: Number(r.at_ms) } : null;
  },
  async put(issueKey, hash, { source, accountId, atMs }) {
    await migrate();
    await sql.prepare('INSERT INTO reviewer_accounts (issue_key, reach_hash, source, account_id, at_ms) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE source = VALUES(source), account_id = VALUES(account_id), at_ms = VALUES(at_ms)')
      .bindParams(issueKey, hash, source, accountId ?? null, atMs).execute();
  },
};
const reviewerFor = (args) => resolveReviewer({ twg: twgAsUser, cache: pickCache(reviewerPickStore, { log: (m) => console.warn(m) }), ...args });

// ---------- Jira panel ----------

const resolver = new Resolver();

// The demo epicentre's key for the panel's empty state ("See Ouch on the demo item"), read as the user, cached per
// account. Never fails or holds up assess: null on any error or after DEMO_KEY_WAIT_MS.
const demoKeyFor = demoKeyReader(asUser, { log: (m) => console.warn(m) });
const DEMO_KEY_WAIT_MS = 2000;
const demoKeyOrNull = (accountId) => Promise.race([
  demoKeyFor(accountId).catch(() => null),
  new Promise((resolve) => { setTimeout(() => resolve(null), DEMO_KEY_WAIT_MS).unref?.(); }),
]);

resolver.define('assess', async ({ payload, context }) => {
  // Only the work item the panel is open on: never a key sent from the browser.
  const key = validKey(context.extension?.issue?.key);
  const demoKeyP = demoKeyOrNull(context.accountId);
  const actor = resolveActor({ via: 'panel', actorKind: payload?.actorKind });
  const settingsFor = newSettingsFor();
  const clearance = actor.kind === 'agent' ? await clearanceFor(asUser, 'panel', { issueKey: key, settingsFor }) : null;
  const settings = actor.kind === 'human' ? await settingsFor(projectOf(key)) : null;
  // The panel only reads lanes: it never opens one and never publishes (a ping would make every panel re-run).
  const lanes = { open: await openLanesOrNull(newLanes()) };
  // The agent view is a what-if for the agent assigned the item: paused if that agent is paused.
  const out = await runAssessment(asUser, key, { actor, clearance, settings, lanes, pausedFor: pausedOrNot });
  await recordVerdict(key, actor.kind, out.result, { via: 'panel', clearance });
  // Who to hand it to: one resolution for every view, for askReview and for Rovo/MCP (teamwork.js resolveReviewer):
  // a cached answered pick, else Teamwork Graph within 2 s, else the pick Ouch made from Jira. summary applies it.
  if (out.result.verdict !== 'pass') out.pick = await reviewerFor({ graph: out.graph, result: out.result, extras: out.extras, issueKey: key });
  return {
    issueKey: key, graph: serialiseGraph(out.graph, out.result, sharedNodeIds(out)), ...summary(out),
    singlePoints: out.extras.singlePoints, breakdown: out.result.breakdown,
    demoKey: await demoKeyP,
  };
});

// Panel actions: ask the next expert to review, and a person's ouch-approved for an agent's item. Run as the user.
resolver.define('askReview', (req) => askReview(req, asUser, { settingsFor: newSettingsFor(), pausedFor: pausedOrNot, reviewerFor }));
resolver.define('approval', (req) => approval(req, asUser, { approvals: approvalStore, snapshotFor: assignmentSnapshot }));
// "Try an AI agent move": moves the item as Ouch's own app account so the workflow guard checks it as an agent's.
resolver.define('tryAgentMove', (req) => tryAgentMove(req, asUser, { asApp: rawAsApp, selfAccountId, recordSimulated, guardSeen }));
// The kill switch for the item's assigned AI agent, for Jira admins: the same pause events as the activity page.
resolver.define('agentPause', (req) => agentPause(req, asUser, { readPauseEvents, recordPause }));

export const resolverHandler = resolver.getDefinitions();

// ---------- Jira admin page: load the demo project ----------

// A separate resolver function, so the panel cannot reach loadDemo. loadDemo also checks the module key.
// Runs as the signed-in admin: Jira decides whether they may create the project.
const adminResolver = new Resolver();
adminResolver.define('loadDemo', (req) => loadDemo(req, asUser, { appContext: getAppContext, rawJira: rawAsUser }));
export const adminResolverHandler = adminResolver.getDefinitions();

// ---------- Jira admin page: agent activity, kill switch and clearance settings ----------

// Its own resolver function too. activity.js checks the module key and asks Jira whether the signed-in user is a
// Jira admin on every call. SQL rows are app data, shown only here; Jira reads (display names) run as the admin.
const sinceParam = (ms) => Math.floor(ms / 1000);
async function readActivity({ sinceMs, limit }) {
  await migrate();
  const cap = Math.min(Math.max(1, Math.trunc(Number(limit)) || 1), 5000); // a number from our own code, inlined
  const [checks, decisions, pauses, lanes] = await Promise.all([
    sql.prepare(`SELECT id, issue_key, actor_kind, actor_id, via, score, verdict, reasons, chain, UNIX_TIMESTAMP(created_at) AS ts
                 FROM verdicts WHERE created_at >= FROM_UNIXTIME(?) AND (via IS NULL OR via <> 'panel')
                 ORDER BY created_at DESC, id DESC LIMIT ${cap}`).bindParams(sinceParam(sinceMs)).execute(),
    sql.prepare(`SELECT id, issue_key, actor_id, decision, verdict, source, message, approved_by, score, simulated_by, mover, UNIX_TIMESTAMP(created_at) AS ts
                 FROM validator_decisions WHERE created_at >= FROM_UNIXTIME(?) AND actor_id IS NOT NULL
                 ORDER BY created_at DESC, id DESC LIMIT ${cap}`).bindParams(sinceParam(sinceMs)).execute(),
    sql.prepare(`SELECT id, account_id, action, by_account, at_ms FROM agent_pause_events WHERE at_ms >= ? ORDER BY at_ms DESC, id DESC LIMIT ${cap}`)
      .bindParams(sinceMs).execute(),
    sql.prepare(`SELECT id, issue_key, agent_id, kind, other_issue, other_agent, shared, via, at_ms FROM lane_events WHERE at_ms >= ? ORDER BY at_ms DESC, id DESC LIMIT ${cap}`)
      .bindParams(sinceMs).execute(),
  ]);
  return { checks: checks.rows || [], decisions: decisions.rows || [], pauses: pauses.rows || [], lanes: lanes.rows || [] };
}
async function readPauseEvents(accountId) {
  await migrate();
  const q = accountId
    ? sql.prepare('SELECT id, account_id, action, by_account, at_ms FROM agent_pause_events WHERE account_id = ? ORDER BY at_ms DESC, id DESC LIMIT 1').bindParams(accountId)
    : sql.prepare('SELECT id, account_id, action, by_account, at_ms FROM agent_pause_events ORDER BY at_ms DESC, id DESC LIMIT 5000');
  return (await q.execute()).rows || [];
}
async function recordPause({ accountId, action, by, atMs }) {
  await migrate();
  await sql.prepare('INSERT INTO agent_pause_events (account_id, action, by_account, at_ms) VALUES (?, ?, ?, ?)').bindParams(accountId, action, by, atMs).execute();
}
async function readSettings() {
  await migrate();
  return (await sql.prepare('SELECT scope, reach, guard_hops, deny_types, hub_cap, max_service_changes, max_high_risk, enforce, updated_by, updated_at_ms FROM clearance_settings').execute()).rows || [];
}
async function writeSettings({ scope, reach, guardHops, denyTypes, hubCap, maxServiceChanges, maxHighRisk, enforce, by, atMs }) {
  await migrate();
  await sql
    .prepare(`INSERT INTO clearance_settings (scope, reach, guard_hops, deny_types, hub_cap, max_service_changes, max_high_risk, enforce, updated_by, updated_at_ms)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON DUPLICATE KEY UPDATE reach = VALUES(reach), guard_hops = VALUES(guard_hops), deny_types = VALUES(deny_types),
              hub_cap = VALUES(hub_cap), max_service_changes = VALUES(max_service_changes), max_high_risk = VALUES(max_high_risk), enforce = VALUES(enforce),
              updated_by = VALUES(updated_by), updated_at_ms = VALUES(updated_at_ms)`)
    .bindParams(scope, reach, guardHops, denyTypes.join(','), hubCap ? 1 : 0, maxServiceChanges, maxHighRisk, enforce ? 1 : 0, by, atMs)
    .execute();
}
async function deleteSettings(scope) {
  await migrate();
  await sql.prepare('DELETE FROM clearance_settings WHERE scope = ?').bindParams(scope).execute();
}
// The admin's lists of app accounts that are (or are not) AI agents. Site-wide, read by the validator.
async function readAppAccounts() {
  await migrate();
  return (await sql.prepare('SELECT account_id, kind, updated_by, updated_at_ms FROM app_accounts ORDER BY account_id LIMIT 500').execute()).rows || [];
}
async function saveAppAccount({ accountId, kind, by, atMs }) {
  await migrate();
  await sql.prepare(`INSERT INTO app_accounts (account_id, kind, updated_by, updated_at_ms) VALUES (?, ?, ?, ?)
                     ON DUPLICATE KEY UPDATE kind = VALUES(kind), updated_by = VALUES(updated_by), updated_at_ms = VALUES(updated_at_ms)`)
    .bindParams(accountId, kind, by, atMs).execute();
}
async function deleteAppAccount(accountId) {
  await migrate();
  await sql.prepare('DELETE FROM app_accounts WHERE account_id = ?').bindParams(accountId).execute();
}
const activityDeps = {
  jira: asUser, readActivity, readPauseEvents, recordPause, readSettings, saveSettings: writeSettings, deleteSettings,
  readAppAccounts, saveAppAccount, deleteAppAccount,
  approvedKeys: (keys) => approvalStore.liveKeys(keys),
  log: (...a) => console.error(...a),
};
const activityResolver = new Resolver();
activityResolver.define('activity', (req) => listActivity(req, activityDeps));
activityResolver.define('setPause', (req) => setPause(req, activityDeps));
activityResolver.define('getSettings', (req) => getSettings(req, activityDeps));
activityResolver.define('saveSettings', (req) => saveSettings(req, activityDeps));
activityResolver.define('removeSettings', (req) => removeSettings(req, activityDeps));
activityResolver.define('getAppAccounts', (req) => getAppAccounts(req, activityDeps));
activityResolver.define('setAppAccount', (req) => setAppAccount(req, activityDeps));
export const activityResolverHandler = activityResolver.getDefinitions();

// ---------- async walk with live shockwave ----------

export async function walker(event) {
  const body = event.body || {};
  // An item created already assigned to an agent: the person's walk, then the agent's, in one invocation, so their
  // writes to the verdict property never race (verdictProperty.js also merges on write).
  if (Array.isArray(body.walks)) {
    for (const w of body.walks.slice(0, 2)) await walkOne(w || {});
    return;
  }
  await walkOne(body);
}

/**
 * Whether an assignment was made by the agent itself or by an app account (who the event says made it): then it
 * must not replace the agent's snapshot. Not known, or the account type cannot be read: treated as an app's.
 */
async function assignedByAgent(assignedBy, agentAccountId) {
  if (!assignedBy || assignedBy === agentAccountId) return true;
  try {
    const u = await jira(`/rest/api/3/user?accountId=${encodeURIComponent(validAccountId(assignedBy))}`);
    return u?.accountType !== 'atlassian';
  } catch {
    return true;
  }
}

async function walkOne({ issueKey, actorKind, comment, agentAccountId, assignmentId, agentAssigned, assignedBy }) {
  if (!issueKey) return;
  const key = validKey(issueKey);
  const actor = resolveActor({ via: 'trigger', actorKind });
  // The agent's clearance is anchored on its own open assignments, read as the app (the walker has no user).
  const settingsFor = newSettingsFor();
  const clearance = actor.kind === 'agent' ? await clearanceFor(jira, 'trigger', { issueKey: key, agentAccountId, settingsFor }) : null;
  const settings = actor.kind === 'human' ? await settingsFor(projectOf(key)) : null;
  const desk = newLanes();
  const lanes = { open: await openLanesOrNull(desk) };
  const { graph, result, rawResult, extras, clearance: effective } = await runAssessment(jira, key, { actor: { ...actor, accountId: agentAccountId ?? null }, clearance, settings, lanes, pausedFor: pausedOrNot });
  await recordVerdict(key, actor.kind, result, { actorId: actor.kind === 'agent' ? agentAccountId ?? null : null, via: 'trigger', clearance });
  // Assignment to an agent is the start of its work: it opens (or refreshes) the agent's lane on this item. A
  // collision with a lane held first is recorded and pinged to both items by the lane registry.
  if (actor.kind === 'agent' && agentAccountId && lanes.open) {
    await desk.start({ issueKey: key, agentId: agentAccountId, nodes: extras.laneNodes, via: 'trigger' }).catch((e) => console.warn('lane not opened', e.message));
  }
  if (comment && result.verdict !== 'pass') {
    // Once per assignment: async events arrive at least once, so the key is stored before the comment is posted.
    const post = () => jira(`/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { method: 'POST', body: { body: verdictComment(result, actor, clearance, key) } });
    if (assignmentId) await postOnce(commentKey({ issueKey: key, agentAccountId, assignmentId }), { claim: (k) => claimComment(k, key), release: releaseComment, post, log: (m) => console.warn(m) });
    else await post();
  }
  // Cached for the workflow validator. Saved after the comment: the comment updates the item, and the
  // validator reuses a verdict only if the item has not been updated since it was recorded. The verdict before
  // any pause is cached: the validator checks the pause itself, so a resume takes effect at once.
  // via 'assign' with reach: the agent's assignment snapshot (what the item reached when it was assigned), which
  // the validator compares with the reach at move time (the tamper rule).
  if (actor.kind === 'agent' && agentAccountId) {
    // Keys only and no display names: the validator shows these in its message.
    // Refused by the validator on a stop or on any clearance breach (even a warn): both carry the reason.
    const refused = rawResult.verdict === 'stop' || !!rawResult.breach;
    const reason = refused ? stopReason(graph, rawResult, { clearance }) : null;
    const handoff = refused ? handoffSentence(extras.handoff, { names: false }) : null;
    // The snapshot is taken on the validator's graph (reachOf, GRAPH_LIMITS), so the two compare like with like.
    // Not readable: no snapshot (null), and the validator uses its changelog fallback.
    let reach = await reachOf(jira, key, { guardHops: effective?.guardHops ?? 2 }).then((r) => r.reach, (e) => { console.warn('assignment snapshot not taken', e.message); return null; });
    // An assignment the agent (or any app) made itself must not refresh its own snapshot (unassign, cut, reassign):
    // the previous snapshot's items are kept (union). Previous one unreadable: no snapshot (the changelog fallback).
    if (reach && await assignedByAgent(assignedBy, agentAccountId)) {
      const prev = await assignmentSnapshot({ issueKey: key, accountId: agentAccountId }).catch((e) => { console.warn('previous snapshot not read', e.message); return undefined; });
      reach = prev === undefined ? null : prev ? [...new Set([...prev.reach.map(String), ...reach])].sort() : reach;
    }
    await saveAgentVerdict({ issueKey: key, accountId: agentAccountId, verdict: rawResult.verdict, score: rawResult.score, reason, handoff, nodes: extras.laneNodes, inputsHash: verdictInputs(clearance), breach: !!rawResult.breach, reach, via: 'assign', atMs: Date.now() })
      .catch((e) => console.warn('agent verdict not cached', e.message));
  }
  // Mirrored into the item's "ouchVerdict" property for JQL and the issue badge, only when it changed. Never throws.
  // decision 'approved' uses the validator's approval rule (approvalFor: for the agent holding the item, after its
  // last reassignment and assignment snapshot, not voided by a removal); undefined when it cannot be read.
  const holderId = actor.kind === 'agent' ? agentAccountId ?? null : assignedAgents(graph, key)[0] ?? null;
  const approved = await approvalFor(jira, key, { agentIds: [holderId], approvalsFor: (k) => approvalStore.list(k), snapshotFor: assignmentSnapshot, throwOnError: true })
    .then((a) => !!a, () => undefined);
  await writeVerdictProperty(propertyClient, key, { actorKind: actor.kind, result, approved, agentAssigned });
  // Tell open panels to re-check. Only a signal: each panel re-reads with its own user's permissions.
  await publishGlobal(`ouch-issue-${key}`, { phase: 'verdict' });
  await pruneCommentKeys();
}
// The verdict property's Jira client: as the app, Response-like, no throw on a refusal (verdictProperty.js).
const propertyClient = { requestJira: (path, init) => withRetry(() => api.asApp().requestJira(assumeTrustedRoute(path), init), { method: init?.method ?? 'GET', path }) };

/** Stores an agent comment's dedupe key; false if it was stored already (a duplicate event). migrations.js v029. */
async function claimComment(dedupeKey, issueKey) {
  await migrate();
  try {
    await sql.prepare('INSERT INTO comment_keys (dedupe_key, issue_key, at_ms) VALUES (?, ?, ?)').bindParams(dedupeKey, issueKey, Date.now()).execute();
    return true;
  } catch (e) {
    if (/ER_DUP_ENTRY|Duplicate entry|\b1062\b/i.test(`${e?.message} ${e?.code} ${e?.cause?.message ?? ''}`)) return false;
    throw e;
  }
}
async function releaseComment(dedupeKey) {
  await sql.prepare('DELETE FROM comment_keys WHERE dedupe_key = ?').bindParams(dedupeKey).execute();
}
/** Comment keys older than COMMENT_KEY_TTL_MS are dropped (a redelivery comes within minutes), at most once an hour per instance. */
const COMMENT_KEY_TTL_MS = 30 * 24 * 60 * 60 * 1000;
let prunedAtMs = 0;
async function pruneCommentKeys(nowMs = Date.now()) {
  if (nowMs - prunedAtMs < 60 * 60 * 1000) return;
  prunedAtMs = nowMs;
  try {
    await migrate();
    await sql.prepare('DELETE FROM comment_keys WHERE at_ms < ?').bindParams(nowMs - COMMENT_KEY_TTL_MS).execute();
  } catch (e) { console.warn('comment keys not pruned', e.message); }
}

// ---------- triggers ----------

export async function onChange(event) {
  const key = event.issue?.key;
  if (!key) return;
  const assignee = event.issue.fields?.assignee;
  // Lanes end when the item is done or goes to someone else (lanes.js). Never stops the walk.
  await releaseOnChange(event, key, assignee).catch((e) => console.warn('lanes not released', e.message));
  // Ouch's own changes (the agent comment, the panel's simulated agent move) start no walk: ignoreSelf in the
  // manifest is not always honoured, so selfGenerated and the app's own account (GET /myself as the app) are checked.
  if (event.selfGenerated === true) return;
  if (event.atlassianId) {
    const self = await selfAccountId().catch(() => null);
    if (selfEvent(event, self)) return;
  }
  const created = event.eventType === 'avi:jira:created:issue';
  const assignedToAgent = (event.eventType === 'avi:jira:assigned:issue' || created) && assignee?.accountType === 'app';
  if (event.eventType === 'avi:jira:assigned:issue' && !assignedToAgent) return;
  // An edit that touches nothing the walk reads (status, assignee, labels, links, parent) starts no person's walk.
  if (!walkWorthy(event)) return;
  // Whether the item is with an AI agent now (undefined when the event has no assignee field): a person's walk
  // clears the agent's verdict from the "ouch" property once the item is no longer with an agent.
  const agentAssigned = event.issue.fields && 'assignee' in event.issue.fields ? assignee?.accountType === 'app' : undefined;
  const human = { body: { issueKey: key, actorKind: 'human', comment: false, agentAssigned } };
  // assignmentId: the comment is posted once per assignment (the changelog entry, else the item's update time).
  const assignmentId = event.changelog?.id != null ? `c${event.changelog.id}` : event.issue.fields?.updated ? `u${event.issue.fields.updated}` : null;
  // assignedBy: who made the assignment (the walker keeps the previous snapshot when it was the agent or an app).
  const agent = { body: { issueKey: key, actorKind: 'agent', comment: true, agentAccountId: assignee?.accountId, assignmentId, assignedBy: event.atlassianId ?? null } };
  // An item created already assigned to an agent fires no assigned event: its creation starts the agent's work.
  // Created already assigned to an agent: one event runs both walks in turn (person first), so they never race.
  await new Queue({ key: 'ouch-walks' }).push([created && assignedToAgent ? { body: { walks: [human.body, agent.body] } } : assignedToAgent ? agent : human]);
}

async function releaseOnChange(event, key, assignee) {
  const statusChanged = (event.changelog?.items || []).some((i) => i.field === 'status');
  const done = statusChanged && event.issue.fields?.status?.statusCategory?.key === 'done';
  const reassigned = event.eventType === 'avi:jira:assigned:issue';
  if (!done && !reassigned) return;
  const desk = newLanes();
  if (!(await desk.open()).some((l) => l.issueKey === key)) return;
  if (done) await desk.release({ issueKey: key, why: 'done' });
  else await desk.release({ issueKey: key, keepAgentId: assignee?.accountType === 'app' ? assignee.accountId : null, why: 'reassigned' });
}

// ---------- Rovo actions and MCP tools ----------
// The MCP server exposes its own actions (check-change-mcp, context-pack-mcp, explain-path-mcp) with their
// own handlers: a handler cannot reliably tell an MCP call from a Rovo call from its payload, so the entry
// point is fixed by which function runs. Everything that arrives through MCP is checked as an AI agent.

// Settings and the kill switch take the same path as the panel, the trigger and the validator; approvals the same
// rule as the validator (honouredApproval); the reviewer the same resolution as the panel (resolveReviewer).
const checkOpts = (context) => ({
  settingsFor: newSettingsFor(), pausedFor: pausedOrStop, callerId: callerOf(context),
  approvalsFor: (key) => approvalStore.list(key), snapshotFor: assignmentSnapshot, appClient: jira, reviewerFor,
});
const toolLog = (m) => console.warn(m);

async function checkAndRecord(payload, context, via) {
  const opts = checkOpts(context);
  const desk = newLanes();
  const out = await checkChangeVia(asUser, payload ?? {}, via, { ...opts, lanes: { open: await openLanesOrNull(desk) } });
  await recordVerdict(out.key, out.actor.kind, out.result, { actorId: opts.callerId, via, clearance: out.clearance });
  // An agent that checks its change against its verified task (assigned to the caller), inside its clearance and
  // not stopped, has started work on that task: its lane opens (or refreshes) on the task item. The lane is held on
  // the caller's (a person's) token, so it never blocks an app agent in the workflow validator (lanes.blocksAgents).
  if (laneMayOpen(out) && opts.callerId) {
    await desk.start({ issueKey: out.clearance.basis.taskKey, agentId: opts.callerId, nodes: out.extras.laneNodes, via }).catch((e) => console.warn('lane not opened', e.message));
  }
  return agentOutput(summary(out), out.graph);
}

// Handlers never throw: an error comes back as { ok: false, error, fix, decision } (assessment.js toolError).
export const checkChange = (payload, context) => safely(() => checkAndRecord(payload, context, 'rovo'), toolLog);
export const checkChangeMcp = (payload, context) => safely(() => checkAndRecord(payload, context, 'mcp'), toolLog);
const packWithLanes = async (payload, context, via) => packOutput(await contextPackVia(asUser, payload ?? {}, via, { ...checkOpts(context), lanes: { open: await openLanesOrNull(newLanes()) } }));
export const contextPack = (payload, context) => safely(() => packWithLanes(payload, context, 'rovo'), toolLog);
export const contextPackMcp = (payload, context) => safely(() => packWithLanes(payload, context, 'mcp'), toolLog);
export const explainPath = (payload) => safely(() => explainPathWith(asUser, payload ?? {}), toolLog);

// ---------- workflow validator ----------
// Runs as the app (the validator has no user to act as). The decision logic is in validator.js.

export const validate = (payload) => validateTransition(payload, validatorJira, {
  cachedVerdict: cachedAgentVerdict,
  saveVerdict: saveAgentVerdict,
  recordDecision,
  pausedFor,
  approvalsFor: (key) => approvalStore.list(key),
  assignmentSnapshot,
  selfAccountId,
  knownAgent,
  appAccounts: async () => appListsFrom(await readAppAccounts()),
  settingsFor: newSettingsFor(),
  lanes: newLanes(),
  budget: budgetStore,
  log: (m) => console.log(m),
}).then(({ result, errorMessage }) => (result ? { result: true } : { result: false, errorMessage }));

// ---------- personal data reporting (weekly scheduled trigger) ----------
// Reports every Atlassian account id Ouch stores to Atlassian's personal data reporting API (as the app, an
// Atlassian endpoint: no egress) and erases what it holds on closed accounts. The logic is in privacy.js.

export async function privacyReport() {
  try {
    await migrate();
    await runPersonalDataReport({
      query: async (q, params = []) => ((params.length ? sql.prepare(q).bindParams(...params) : sql.prepare(q)).execute()).then((r) => r.rows || []),
      exec: async (q, params = []) => { await (params.length ? sql.prepare(q).bindParams(...params) : sql.prepare(q)).execute(); },
      report: (accounts) => privacy.reportPersonalData(accounts),
      log: (m) => console.log(m),
    });
  } catch (e) {
    // No message: a SQL error can quote the values of the statement.
    console.error(`privacy report: not run (${e?.code ?? 'error'})`);
  }
}
