import api, { assumeTrustedRoute } from '@forge/api';
import Resolver from '@forge/resolver';
import { Queue } from '@forge/events';
import { publishGlobal } from '@forge/realtime';
import { sql, migrationRunner } from '@forge/sql';
import { agentClearance, validKey, validAccountId } from './graphSource.js';
import { resolveActor, clearanceFor, runAssessment, summary, serialiseGraph, sharedNodeIds, checkChangeVia, contextPackVia, explainPathWith } from './assessment.js';
import { loadDemo } from './admin.js';
import { withRetry } from './retry.js';
import { askReview, approval } from './panelActions.js';
import { validateTransition, stopReason } from './validator.js';
import { settingsReader, projectOf } from './settings.js';
import { MIGRATIONS } from './migrations.js';
import { laneDesk, collisionReason } from './lanes.js';
import { handoffSentence, reviewerOf } from './handoff.js';
import { teamworkPick, applyPick } from './teamwork.js';
import { chainText } from './delegation.js';
import { listActivity, setPause, getSettings, saveSettings, removeSettings, pausedFrom, PAUSED_MESSAGE } from './activity.js';

// Re-exported for modules that reuse Ouch's checks (for example a workflow validator).
export { agentClearance, validKey, resolveActor, clearanceFor, runAssessment };

// ---------- platform helpers ----------

// Reads as the signed-in user wherever a person or their agent asked (panel, Rovo, MCP), so Ouch never
// shows a work item the caller cannot open. The app identity is used only for the assignment trigger's walker.
const asUser = (path, opts) => request(api.asUser(), path, opts);
const jira = (path, opts) => request(api.asApp(), path, opts);

// Teamwork Graph (Preview), as the signed-in user only: @forge/api offers requestTeamworkGraph on asUser() and not
// on asApp(). Returns the parsed JSON; teamwork.js treats a GraphQL `errors` array as a failure.
async function twgAsUser(query, variables, operationName) {
  const res = await api.asUser().requestTeamworkGraph(query, variables, operationName);
  const text = await res.text();
  if (!res.ok) throw new Error(`Teamwork Graph request failed (${res.status})`);
  return text ? JSON.parse(text) : {};
}

async function request(client, path, { method = 'GET', body } = {}) {
  const res = await withRetry(() => client.requestJira(assumeTrustedRoute(path), {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }));
  if (res.status === 204) return {};
  const text = await res.text();
  if (!res.ok) {
    console.error(`Jira ${method} ${path.split('?')[0]} -> ${res.status}: ${text.slice(0, 300)}`);
    throw new Error(`Jira request failed (${res.status})`);
  }
  return text ? JSON.parse(text) : {};
}

// Migrations run lazily, once per function instance, before the first write or read. The runner records which
// named migrations have run; the list is in migrations.js (append only, never edited once deployed).
const migrations = MIGRATIONS.reduce((runner, [name, statement]) => runner.enqueue(name, statement), migrationRunner);
let migrated = false;
async function migrate() {
  if (!migrated) { await migrations.run(); migrated = true; }
}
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

async function saveAgentVerdict({ issueKey, accountId, verdict, score, reason, atMs, nodes = null, handoff = null }) {
  await migrate();
  await sql
    .prepare('INSERT INTO agent_verdicts (issue_key, actor_id, verdict, score, reason, at_ms, lane_nodes, handoff) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bindParams(issueKey, accountId, verdict, score, reason, atMs, nodes ? JSON.stringify(nodes) : null, handoff || null)
    .execute();
}
const parseJson = (v, fallback) => { try { return v == null ? fallback : JSON.parse(v); } catch { return fallback; } };

async function cachedAgentVerdict({ issueKey, accountId }) {
  await migrate();
  const { rows } = await sql
    .prepare('SELECT verdict, score, reason, at_ms, lane_nodes, handoff FROM agent_verdicts WHERE issue_key = ? AND actor_id = ? ORDER BY at_ms DESC LIMIT 1')
    .bindParams(issueKey, accountId)
    .execute();
  const r = rows?.[0];
  if (!r) return null;
  const nodes = parseJson(r.lane_nodes, null);
  return { verdict: r.verdict, score: Number(r.score), reason: r.reason, atMs: Number(r.at_ms), nodes: Array.isArray(nodes) ? nodes : null, handoff: r.handoff || '' };
}

// approvedBy: on an override, the account that added ouch-approved (the changelog author at decision time).
async function recordDecision({ issueKey, transitionTo, accountId, decision, verdict, source, message, score, approvedBy }) {
  await migrate();
  await sql
    .prepare('INSERT INTO validator_decisions (issue_key, transition_to, actor_id, decision, verdict, source, message, score, approved_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bindParams(issueKey ?? null, transitionTo ?? null, accountId ?? null, decision, verdict ?? null, source, message ?? null, Number.isFinite(score) ? score : null, approvedBy ?? null)
    .execute();
}

// ---------- clearance settings and the kill switch (Forge SQL) ----------

const settingsStore = {
  async get(scope) {
    await migrate();
    const { rows } = await sql.prepare('SELECT reach, guard_hops, deny_types, hub_cap, max_service_changes, max_high_risk FROM clearance_settings WHERE scope = ?').bindParams(scope).execute();
    const r = rows?.[0];
    if (!r) return null;
    // NULL in a column added later: left out, so validateSettings applies the built-in value.
    const later = {
      ...(r.hub_cap == null ? {} : { hubCap: Number(r.hub_cap) === 1 }),
      ...(r.max_service_changes == null ? {} : { maxServiceChanges: Number(r.max_service_changes) }),
      ...(r.max_high_risk == null ? {} : { maxHighRisk: Number(r.max_high_risk) }),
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
    const { rows } = await sql.prepare('SELECT issue_key, agent_id, services, high_risk, at_ms FROM agent_changes WHERE day = ? LIMIT 5000').bindParams(day).execute();
    return (rows || []).map((r) => ({ issueKey: r.issue_key, agentId: r.agent_id, services: parseJson(r.services, []), highRisk: Number(r.high_risk) || 0, atMs: Number(r.at_ms) }));
  },
  async record(r) {
    await migrate();
    await sql.prepare('INSERT INTO agent_changes (issue_key, agent_id, day, services, high_risk, at_ms) VALUES (?, ?, ?, ?, ?, ?)')
      .bindParams(r.issueKey, r.agentId, r.day, JSON.stringify(r.services), r.highRisk, r.atMs).execute();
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
/** For checks where a failed read must not break the check: logged, treated as not paused. */
const pausedOrNot = (accountId) => pausedFor(accountId).catch((e) => { console.warn('pause state not read', e.message); return null; });

/** The account a Forge function runs as (the Rovo or MCP caller), from the platform context, never the payload. */
function callerOf(context) {
  const id = context?.principal?.accountId ?? context?.accountId;
  try { return id ? validAccountId(id) : null; } catch { return null; }
}

// ---------- Jira panel ----------

const resolver = new Resolver();

resolver.define('assess', async ({ payload, context }) => {
  // Only the work item the panel is open on: never a key sent from the browser.
  const key = validKey(context.extension?.issue?.key);
  const actor = resolveActor({ via: 'panel', actorKind: payload?.actorKind });
  const settingsFor = newSettingsFor();
  const clearance = actor.kind === 'agent' ? await clearanceFor(asUser, 'panel', { issueKey: key, settingsFor }) : null;
  const settings = actor.kind === 'human' ? await settingsFor(projectOf(key)) : null;
  // The panel only reads lanes: it never opens one and never publishes (a ping would make every panel re-run).
  const lanes = { open: await openLanesOrNull(newLanes()) };
  // The agent view is a what-if for the agent assigned the item: paused if that agent is paused.
  const out = await runAssessment(asUser, key, { actor, clearance, settings, lanes, pausedFor: pausedOrNot });
  await recordVerdict(key, actor.kind, out.result, { via: 'panel', clearance });
  const base = {
    issueKey: key, graph: serialiseGraph(out.graph, out.result, sharedNodeIds(out)), ...summary(out),
    singlePoints: out.extras.singlePoints, breakdown: out.result.breakdown,
  };
  if (out.result.verdict === 'pass') return base;
  // Who to hand it to: Teamwork Graph when it answers within 2 s, else the pick Ouch made from Jira (teamwork.js).
  const pick = await teamworkPick({ twg: twgAsUser, graph: out.graph, result: out.result, issueKey: key, jiraPick: reviewerOf(out) });
  return applyPick(base, pick);
});

// Panel actions: ask the next expert to review, and a person's ouch-approved for an agent's item. Run as the user.
resolver.define('askReview', (req) => askReview(req, asUser, { settingsFor: newSettingsFor(), pausedFor: pausedOrNot }));
resolver.define('approval', (req) => approval(req, asUser));

export const resolverHandler = resolver.getDefinitions();

// ---------- Jira admin page: load the demo project ----------

// A separate resolver function, so the panel cannot reach loadDemo. loadDemo also checks the module key.
// Runs as the signed-in admin: Jira decides whether they may create the project.
const adminResolver = new Resolver();
adminResolver.define('loadDemo', (req) => loadDemo(req, asUser));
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
    sql.prepare(`SELECT id, issue_key, actor_id, decision, verdict, source, message, approved_by, score, UNIX_TIMESTAMP(created_at) AS ts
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
  return (await sql.prepare('SELECT scope, reach, guard_hops, deny_types, hub_cap, max_service_changes, max_high_risk, updated_by, updated_at_ms FROM clearance_settings').execute()).rows || [];
}
async function writeSettings({ scope, reach, guardHops, denyTypes, hubCap, maxServiceChanges, maxHighRisk, by, atMs }) {
  await migrate();
  await sql
    .prepare(`INSERT INTO clearance_settings (scope, reach, guard_hops, deny_types, hub_cap, max_service_changes, max_high_risk, updated_by, updated_at_ms)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON DUPLICATE KEY UPDATE reach = VALUES(reach), guard_hops = VALUES(guard_hops), deny_types = VALUES(deny_types),
              hub_cap = VALUES(hub_cap), max_service_changes = VALUES(max_service_changes), max_high_risk = VALUES(max_high_risk),
              updated_by = VALUES(updated_by), updated_at_ms = VALUES(updated_at_ms)`)
    .bindParams(scope, reach, guardHops, denyTypes.join(','), hubCap ? 1 : 0, maxServiceChanges, maxHighRisk, by, atMs)
    .execute();
}
async function deleteSettings(scope) {
  await migrate();
  await sql.prepare('DELETE FROM clearance_settings WHERE scope = ?').bindParams(scope).execute();
}
const activityDeps = {
  jira: asUser, readActivity, readPauseEvents, recordPause, readSettings, saveSettings: writeSettings, deleteSettings,
  log: (...a) => console.error(...a),
};
const activityResolver = new Resolver();
activityResolver.define('activity', (req) => listActivity(req, activityDeps));
activityResolver.define('setPause', (req) => setPause(req, activityDeps));
activityResolver.define('getSettings', (req) => getSettings(req, activityDeps));
activityResolver.define('saveSettings', (req) => saveSettings(req, activityDeps));
activityResolver.define('removeSettings', (req) => removeSettings(req, activityDeps));
export const activityResolverHandler = activityResolver.getDefinitions();

// ---------- async walk with live shockwave ----------

export async function walker(event) {
  const { issueKey, actorKind, comment, agentAccountId } = event.body || {};
  if (!issueKey) return;
  const key = validKey(issueKey);
  const actor = resolveActor({ via: 'trigger', actorKind });
  // The agent's clearance is anchored on its own open assignments, read as the app (the walker has no user).
  const settingsFor = newSettingsFor();
  const clearance = actor.kind === 'agent' ? await clearanceFor(jira, 'trigger', { issueKey: key, agentAccountId, settingsFor }) : null;
  const settings = actor.kind === 'human' ? await settingsFor(projectOf(key)) : null;
  const desk = newLanes();
  const lanes = { open: await openLanesOrNull(desk) };
  const { graph, result, rawResult, extras } = await runAssessment(jira, key, { actor: { ...actor, accountId: agentAccountId ?? null }, clearance, settings, lanes, pausedFor: pausedOrNot });
  await recordVerdict(key, actor.kind, result, { actorId: actor.kind === 'agent' ? agentAccountId ?? null : null, via: 'trigger', clearance });
  // Assignment to an agent is the start of its work: it opens (or refreshes) the agent's lane on this item. A
  // collision with a lane held first is recorded and pinged to both items by the lane registry.
  if (actor.kind === 'agent' && agentAccountId && lanes.open) {
    await desk.start({ issueKey: key, agentId: agentAccountId, nodes: extras.laneNodes, via: 'trigger' }).catch((e) => console.warn('lane not opened', e.message));
  }
  if (comment && result.verdict !== 'pass') {
    await jira(`/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { method: 'POST', body: { body: verdictComment(result, actor, clearance, { graph, extras }) } });
  }
  // Cached for the workflow validator. Saved after the comment: the comment updates the item, and the
  // validator reuses a verdict only if the item has not been updated since it was recorded. The verdict before
  // any pause is cached: the validator checks the pause itself, so a resume takes effect at once.
  if (actor.kind === 'agent' && agentAccountId) {
    const reason = rawResult.verdict === 'stop' ? stopReason(graph, rawResult) : null;
    const handoff = rawResult.verdict === 'stop' ? handoffSentence(extras.handoff) : null;
    await saveAgentVerdict({ issueKey: key, accountId: agentAccountId, verdict: rawResult.verdict, score: rawResult.score, reason, handoff, nodes: extras.laneNodes, atMs: Date.now() })
      .catch((e) => console.warn('agent verdict not cached', e.message));
  }
  // Tell open panels to re-check. Only a signal: each panel re-reads with its own user's permissions.
  await publishGlobal(`ouch-issue-${key}`, { phase: 'verdict' });
}

function verdictComment(result, actor, clearance, { graph, extras } = {}) {
  // No labels of linked items here: readers of this comment may not be allowed to see them.
  const title = result.verdict === 'stop' ? 'Ouch stopped this change' : 'Ouch: check before you ship';
  const high = ['customer', 'incident', 'decision', 'goal'].map((t) => (result.counts[t] ? `${result.counts[t]} ${t}` : null)).filter(Boolean);
  const lines = [
    ...(result.paused ? [`${PAUSED_MESSAGE}.`] : []),
    `Risk ${result.score}/100.${result.breach ? ' The change reaches outside the agent\u2019s clearance.' : ''}`,
    // Keys and names only: the shared items and the item whose lane was there first.
    ...(result.collision ? [`${collisionReason(result.collision, null)}.`] : []),
    ...(clearance?.delegation?.links?.length > 1 ? [`Delegation: ${chainText(clearance.delegation.links, () => null)}.`] : []),
    `${actor.why[0].toUpperCase()}${actor.why.slice(1)}.`,
    clearance?.anchors.length
      ? `Clearance anchored on ${clearance.anchors.length} open work item(s) assigned to the agent.`
      : 'No assignment found for the agent, so every change is outside clearance.',
    high.length ? `Within the blast radius: ${high.join(', ')}.` : 'No customer, incident, decision or goal in the blast radius.',
    ...(result.verdict === 'stop' && handoffSentence(extras?.handoff) ? [handoffSentence(extras.handoff)] : []),
    'Open the Ouch panel on this work item for the paths and who to hand it to.',
    'Posted automatically by Ouch when this work item was assigned to an AI agent.',
  ];
  return {
    type: 'doc', version: 1,
    content: [
      { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: title }] },
      { type: 'bulletList', content: lines.map((t) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] })) },
    ],
  };
}
// ---------- triggers ----------

export async function onChange(event) {
  const key = event.issue?.key;
  if (!key) return;
  const assignee = event.issue.fields?.assignee;
  // Lanes end when the item is done or goes to someone else (lanes.js). Never stops the walk.
  await releaseOnChange(event, key, assignee).catch((e) => console.warn('lanes not released', e.message));
  const assignedToAgent = event.eventType === 'avi:jira:assigned:issue' && assignee?.accountType === 'app';
  if (event.eventType === 'avi:jira:assigned:issue' && !assignedToAgent) return;
  await new Queue({ key: 'ouch-walks' }).push([{
    body: { issueKey: key, actorKind: assignedToAgent ? 'agent' : 'human', comment: assignedToAgent, ...(assignedToAgent ? { agentAccountId: assignee.accountId } : {}) },
  }]);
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

// Settings and the kill switch take the same path as the panel, the trigger and the validator.
const checkOpts = (context) => ({ settingsFor: newSettingsFor(), pausedFor: pausedOrNot, callerId: callerOf(context) });

async function checkAndRecord(payload, context, via) {
  const opts = checkOpts(context);
  const desk = newLanes();
  const out = await checkChangeVia(asUser, payload, via, { ...opts, lanes: { open: await openLanesOrNull(desk) } });
  await recordVerdict(out.key, out.actor.kind, out.result, { actorId: opts.callerId, via, clearance: out.clearance });
  // An agent that checks its change against a stated task and is not stopped has started work on that task: its
  // lane opens (or refreshes) on the task item.
  let task = null;
  try { task = payload?.taskKey ? validKey(payload.taskKey) : null; } catch { task = null; }
  if (out.actor.kind === 'agent' && opts.callerId && task && out.result.verdict !== 'stop' && !out.result.lanesUnreadable) {
    await desk.start({ issueKey: task, agentId: opts.callerId, nodes: out.extras.laneNodes, via }).catch((e) => console.warn('lane not opened', e.message));
  }
  return summary(out);
}

export const checkChange = (payload, context) => checkAndRecord(payload, context, 'rovo');
export const checkChangeMcp = (payload, context) => checkAndRecord(payload, context, 'mcp');
const packWithLanes = async (payload, context, via) => contextPackVia(asUser, payload, via, { ...checkOpts(context), lanes: { open: await openLanesOrNull(newLanes()) } });
export const contextPack = (payload, context) => packWithLanes(payload, context, 'rovo');
export const contextPackMcp = (payload, context) => packWithLanes(payload, context, 'mcp');
export const explainPath = (payload) => explainPathWith(asUser, payload);

// ---------- workflow validator ----------
// Runs as the app (the validator has no user to act as). The decision logic is in validator.js.

export const validate = (payload) => validateTransition(payload, jira, {
  cachedVerdict: cachedAgentVerdict,
  saveVerdict: saveAgentVerdict,
  recordDecision,
  pausedFor,
  settingsFor: newSettingsFor(),
  lanes: newLanes(),
  budget: budgetStore,
  log: (m) => console.log(m),
}).then(({ result, errorMessage }) => (result ? { result: true } : { result: false, errorMessage }));
