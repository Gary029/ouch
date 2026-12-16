// Forge SQL migrations, in order. index.js enqueues them on @forge/sql's migrationRunner, which records the name
// of every migration it has run and skips it next time, so running the list again is a no-op. Rules: append only;
// never edit or reorder a deployed entry; one statement per entry; a CREATE TABLE says IF NOT EXISTS.
// No Forge imports, so tests can check these rules (test/multiagent.test.js).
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
];
