import api, { assumeTrustedRoute } from '@forge/api';
import Resolver from '@forge/resolver';
import { Queue } from '@forge/events';
import { publishGlobal } from '@forge/realtime';
import { sql, migrationRunner } from '@forge/sql';
import { agentClearance, validKey, validAccountId } from './graphSource.js';
import { resolveActor, clearanceFor, runAssessment, summary, serialiseGraph, checkChangeVia, contextPackVia, explainPathWith } from './assessment.js';
import { loadDemo } from './admin.js';
import { withRetry } from './retry.js';
import { askReview, approval } from './panelActions.js';
import { validateTransition, stopReason } from './validator.js';
import { settingsReader } from './settings.js';
import { listActivity, setPause, getSettings, saveSettings, removeSettings, pausedFrom, PAUSED_MESSAGE } from './activity.js';

// Re-exported for modules that reuse Ouch's checks (for example a workflow validator).
export { agentClearance, validKey, resolveActor, clearanceFor, runAssessment };

// ---------- platform helpers ----------

// Reads as the signed-in user wherever a person or their agent asked (panel, Rovo, MCP), so Ouch never
// shows a work item the caller cannot open. The app identity is used only for the assignment trigger's walker.
const asUser = (path, opts) => request(api.asUser(), path, opts);
const jira = (path, opts) => request(api.asApp(), path, opts);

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

// Migrations run lazily, once per function instance, before the first write or read. The runner records
// which named migrations have run, so new ones are appended here and never edited once deployed.
const migrations = migrationRunner
  .enqueue(
    'v001_verdicts',
    `CREATE TABLE IF NOT EXISTS verdicts (
       id BIGINT AUTO_INCREMENT PRIMARY KEY,
       issue_key VARCHAR(64) NOT NULL,
       actor_kind VARCHAR(16) NOT NULL,
       score INT NOT NULL,
       verdict VARCHAR(8) NOT NULL,
       reasons TEXT,
       created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
     )`,
  )
  // Agent verdicts keyed by the agent's account, with the one-line reason the workflow validator shows.
  // at_ms is set by the app (epoch ms) so freshness is compared in one clock, not the database's time zone.
  .enqueue(
    'v002_agent_verdicts',
    `CREATE TABLE IF NOT EXISTS agent_verdicts (
       id BIGINT AUTO_INCREMENT PRIMARY KEY,
       issue_key VARCHAR(64) NOT NULL,
       actor_id VARCHAR(128) NOT NULL,
       verdict VARCHAR(8) NOT NULL,
       score INT NOT NULL,
       reason TEXT,
       at_ms BIGINT NOT NULL,
       INDEX idx_agent_verdicts_issue (issue_key, actor_id, at_ms)
     )`,
  )
  // Every workflow validator decision: allowed, blocked or overridden, and where the verdict came from.
  .enqueue(
    'v003_validator_decisions',
    `CREATE TABLE IF NOT EXISTS validator_decisions (
       id BIGINT AUTO_INCREMENT PRIMARY KEY,
       issue_key VARCHAR(64),
       transition_to VARCHAR(64),
       actor_id VARCHAR(128),
       decision VARCHAR(16) NOT NULL,
       verdict VARCHAR(8),
       source VARCHAR(16) NOT NULL,
       message TEXT,
       created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
     )`,
  )
  // Agent activity page: who a check was for and through which entry point, who approved an override and the
  // score behind a validator decision. One statement per migration.
  .enqueue('v004_verdicts_actor_id', 'ALTER TABLE verdicts ADD COLUMN actor_id VARCHAR(128)')
  .enqueue('v005_verdicts_via', 'ALTER TABLE verdicts ADD COLUMN via VARCHAR(16)')
  .enqueue('v006_decisions_approved_by', 'ALTER TABLE validator_decisions ADD COLUMN approved_by VARCHAR(128)')
  .enqueue('v007_decisions_score', 'ALTER TABLE validator_decisions ADD COLUMN score INT')
  .enqueue('v008_verdicts_created_idx', 'CREATE INDEX idx_verdicts_created ON verdicts (created_at)')
  .enqueue('v009_decisions_created_idx', 'CREATE INDEX idx_decisions_created ON validator_decisions (created_at)')
  // Per-project clearance settings. scope is '*' (default for all projects) or a project key.
  .enqueue(
    'v010_clearance_settings',
    `CREATE TABLE IF NOT EXISTS clearance_settings (
       scope VARCHAR(16) NOT NULL PRIMARY KEY,
       reach INT NOT NULL,
       guard_hops INT NOT NULL,
       deny_types VARCHAR(128) NOT NULL,
       updated_by VARCHAR(128),
       updated_at_ms BIGINT NOT NULL
     )`,
  )
  // Kill switch: every pause and resume, with who and when. An agent's state is its latest event.
  .enqueue(
    'v011_agent_pause_events',
    `CREATE TABLE IF NOT EXISTS agent_pause_events (
       id BIGINT AUTO_INCREMENT PRIMARY KEY,
       account_id VARCHAR(128) NOT NULL,
       action VARCHAR(8) NOT NULL,
       by_account VARCHAR(128),
       at_ms BIGINT NOT NULL,
       INDEX idx_pause_account (account_id, at_ms)
     )`,
  );
let migrated = false;
async function migrate() {
  if (!migrated) { await migrations.run(); migrated = true; }
}
// actorId: the account the check was for (the MCP/Rovo caller, the assigned agent on the trigger); via: the entry point.
async function recordVerdict(issueKey, actorKind, r, { actorId = null, via = null } = {}) {
  try {
    await migrate();
    await sql
      .prepare('INSERT INTO verdicts (issue_key, actor_kind, score, verdict, reasons, actor_id, via) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bindParams(issueKey, actorKind, r.score, r.verdict, JSON.stringify(r.reasons), actorId, via)
      .execute();
  } catch (e) {
    console.warn('verdict not recorded', e.message);
  }
}

async function saveAgentVerdict({ issueKey, accountId, verdict, score, reason, atMs }) {
  await migrate();
  await sql
    .prepare('INSERT INTO agent_verdicts (issue_key, actor_id, verdict, score, reason, at_ms) VALUES (?, ?, ?, ?, ?, ?)')
    .bindParams(issueKey, accountId, verdict, score, reason, atMs)
    .execute();
}

async function cachedAgentVerdict({ issueKey, accountId }) {
  await migrate();
  const { rows } = await sql
    .prepare('SELECT verdict, score, reason, at_ms FROM agent_verdicts WHERE issue_key = ? AND actor_id = ? ORDER BY at_ms DESC LIMIT 1')
    .bindParams(issueKey, accountId)
    .execute();
  const r = rows?.[0];
  return r ? { verdict: r.verdict, score: Number(r.score), reason: r.reason, atMs: Number(r.at_ms) } : null;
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
    const { rows } = await sql.prepare('SELECT reach, guard_hops, deny_types FROM clearance_settings WHERE scope = ?').bindParams(scope).execute();
    const r = rows?.[0];
    return r ? { reach: Number(r.reach), guardHops: Number(r.guard_hops), denyTypes: String(r.deny_types).split(',').filter(Boolean) } : null;
  },
};
/** A settings reader per invocation: each scope is read at most once per call. */
const newSettingsFor = () => settingsReader(settingsStore, { log: (m) => console.warn(m) });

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
  const clearance = actor.kind === 'agent' ? await clearanceFor(asUser, 'panel', { issueKey: key, settingsFor: newSettingsFor() }) : null;
  // The agent view is a what-if for the agent assigned the item: paused if that agent is paused.
  const out = await runAssessment(asUser, key, { actor, clearance, pausedFor: pausedOrNot });
  await recordVerdict(key, actor.kind, out.result, { via: 'panel' });
  return { issueKey: key, graph: serialiseGraph(out.graph, out.result), ...summary(out), singlePoints: out.extras.singlePoints, breakdown: out.result.breakdown };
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
  const [checks, decisions, pauses] = await Promise.all([
    sql.prepare(`SELECT id, issue_key, actor_kind, actor_id, via, score, verdict, reasons, UNIX_TIMESTAMP(created_at) AS ts
                 FROM verdicts WHERE created_at >= FROM_UNIXTIME(?) AND (via IS NULL OR via <> 'panel')
                 ORDER BY created_at DESC, id DESC LIMIT ${cap}`).bindParams(sinceParam(sinceMs)).execute(),
    sql.prepare(`SELECT id, issue_key, actor_id, decision, verdict, source, message, approved_by, score, UNIX_TIMESTAMP(created_at) AS ts
                 FROM validator_decisions WHERE created_at >= FROM_UNIXTIME(?) AND actor_id IS NOT NULL
                 ORDER BY created_at DESC, id DESC LIMIT ${cap}`).bindParams(sinceParam(sinceMs)).execute(),
    sql.prepare(`SELECT id, account_id, action, by_account, at_ms FROM agent_pause_events WHERE at_ms >= ? ORDER BY at_ms DESC, id DESC LIMIT ${cap}`)
      .bindParams(sinceMs).execute(),
  ]);
  return { checks: checks.rows || [], decisions: decisions.rows || [], pauses: pauses.rows || [] };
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
  return (await sql.prepare('SELECT scope, reach, guard_hops, deny_types, updated_by, updated_at_ms FROM clearance_settings').execute()).rows || [];
}
async function writeSettings({ scope, reach, guardHops, denyTypes, by, atMs }) {
  await migrate();
  await sql
    .prepare(`INSERT INTO clearance_settings (scope, reach, guard_hops, deny_types, updated_by, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?)
              ON DUPLICATE KEY UPDATE reach = VALUES(reach), guard_hops = VALUES(guard_hops), deny_types = VALUES(deny_types),
              updated_by = VALUES(updated_by), updated_at_ms = VALUES(updated_at_ms)`)
    .bindParams(scope, reach, guardHops, denyTypes.join(','), by, atMs)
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
  const clearance = actor.kind === 'agent' ? await clearanceFor(jira, 'trigger', { issueKey: key, agentAccountId, settingsFor: newSettingsFor() }) : null;
  const { graph, result, rawResult } = await runAssessment(jira, key, { actor: { ...actor, accountId: agentAccountId ?? null }, clearance, pausedFor: pausedOrNot });
  await recordVerdict(key, actor.kind, result, { actorId: actor.kind === 'agent' ? agentAccountId ?? null : null, via: 'trigger' });
  if (comment && result.verdict !== 'pass') {
    await jira(`/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { method: 'POST', body: { body: verdictComment(result, actor, clearance) } });
  }
  // Cached for the workflow validator. Saved after the comment: the comment updates the item, and the
  // validator reuses a verdict only if the item has not been updated since it was recorded. The verdict before
  // any pause is cached: the validator checks the pause itself, so a resume takes effect at once.
  if (actor.kind === 'agent' && agentAccountId) {
    const reason = rawResult.verdict === 'stop' ? stopReason(graph, rawResult) : null;
    await saveAgentVerdict({ issueKey: key, accountId: agentAccountId, verdict: rawResult.verdict, score: rawResult.score, reason, atMs: Date.now() })
      .catch((e) => console.warn('agent verdict not cached', e.message));
  }
  // Tell open panels to re-check. Only a signal: each panel re-reads with its own user's permissions.
  await publishGlobal(`ouch-issue-${key}`, { phase: 'verdict' });
}

function verdictComment(result, actor, clearance) {
  // No labels of linked items here: readers of this comment may not be allowed to see them.
  const title = result.verdict === 'stop' ? 'Ouch stopped this change' : 'Ouch: check before you ship';
  const high = ['customer', 'incident', 'decision', 'goal'].map((t) => (result.counts[t] ? `${result.counts[t]} ${t}` : null)).filter(Boolean);
  const lines = [
    ...(result.paused ? [`${PAUSED_MESSAGE}.`] : []),
    `Risk ${result.score}/100.${result.breach ? ' The change reaches outside the agent\u2019s clearance.' : ''}`,
    `${actor.why[0].toUpperCase()}${actor.why.slice(1)}.`,
    clearance?.anchors.length
      ? `Clearance anchored on ${clearance.anchors.length} open work item(s) assigned to the agent.`
      : 'No assignment found for the agent, so every change is outside clearance.',
    high.length ? `Within the blast radius: ${high.join(', ')}.` : 'No customer, incident, decision or goal in the blast radius.',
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
  const assignedToAgent = event.eventType === 'avi:jira:assigned:issue' && assignee?.accountType === 'app';
  if (event.eventType === 'avi:jira:assigned:issue' && !assignedToAgent) return;
  await new Queue({ key: 'ouch-walks' }).push([{
    body: { issueKey: key, actorKind: assignedToAgent ? 'agent' : 'human', comment: assignedToAgent, ...(assignedToAgent ? { agentAccountId: assignee.accountId } : {}) },
  }]);
}

// ---------- Rovo actions and MCP tools ----------
// The MCP server exposes its own actions (check-change-mcp, context-pack-mcp, explain-path-mcp) with their
// own handlers: a handler cannot reliably tell an MCP call from a Rovo call from its payload, so the entry
// point is fixed by which function runs. Everything that arrives through MCP is checked as an AI agent.

// Settings and the kill switch take the same path as the panel, the trigger and the validator.
const checkOpts = (context) => ({ settingsFor: newSettingsFor(), pausedFor: pausedOrNot, callerId: callerOf(context) });

async function checkAndRecord(payload, context, via) {
  const opts = checkOpts(context);
  const out = await checkChangeVia(asUser, payload, via, opts);
  await recordVerdict(out.key, out.actor.kind, out.result, { actorId: opts.callerId, via });
  return summary(out);
}

export const checkChange = (payload, context) => checkAndRecord(payload, context, 'rovo');
export const checkChangeMcp = (payload, context) => checkAndRecord(payload, context, 'mcp');
export const contextPack = (payload, context) => contextPackVia(asUser, payload, 'rovo', checkOpts(context));
export const contextPackMcp = (payload, context) => contextPackVia(asUser, payload, 'mcp', checkOpts(context));
export const explainPath = (payload) => explainPathWith(asUser, payload);

// ---------- workflow validator ----------
// Runs as the app (the validator has no user to act as). The decision logic is in validator.js.

export const validate = (payload) => validateTransition(payload, jira, {
  cachedVerdict: cachedAgentVerdict,
  saveVerdict: saveAgentVerdict,
  recordDecision,
  pausedFor,
  settingsFor: newSettingsFor(),
  log: (m) => console.log(m),
}).then(({ result, errorMessage }) => (result ? { result: true } : { result: false, errorMessage }));
