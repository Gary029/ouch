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
/** The scope name of the default for all projects. */
export const DEFAULT_SCOPE = '*';

/** Built-in defaults: identical to graphSource.defaultClearance. */
export const BUILT_IN = Object.freeze({ reach: 1, guardHops: 2, denyTypes: Object.freeze([...PROTECTABLE_TYPES]) });
/** Used when the saved settings cannot be read: the tightest values, so a storage fault never widens a clearance. */
export const STRICTEST = Object.freeze({ reach: 0, guardHops: 4, denyTypes: Object.freeze([...PROTECTABLE_TYPES]) });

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
 * Checks settings sent from the admin page. Returns { reach, guardHops, denyTypes } (types in a fixed order,
 * no duplicates) or throws with a message that can be shown to the admin.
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
  return { reach, guardHops, denyTypes: PROTECTABLE_TYPES.filter((t) => input.denyTypes.includes(t)) };
}

const list = (types) => (types.length ? `protects ${types.join(', ')}` : 'protects no item types');
const values = (s) => `reach ${s.reach}, guard ${s.guardHops} ${s.guardHops === 1 ? 'hop' : 'hops'}, ${list(s.denyTypes)}`;

/**
 * Which settings apply, in one line, for the clearance block of every verdict:
 *   "project PAY settings: reach 1, guard 2 hops, protects decision, customer"
 */
export function describeSettings(s) {
  switch (s.scope) {
    case 'project': return `project ${s.projectKey} settings: ${values(s)}`;
    case 'default': return `default settings for all projects${s.projectKey ? ` (${s.projectKey} has none of its own)` : ''}: ${values(s)}`;
    case 'unreadable': return `settings could not be read, so the strictest apply: ${values(s)}`;
    default: return `built-in settings: ${values(s)}`;
  }
}

function resolved(scope, projectKey, v) {
  const s = { scope, projectKey, reach: v.reach, guardHops: v.guardHops, denyTypes: [...v.denyTypes] };
  return { ...s, text: describeSettings(s) };
}

/** Built-in settings for a project, as a resolved settings object. */
export const builtInFor = (projectKey = null) => resolved('built-in', projectKey, BUILT_IN);

/**
 * A settings reader for one invocation. `store.get(scope)` returns saved { reach, guardHops, denyTypes } or null.
 * Each scope is read at most once per reader (cache per invocation), so a check that resolves settings in several
 * places costs one or two reads. A saved value that no longer validates is ignored (treated as not saved).
 * A store that throws gives the strictest settings (fail closed), never wider ones.
 */
export function settingsReader(store, { log = () => {} } = {}) {
  const cache = new Map();
  const read = (scope) => {
    if (!cache.has(scope)) {
      cache.set(scope, Promise.resolve().then(() => store.get(scope)).then((v) => {
        if (v == null) return null;
        try { return validateSettings(v); } catch (e) { log(`saved settings for ${scope} ignored: ${e.message}`); return null; }
      }));
    }
    return cache.get(scope);
  };
  return async function settingsFor(projectKey) {
    let key = null;
    try { key = projectKey ? validProjectKey(projectKey) : null; } catch { key = null; }
    try {
      const own = key ? await read(key) : null;
      if (own) return resolved('project', key, own);
      const def = await read(DEFAULT_SCOPE);
      if (def) return resolved('default', key, def);
      return builtInFor(key);
    } catch (e) {
      log(`settings could not be read: ${e.message}`);
      return resolved('unreadable', key, STRICTEST);
    }
  };
}

/** The engine's clearance fields from resolved settings. */
export const clearanceFields = (s) => ({ reach: s.reach, guardHops: s.guardHops, denyTypes: [...s.denyTypes] });
