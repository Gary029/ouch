// Builds Ouch's graph from a live Jira site, starting at one work item.
// `jira(path)` is injected: in Forge it wraps api.asApp().requestJira, in tests it reads fixtures.
//
// Conventions (written by the seed, and usable by any team):
//   label ouch-type-<type>    node type: decision, incident, customer, goal, service, code (default: work)
//   issue links               edges between work items
//   property "ouch"           { version } on decisions,
//                             { builtOn: { key, version } } on items planned against a decision,
//                             { path: [keys] } on incidents (the path that broke),
//                             { people: [{ id, label, type }] } contributors not on the site (demo only)
//   assignee                  a person, or an agent when the account type is "app"
import { Graph } from './engine/index.js';

const TYPES = new Set(['decision', 'incident', 'customer', 'goal', 'service', 'code', 'page']);
const FIELDS = 'summary,labels,issuelinks,assignee,parent,subtasks,status,issuetype';

export function typeOf(issue) {
  for (const l of issue.fields.labels || []) {
    const m = /^ouch-type-(\w+)$/.exec(l);
    if (m && TYPES.has(m[1])) return m[1];
  }
  return 'work';
}

async function getIssue(jira, key) {
  const issue = await jira(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=${FIELDS}&properties=ouch`);
  return issue;
}

/**
 * Breadth-first over issue links, parents and subtasks, up to maxDepth link hops and maxIssues issues.
 * Returns { graph, incidents, issues } ready for engine.assess().
 */
export async function buildGraph(jira, rootKey, { maxDepth = 6, maxIssues = 80 } = {}) {
  const issues = new Map();
  let frontier = [rootKey];
  for (let depth = 0; depth <= maxDepth && frontier.length && issues.size < maxIssues; depth++) {
    const batch = frontier.filter((k) => !issues.has(k)).slice(0, maxIssues - issues.size);
    const fetched = await Promise.all(batch.map((k) => getIssue(jira, k).catch((e) => { if (e?.name === 'NEEDS_AUTHENTICATION_ERR') throw e; return null; })));
    const next = new Set();
    for (const iss of fetched) {
      if (!iss) continue;
      issues.set(iss.key, iss);
      for (const k of linkedKeys(iss)) if (!issues.has(k)) next.add(k);
    }
    frontier = [...next];
  }

  const g = new Graph();
  const incidents = [];
  const seenEdge = new Set();
  const edge = (from, to, type, attrs) => {
    const k = from < to ? `${from}|${to}|${type}` : `${to}|${from}|${type}`;
    if (seenEdge.has(k) || !g.nodes.has(from) || !g.nodes.has(to)) return;
    seenEdge.add(k);
    g.addEdge({ from, to, type, attrs });
  };

  for (const iss of issues.values()) {
    const props = iss.properties?.ouch || {};
    g.addNode({ id: iss.key, type: typeOf(iss), label: `${iss.key} ${iss.fields.summary}`, attrs: { version: props.version, status: iss.fields.status?.name } });
  }
  const actor = (id, label, type) => {
    if (!g.nodes.has(id)) g.addNode({ id, type, label });
    return id;
  };
  for (const iss of issues.values()) {
    const f = iss.fields;
    const props = iss.properties?.ouch || {};
    for (const k of linkedKeys(iss)) if (issues.has(k)) edge(iss.key, k, 'linked');
    if (f.assignee) {
      const kind = f.assignee.accountType === 'app' ? 'agent' : 'person';
      edge(iss.key, actor(`user:${f.assignee.accountId}`, f.assignee.displayName, kind), 'worked_on');
    }
    for (const p of props.people || []) edge(iss.key, actor(`demo:${p.id}`, p.label, p.type || 'person'), p.type === 'team' ? 'member_of' : 'worked_on');
    if (props.builtOn && issues.has(props.builtOn.key)) {
      // built_on replaces a plain link between the same two items
      seenEdge.delete(pairKey(iss.key, props.builtOn.key, 'linked'));
      g.edges = g.edges.filter((e) => !(e.type === 'linked' && pairKey(e.from, e.to, 'linked') === pairKey(iss.key, props.builtOn.key, 'linked')));
      rebuildAdjacency(g);
      edge(iss.key, props.builtOn.key, 'built_on', { version: props.builtOn.version });
    }
    if (Array.isArray(props.path) && props.path.length > 1) incidents.push({ id: iss.key, label: `${iss.key} ${f.summary}`, path: props.path });
  }
  // demo people who belong to a team: link people that share the same team entry
  return { graph: g, incidents, issues: [...issues.keys()] };
}

function linkedKeys(iss) {
  const f = iss.fields;
  const out = [];
  for (const l of f.issuelinks || []) out.push((l.outwardIssue || l.inwardIssue)?.key);
  if (f.parent) out.push(f.parent.key);
  for (const s of f.subtasks || []) out.push(s.key);
  const props = iss.properties?.ouch || {};
  if (props.builtOn?.key) out.push(props.builtOn.key);
  return out.filter(Boolean);
}

const pairKey = (a, b, t) => (a < b ? `${a}|${b}|${t}` : `${b}|${a}|${t}`);

function rebuildAdjacency(g) {
  for (const id of g.adj.keys()) g.adj.set(id, []);
  for (const e of g.edges) {
    g.adj.get(e.from).push({ id: e.to, edge: e });
    g.adj.get(e.to).push({ id: e.from, edge: e });
  }
}

/** Agent clearance used when none is configured: the assigned item and its direct neighbours. */
export const defaultClearance = (issueKey) => ({
  anchors: [issueKey], reach: 1, denyTypes: ['decision', 'customer', 'incident', 'goal'], guardHops: 2,
});

const KEY_RE = /^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$/;
/** A Jira work item key, upper-cased, or an error. */
export function validKey(k) {
  const key = String(k ?? '').trim().toUpperCase();
  if (!KEY_RE.test(key)) throw new Error('Not a valid Jira work item key');
  return key;
}

// Atlassian account ids look like "557058:0d1e...", "712020:..." or 24 hex digits. Only letters, digits,
// ':', '_' and '-' are accepted, so an id can never close the quoted JQL string it is placed in.
const ACCOUNT_RE = /^[A-Za-z0-9:_-]{1,128}$/;
export function validAccountId(id) {
  const s = String(id ?? '');
  if (!ACCOUNT_RE.test(s)) throw new Error('Not a valid Atlassian account id');
  return s;
}

/** Most open work items an agent's clearance is anchored on. */
export const ASSIGNMENT_LIMIT = 20;

const listKeys = (keys) => (keys.length > 5 ? `${keys.slice(0, 5).join(', ')} and ${keys.length - 5} more` : keys.join(', '));

/** Clearance with no anchors: nothing is inside it, so every change an agent makes is outside clearance. */
export function noAssignment(source, note = 'no assignment found, so every change is outside clearance', extra = {}, settings = null) {
  return { ...withSettings(defaultClearance(null), settings), anchors: [], basis: { source, note, failClosed: true, ...extra } };
}

/** defaultClearance with reach, guardHops and denyTypes replaced by resolved settings (settings.js), if given. */
function withSettings(base, settings) {
  if (!settings) return base;
  return { ...base, reach: settings.reach, guardHops: settings.guardHops, denyTypes: [...settings.denyTypes] };
}

/**
 * An agent's clearance, anchored on the work it was really given (not on the item being checked):
 *   taskKey         the work item the agent says it was asked to do (MCP and Rovo). Anchors = that item,
 *                   if the caller can open it; otherwise fail closed.
 *   agentAccountId  the agent's account (assignment trigger). Anchors = its open assigned work items.
 *   neither         the open work items assigned to the calling user (currentUser(): an MCP client or
 *                   Rovo acts as that user). Read with a user client, this is the caller.
 *   include         keys known to be assigned already (the item just assigned, which the search index
 *                   may not show yet).
 *   settings        resolved clearance settings for the project (settings.js); reach, denyTypes and guardHops
 *                   are taken from them. Without settings they are those of defaultClearance.
 * With no assignment found, the anchors
 * are empty and every change is outside clearance (fail closed). `basis` says which rule applied.
 * `jira(path, opts)` is the same injected client buildGraph takes.
 */
export async function agentClearance(jira, { agentAccountId, taskKey, include = [], limit = ASSIGNMENT_LIMIT, settings = null } = {}) {
  const base = withSettings(defaultClearance(null), settings);
  if (taskKey != null && String(taskKey).trim() !== '') {
    const key = validKey(taskKey);
    const visible = await jira(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary`).then(() => true, () => false);
    if (!visible) return noAssignment('task', `task ${key} was not found or cannot be opened, so every change is outside clearance`, { taskKey: key }, settings);
    return { ...base, anchors: [key], basis: { source: 'task', taskKey: key, note: `clearance anchored on ${key}, the work item the agent says it was asked to do` } };
  }
  const who = agentAccountId != null && agentAccountId !== '' ? validAccountId(agentAccountId) : null;
  const source = who ? 'assignee' : 'caller';
  const cap = Math.min(Math.max(1, Math.trunc(Number(limit)) || ASSIGNMENT_LIMIT), 50);
  const jql = `assignee = ${who ? `"${who}"` : 'currentUser()'} AND statusCategory != Done ORDER BY updated DESC`;
  let found;
  try {
    const res = await jira('/rest/api/3/search/jql', { method: 'POST', body: { jql, fields: ['summary'], maxResults: cap } });
    found = (res.issues || []).map((i) => i.key).filter((k) => KEY_RE.test(String(k)));
  } catch {
    return noAssignment(source, 'the assignment could not be read, so every change is outside clearance', who ? { accountId: who } : {}, settings);
  }
  const anchors = [...new Set([...[].concat(include).map(validKey), ...found])].slice(0, cap);
  if (!anchors.length) return noAssignment(source, undefined, who ? { accountId: who } : {}, settings);
  const whose = who ? 'the agent' : 'the calling user (the agent acts as that user)';
  return { ...base, anchors, basis: { source, ...(who ? { accountId: who } : {}), note: `clearance anchored on ${listKeys(anchors)}, assigned to ${whose}` } };
}

/** Labelled site: code and services carry impact. Unlabelled site (no code or service nodes): work items do too. */
export function conduitsFor(graph) {
  const labelled = [...graph.nodes.values()].some((n) => n.type === 'code' || n.type === 'service');
  return labelled ? ['code', 'service'] : ['code', 'service', 'work'];
}
