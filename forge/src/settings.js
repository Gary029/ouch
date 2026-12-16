// Per-project clearance settings for AI agents: how far an agent may reach from its task, how close a protected
// item may sit before a change leaves the clearance, and which item types are protected. No Forge imports: the
// store is injected (index.js backs it with Forge SQL), so tests run it in memory.
//
// Resolution for a work item's project: the project's own settings, else the saved default for all projects,
// else the built-in defaults (the same as graphSource.defaultClearance, so the demo numbers never move).

/** Item types an admin can protect. */
export const PROTECTABLE_TYPES = ['decision', 'customer', 'incident', 'goal'];
export const REACH_RANGE = [0, 3];
export const GUARD_RANGE = [1, 4];
/** Daily blast budget: most agent changes (distinct work items) touching one service per day; 0 means no limit. */
export const SERVICE_BUDGET_RANGE = [0, 100];
/** Daily blast budget: most high-risk items (customer, incident, decision, goal) one agent's changes may reach per day; 0 means no limit. */
export const HIGH_RISK_BUDGET_RANGE = [0, 500];
/** The scope name of the default for all projects. */
export const DEFAULT_SCOPE = '*';

/**
 * Built-in defaults: the clearance is identical to graphSource.defaultClearance, the hub cap is off (engine v2,
 * so the demo numbers never move) and the daily budget is 5 agent changes per service and 20 high-risk items per agent.
 */
export const BUILT_IN = Object.freeze({
  reach: 1, guardHops: 2, denyTypes: Object.freeze([...PROTECTABLE_TYPES]), hubCap: false, maxServiceChanges: 5, maxHighRisk: 20, enforce: true,
});
/**
 * The admin page offers reach and guard distance as one choice, "Scope" (validateSettings still takes any values in
 * range, so rows saved with other values keep working and show as Custom):
 *   tight     reach 0, guard 3: an agent may change only the work items it was given; a protected item (decision,
 *             customer, incident, goal) up to 3 hops away puts a change outside its scope.
 *   standard  reach 1, guard 2: the built-in defaults (BUILT_IN), so the demo numbers never move. The work items it
 *             was given and their direct links; a protected item up to 2 hops away puts a change outside its scope.
 *   wide      reach 2, guard 1: up to 2 hops from its work items; only a protected item directly linked to the change
 *             puts it outside its scope.
 */
export const SCOPE_PRESETS = Object.freeze({
  tight: Object.freeze({ reach: 0, guardHops: 3 }),
  standard: Object.freeze({ reach: 1, guardHops: 2 }),
  wide: Object.freeze({ reach: 2, guardHops: 1 }),
});
/** 'tight' | 'standard' | 'wide' for settings that match a preset, else 'custom'. */
export function scopeOf(s) {
  const hit = Object.entries(SCOPE_PRESETS).find(([, p]) => p.reach === s?.reach && p.guardHops === s?.guardHops);
  return hit ? hit[0] : 'custom';
}

/**
 * Used when the saved settings cannot be read: the tightest values, so a storage fault never widens a clearance
 * or a budget. The hub cap is off: it only ever lowers a score. The guard enforces (never observe-only).
 */
export const STRICTEST = Object.freeze({
  reach: 0, guardHops: 4, denyTypes: Object.freeze([...PROTECTABLE_TYPES]), hubCap: false, maxServiceChanges: 1, maxHighRisk: 1, enforce: true,
});

// Jira project keys: a capital letter, then capitals, digits or underscores, 2 to 10 characters in all.
const PROJECT_RE = /^[A-Z][A-Z0-9_]{1,9}$/;

/** A Jira project key, upper-cased, or an error. */
export function validProjectKey(k) {
  const key = String(k ?? '').trim().toUpperCase();
  if (!PROJECT_RE.test(key)) throw new Error('Not a valid Jira project key');
  return key;
}

/** A settings scope: '*' (default for all projects) or a project key. */
export function validScope(s) {
  const v = String(s ?? '').trim();
  return v === DEFAULT_SCOPE ? DEFAULT_SCOPE : validProjectKey(v);
}

/** The project part of a work item key (PAY-12 -> PAY), or null. */
export function projectOf(issueKey) {
  const m = /^([A-Z][A-Z0-9_]{0,9})-\d+$/.exec(String(issueKey ?? '').trim().toUpperCase());
  return m ? m[1] : null;
}

function intIn(v, [lo, hi], name) {
  // Only real integers: "1.5", "", true, "2abc" are refused rather than coerced.
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`${name} must be a whole number from ${lo} to ${hi}`);
  return n;
}

/**
 * Checks settings sent from the admin page. Returns { reach, guardHops, denyTypes, hubCap, maxServiceChanges,
 * maxHighRisk, enforce } (types in a fixed order, no duplicates) or throws with a message that can be shown to the
 * admin. hubCap, maxServiceChanges, maxHighRisk and enforce are optional (pages and rows saved before they existed):
 * a missing one takes its built-in value. A value that is present must be valid; nothing is coerced.
 *   enforce  true (default): the workflow guard holds an AI agent's unsafe move. false: observe-only, the guard
 *            records what it would have stopped (decision 'would-block') and lets the move through.
 */
export function validateSettings(input = {}) {
  if (!input || typeof input !== 'object') throw new Error('Settings are missing');
  const reach = intIn(input.reach, REACH_RANGE, 'Reach');
  const guardHops = intIn(input.guardHops, GUARD_RANGE, 'Guard distance');
  if (!Array.isArray(input.denyTypes)) throw new Error('Protected types must be a list');
  if (input.denyTypes.length > PROTECTABLE_TYPES.length * 2) throw new Error('Too many protected types');
  for (const t of input.denyTypes) {
    if (!PROTECTABLE_TYPES.includes(t)) throw new Error(`Unknown item type: ${String(t).slice(0, 20)}`);
  }
  const hubCap = input.hubCap == null ? BUILT_IN.hubCap : input.hubCap;
  if (typeof hubCap !== 'boolean') throw new Error('Hub cap must be on or off');
  const maxServiceChanges = input.maxServiceChanges == null ? BUILT_IN.maxServiceChanges : intIn(input.maxServiceChanges, SERVICE_BUDGET_RANGE, 'Agent changes per service per day');
  const maxHighRisk = input.maxHighRisk == null ? BUILT_IN.maxHighRisk : intIn(input.maxHighRisk, HIGH_RISK_BUDGET_RANGE, 'High-risk items per agent per day');
  const enforce = input.enforce == null ? BUILT_IN.enforce : input.enforce;
  if (typeof enforce !== 'boolean') throw new Error('Enforce must be on or off');
  return { reach, guardHops, denyTypes: PROTECTABLE_TYPES.filter((t) => input.denyTypes.includes(t)), hubCap, maxServiceChanges, maxHighRisk, enforce };
}

const list = (types) => (types.length ? `protects ${types.join(', ')}` : 'protects no item types');
const values = (s) => `reach ${s.reach}, guard ${s.guardHops} ${s.guardHops === 1 ? 'hop' : 'hops'}, ${list(s.denyTypes)}${s.hubCap ? ', big components count less' : ''}${s.enforce === false ? ', observe only (agent moves are not stopped)' : ''}`;

/**
 * Which settings apply, in one line, for the clearance block of every verdict:
 *   "project PAY settings: reach 1, guard 2 hops, protects decision, customer"
 */
export function describeSettings(s) {
  switch (s.scope) {
    case 'project': return `project ${s.projectKey} settings: ${values(s)}`;
    case 'default': return `default settings for all projects${s.projectKey ? ` (${s.projectKey} has none of its own)` : ''}: ${values(s)}`;
    case 'unreadable': return `settings could not be read, so the strictest apply: ${values(s)}`;
    case 'invalid': return `saved settings are not valid, so the strictest apply: ${values(s)}`;
    default: return `built-in settings: ${values(s)}`;
  }
}

function resolved(scope, projectKey, v) {
  const s = {
    scope, projectKey, reach: v.reach, guardHops: v.guardHops, denyTypes: [...v.denyTypes],
    hubCap: v.hubCap === true, maxServiceChanges: v.maxServiceChanges ?? BUILT_IN.maxServiceChanges, maxHighRisk: v.maxHighRisk ?? BUILT_IN.maxHighRisk,
    enforce: v.enforce !== false,
  };
  return { ...s, text: describeSettings(s) };
}

/** Built-in settings for a project, as a resolved settings object. */
export const builtInFor = (projectKey = null) => resolved('built-in', projectKey, BUILT_IN);

/**
 * A settings reader for one invocation. `store.get(scope)` returns saved { reach, guardHops, denyTypes } or null.
 * Each scope is read at most once per reader (cache per invocation), so a check that resolves settings in several
 * places costs one or two reads. A saved value that no longer validates gives the strictest settings (scope
 * 'invalid'), never the default or built-in ones. A store that throws gives the strictest settings (fail closed).
 */
const INVALID = Symbol('invalid settings');
export function settingsReader(store, { log = () => {} } = {}) {
  const cache = new Map();
  const read = (scope) => {
    if (!cache.has(scope)) {
      cache.set(scope, Promise.resolve().then(() => store.get(scope)).then((v) => {
        if (v == null) return null;
        try { return validateSettings(v); } catch (e) { log(`saved settings for ${scope} are not valid (${e.message}); the strictest apply`); return INVALID; }
      }));
    }
    return cache.get(scope);
  };
  return async function settingsFor(projectKey) {
    let key = null;
    try { key = projectKey ? validProjectKey(projectKey) : null; } catch { key = null; }
    try {
      const own = key ? await read(key) : null;
      if (own === INVALID) return resolved('invalid', key, STRICTEST);
      if (own) return resolved('project', key, own);
      const def = await read(DEFAULT_SCOPE);
      if (def === INVALID) return resolved('invalid', key, STRICTEST);
      if (def) return resolved('default', key, def);
      return builtInFor(key);
    } catch (e) {
      log(`settings could not be read: ${e.message}`);
      return resolved('unreadable', key, STRICTEST);
    }
  };
}

/** The daily blast budget from resolved settings (0 = no limit). */
export const budgetFields = (s) => ({ maxServiceChanges: s?.maxServiceChanges ?? BUILT_IN.maxServiceChanges, maxHighRisk: s?.maxHighRisk ?? BUILT_IN.maxHighRisk });

/** Whether the workflow guard holds an AI agent's unsafe move (false: observe-only). Anything but an explicit false enforces. */
export const enforces = (s) => s?.enforce !== false;

/** The engine's clearance fields from resolved settings. */
export const clearanceFields = (s) => ({ reach: s.reach, guardHops: s.guardHops, denyTypes: [...s.denyTypes] });
