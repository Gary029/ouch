// Forge SQL migrations, in order. index.js runs them with runMigrations below, which records the name of every
// migration it has run in @forge/sql's own __migrations table (the table migrationRunner uses) and skips it next
// time, so running the list again is a no-op. Rules: append only; never edit or reorder a deployed entry; one
// statement per entry; a CREATE TABLE says IF NOT EXISTS.
//
// Why not migrationRunner.run() itself (@forge/sql 4.0.13): it re-runs every entry not yet recorded, and an entry
// that fails stops the run and is never recorded. Two function instances starting at once both run the same
// ALTER TABLE ... ADD COLUMN / CREATE INDEX; the slower one fails with "Duplicate column name" / "Duplicate key
// name", and from then on every invocation retries that entry and fails, so every later migration is stuck.
// runMigrations treats those two errors as "already applied" and records the name, which makes every DDL entry
// idempotent without editing a deployed entry. No Forge imports, so tests can check these rules.
export const MIGRATIONS = [
  ['v001_verdicts', `CREATE TABLE IF NOT EXISTS verdicts (
       id BIGINT AUTO_INCREMENT PRIMARY KEY,
       issue_key VARCHAR(64) NOT NULL,
       actor_kind VARCHAR(16) NOT NULL,
       score INT NOT NULL,
       verdict VARCHAR(8) NOT NULL,
       reasons TEXT,
       created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
     )`],
  // Agent verdicts keyed by the agent's account, with the one-line reason the workflow validator shows.
  // at_ms is set by the app (epoch ms) so freshness is compared in one clock, not the database's time zone.
  ['v002_agent_verdicts', `CREATE TABLE IF NOT EXISTS agent_verdicts (
       id BIGINT AUTO_INCREMENT PRIMARY KEY,
       issue_key VARCHAR(64) NOT NULL,
       actor_id VARCHAR(128) NOT NULL,
       verdict VARCHAR(8) NOT NULL,
       score INT NOT NULL,
       reason TEXT,
       at_ms BIGINT NOT NULL,
       INDEX idx_agent_verdicts_issue (issue_key, actor_id, at_ms)
     )`],
  // Every workflow validator decision: allowed, blocked or overridden, and where the verdict came from.
  ['v003_validator_decisions', `CREATE TABLE IF NOT EXISTS validator_decisions (
       id BIGINT AUTO_INCREMENT PRIMARY KEY,
       issue_key VARCHAR(64),
       transition_to VARCHAR(64),
       actor_id VARCHAR(128),
       decision VARCHAR(16) NOT NULL,
       verdict VARCHAR(8),
       source VARCHAR(16) NOT NULL,
       message TEXT,
       created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
     )`],
  // Agent activity page: who a check was for and through which entry point, who approved an override and the
  // score behind a validator decision. One statement per migration.
  ['v004_verdicts_actor_id', 'ALTER TABLE verdicts ADD COLUMN actor_id VARCHAR(128)'],
  ['v005_verdicts_via', 'ALTER TABLE verdicts ADD COLUMN via VARCHAR(16)'],
  ['v006_decisions_approved_by', 'ALTER TABLE validator_decisions ADD COLUMN approved_by VARCHAR(128)'],
  ['v007_decisions_score', 'ALTER TABLE validator_decisions ADD COLUMN score INT'],
  ['v008_verdicts_created_idx', 'CREATE INDEX idx_verdicts_created ON verdicts (created_at)'],
  ['v009_decisions_created_idx', 'CREATE INDEX idx_decisions_created ON validator_decisions (created_at)'],
  // Per-project clearance settings. scope is '*' (default for all projects) or a project key.
  ['v010_clearance_settings', `CREATE TABLE IF NOT EXISTS clearance_settings (
       scope VARCHAR(16) NOT NULL PRIMARY KEY,
       reach INT NOT NULL,
       guard_hops INT NOT NULL,
       deny_types VARCHAR(128) NOT NULL,
       updated_by VARCHAR(128),
       updated_at_ms BIGINT NOT NULL
     )`],
  // Kill switch: every pause and resume, with who and when. An agent's state is its latest event.
  ['v011_agent_pause_events', `CREATE TABLE IF NOT EXISTS agent_pause_events (
       id BIGINT AUTO_INCREMENT PRIMARY KEY,
       account_id VARCHAR(128) NOT NULL,
       action VARCHAR(8) NOT NULL,
       by_account VARCHAR(128),
       at_ms BIGINT NOT NULL,
       INDEX idx_pause_account (account_id, at_ms)
     )`],
  // Collision radar, daily budget, hub cap and delegation (lanes.js, budget.js, settings.js, delegation.js).
  // Per-project hub cap and daily budget; NULL means the built-in value.
  ['v012_settings_hub_cap', 'ALTER TABLE clearance_settings ADD COLUMN hub_cap TINYINT'],
  ['v013_settings_service_budget', 'ALTER TABLE clearance_settings ADD COLUMN max_service_changes INT'],
  ['v014_settings_high_risk_budget', 'ALTER TABLE clearance_settings ADD COLUMN max_high_risk INT'],
  // The lane nodes of a cached agent verdict (JSON [{ id, type }]) and its handoff sentence, for the validator.
  ['v015_agent_verdicts_nodes', 'ALTER TABLE agent_verdicts ADD COLUMN lane_nodes TEXT'],
  ['v016_agent_verdicts_handoff', 'ALTER TABLE agent_verdicts ADD COLUMN handoff TEXT'],
  // The delegation chain of a check (JSON [{ itemKey, accountId }], the delegate first), or NULL.
  ['v017_verdicts_chain', 'ALTER TABLE verdicts ADD COLUMN chain TEXT'],
  // Lane registry: one row per agent claim on a work item's part of the graph. Open while released_at_ms is NULL
  // and expires_at_ms is in the future.
  ['v018_lanes', `CREATE TABLE IF NOT EXISTS lanes (
       id BIGINT AUTO_INCREMENT PRIMARY KEY,
       issue_key VARCHAR(64) NOT NULL,
       agent_id VARCHAR(128) NOT NULL,
       nodes TEXT NOT NULL,
       shared TINYINT NOT NULL DEFAULT 0,
       via VARCHAR(16),
       collided TEXT,
       opened_at_ms BIGINT NOT NULL,
       expires_at_ms BIGINT NOT NULL,
       released_at_ms BIGINT,
       released_why VARCHAR(16),
       INDEX idx_lanes_open (released_at_ms, expires_at_ms),
       INDEX idx_lanes_issue (issue_key)
     )`],
  // Lane history for the activity page: opened, collision, released.
  ['v019_lane_events', `CREATE TABLE IF NOT EXISTS lane_events (
       id BIGINT AUTO_INCREMENT PRIMARY KEY,
       issue_key VARCHAR(64) NOT NULL,
       agent_id VARCHAR(128) NOT NULL,
       kind VARCHAR(16) NOT NULL,
       other_issue VARCHAR(64),
       other_agent VARCHAR(128),
       shared TEXT,
       via VARCHAR(16),
       at_ms BIGINT NOT NULL,
       INDEX idx_lane_events_at (at_ms)
     )`],
  // Daily blast budget: one row per allowed or overridden agent change (work item) per UTC day.
  ['v020_agent_changes', `CREATE TABLE IF NOT EXISTS agent_changes (
       id BIGINT AUTO_INCREMENT PRIMARY KEY,
       issue_key VARCHAR(64) NOT NULL,
       agent_id VARCHAR(128) NOT NULL,
       day CHAR(10) NOT NULL,
       services TEXT NOT NULL,
       high_risk INT NOT NULL,
       at_ms BIGINT NOT NULL,
       INDEX idx_agent_changes_day (day, agent_id)
     )`],
  // Approvals: a person's approval of an AI agent's work item, written only by the panel's approval resolver (a
  // signed-in person, accountType atlassian). agent_id is the AI agent the approval is for (the app account the item
  // was assigned to when the person approved), or '*' when no AI agent held it (any agent, until it is reassigned).
  // The workflow validator honours an approval only if it is not revoked, matches the agent, and is newer than the
  // item's last assignee change. The ouch-approved label is only a visible mirror of it.
  ['v021_approvals', `CREATE TABLE IF NOT EXISTS approvals (
       id BIGINT AUTO_INCREMENT PRIMARY KEY,
       issue_key VARCHAR(64) NOT NULL,
       agent_id VARCHAR(128) NOT NULL,
       approved_by VARCHAR(128) NOT NULL,
       at_ms BIGINT NOT NULL,
       revoked_at_ms BIGINT,
       revoked_by VARCHAR(128),
       INDEX idx_approvals_issue (issue_key, at_ms)
     )`],
  // A cached agent verdict is reused only for the same inputs: a hash of the resolved settings, the clearance
  // anchors and the delegation chain (validator.verdictInputs).
  ['v022_agent_verdicts_inputs', 'ALTER TABLE agent_verdicts ADD COLUMN inputs_hash VARCHAR(64)'],
  // The person who clicked the panel's "try an AI agent move" (panelActions.tryAgentMove), on its decision row.
  ['v023_decisions_simulated_by', 'ALTER TABLE validator_decisions ADD COLUMN simulated_by VARCHAR(128)'],
  // Admin lists of app accounts (activity page): kind 'agent' (an AI agent, checked as one even with nothing
  // assigned) or 'not-agent' (Jira Automation, an integration: its moves fall back to the assignee rule).
  ['v024_app_accounts', `CREATE TABLE IF NOT EXISTS app_accounts (
       account_id VARCHAR(128) NOT NULL PRIMARY KEY,
       kind VARCHAR(16) NOT NULL,
       updated_by VARCHAR(128),
       updated_at_ms BIGINT NOT NULL
     )`],
  // How the validator judged the account moving the item ('mover:assignee', 'mover:automation-fallback', ...).
  ['v025_decisions_mover', 'ALTER TABLE validator_decisions ADD COLUMN mover VARCHAR(32)'],
  // Whether a cached agent verdict had a clearance breach (the validator refuses those even on warn).
  ['v026_agent_verdicts_breach', 'ALTER TABLE agent_verdicts ADD COLUMN breach TINYINT'],
  // Reviewer picks (teamwork.js pickCache) by account id only: no display names or team names in Forge SQL. Names
  // are read from the graph when the pick is used. Replaces reviewer_picks (teamwork.js v027_reviewer_picks, which
  // stored names); index.js no longer creates that table.
  ['v027_reviewer_accounts', `CREATE TABLE IF NOT EXISTS reviewer_accounts (
       issue_key VARCHAR(32) NOT NULL,
       reach_hash VARCHAR(32) NOT NULL,
       source VARCHAR(16) NOT NULL,
       account_id VARCHAR(128),
       at_ms BIGINT NOT NULL,
       PRIMARY KEY (issue_key, reach_hash)
     )`],
  // Removes the old cache with display names and team names on sites that had it (a cache: nothing is lost).
  ['v028_drop_reviewer_picks', 'DROP TABLE IF EXISTS reviewer_picks'],
  // The assignment trigger's agent comment, once per assignment: the walker inserts the key before it posts, so a
  // redelivered event (async events are at least once) finds the key and posts nothing.
  ['v029_comment_keys', `CREATE TABLE IF NOT EXISTS comment_keys (
       dedupe_key VARCHAR(255) NOT NULL PRIMARY KEY,
       issue_key VARCHAR(64) NOT NULL,
       at_ms BIGINT NOT NULL
     )`],
  // Observe-only per scope: 0 records what the workflow guard would have stopped and lets the move through. NULL
  // (rows saved before) enforces.
  ['v030_settings_enforce', 'ALTER TABLE clearance_settings ADD COLUMN enforce TINYINT'],
  // The protected items (decision, customer, incident, goal) the item reached, as JSON keys (assessment.protectedReach),
  // and which walk saved the row: 'assign' (the assignment walk: the agent's snapshot for the tamper rule) or
  // 'validator'. NULL in rows saved before: no snapshot (the validator's changelog fallback).
  ['v031_agent_verdicts_reach', 'ALTER TABLE agent_verdicts ADD COLUMN reach TEXT'],
  ['v032_agent_verdicts_via', 'ALTER TABLE agent_verdicts ADD COLUMN via VARCHAR(16)'],
  // The assignment snapshot lookup (index.js assignmentSnapshot): issue, agent, via 'assign', newest first.
  ['v033_agent_verdicts_via_index', 'CREATE INDEX idx_agent_verdicts_via ON agent_verdicts (issue_key, actor_id, via, at_ms)'],
  // Personal data reporting runs (privacy.js): one row per UTC day a weekly run started, so a duplicate trigger
  // invocation does not report the same accounts twice. Counts only: no account ids.
  ['v034_privacy_runs', `CREATE TABLE IF NOT EXISTS privacy_runs (
       run_day CHAR(10) NOT NULL PRIMARY KEY,
       started_at_ms BIGINT NOT NULL,
       finished_at_ms BIGINT,
       reported INT,
       closed INT,
       status VARCHAR(16) NOT NULL
     )`],
];

/** The errors a DDL statement gives when what it adds is already there (MySQL / TiDB 1060 and 1061). */
const ALREADY_APPLIED = /ER_DUP_FIELDNAME|ER_DUP_KEYNAME|Duplicate column|Duplicate key name|\b106[01]\b/i;
export function alreadyApplied(error) {
  const parts = [];
  for (let e = error, i = 0; e && i < 4; e = e.cause, i++) {
    parts.push(e.message, e.code, e.sqlMessage);
    try { parts.push(JSON.stringify(e.context ?? null)); } catch { /* ignore */ }
  }
  return ALREADY_APPLIED.test(parts.filter(Boolean).join(' '));
}

const SCHEMA_TABLE = 'CREATE TABLE IF NOT EXISTS __migrations (id BIGINT PRIMARY KEY AUTO_INCREMENT, name VARCHAR(255) NOT NULL, migratedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP);';

/**
 * Runs the migrations not yet recorded, in order, on a @forge/sql client ({ executeDDL(q), prepare(q).bindParams(...).execute() }).
 * A statement that fails because its column or index already exists (another instance ran it first) counts as
 * applied and is recorded. Any other failure stops the run (the next call tries again). Returns the names run.
 */
export async function runMigrations(client, list = MIGRATIONS, { log = () => {} } = {}) {
  await client.executeDDL(SCHEMA_TABLE);
  const done = new Set(((await client.executeDDL('SELECT name FROM __migrations;')).rows || []).map((r) => r.name));
  const ran = [];
  for (const [name, statement] of list) {
    if (done.has(name)) continue;
    try {
      await client.executeDDL(statement);
    } catch (e) {
      if (!alreadyApplied(e)) throw Object.assign(new Error(`migration ${name} failed: ${e.message}`), { cause: e });
      log(`migration ${name} was already applied (${e.message}); recorded`);
    }
    // Two instances may both record a name: harmless, the list is read as a set.
    await client.prepare('INSERT INTO __migrations (name) VALUES (?);').bindParams(name).execute();
    done.add(name);
    ran.push(name);
  }
  return ran;
}

/**
 * One in-flight run per function instance: concurrent callers share the same promise; a failed run is forgotten,
 * so the next call tries again. (migrating ??= run().catch(e => { migrating = null; throw e; }))
 */
export function once(run) {
  let migrating = null;
  let ok = false;
  return () => {
    if (ok) return Promise.resolve();
    migrating ??= run().then(() => { ok = true; }, (e) => { migrating = null; throw e; });
    return migrating;
  };
}
