// Builds Ouch's graph from a live Jira site, starting at one work item.
// `jira(path)` is injected: in Forge it wraps api.asApp().requestJira, in tests it reads fixtures.
//
// Conventions (written by the seed, and usable by any team):
//   label ouch-type-<type>    node type: decision, incident, customer, goal, service, code (default: work)
//   issue links               edges between work items, typed and directed by linkEdge() (see LINK_TABLE)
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
 * signal: { aborted } (an AbortSignal or a plain flag): checked before every batch, so a caller that gave up (the
 * workflow validator's deadline) stops the walk issuing requests. Throws an error with aborted: true.
 * Returns { graph, incidents, issues, partial, truncated } ready for engine.assess(): partial when an item read
 * failed (it is left out), truncated when maxIssues stopped the walk with items still to load within maxDepth.
 * Either way an item missing from the graph may still be linked (the tamper rule re-checks before holding).
 */
export async function buildGraph(jira, rootKey, { maxDepth = 6, maxIssues = 80, signal = null } = {}) {
  const issues = new Map();
  let frontier = [rootKey];
  let partial = false;
  let truncated = false;
  for (let depth = 0; depth <= maxDepth && frontier.length; depth++) {
    if (signal?.aborted) throw Object.assign(new Error('the graph walk was cancelled'), { aborted: true });
    const todo = frontier.filter((k) => !issues.has(k));
    if (issues.size >= maxIssues) { if (todo.length) truncated = true; break; }
    const batch = todo.slice(0, maxIssues - issues.size);
    if (batch.length < todo.length) truncated = true;
    const fetched = await Promise.all(batch.map((k) => getIssue(jira, k).catch((e) => { if (e?.name === 'NEEDS_AUTHENTICATION_ERR') throw e; return null; })));
    const next = new Set();
    for (const iss of fetched) {
      if (!iss) { partial = true; continue; }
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
    g.addNode({ id: iss.key, type: typeOf(iss), label: `${iss.key} ${iss.fields.summary}`, attrs: { version: props.version, status: iss.fields.status?.name, ...(iss.id ? { issueId: String(iss.id) } : {}) } });
  }
  const actor = (id, label, type) => {
    if (!g.nodes.has(id)) g.addNode({ id, type, label });
    return id;
  };
  for (const iss of issues.values()) {
    const f = iss.fields;
    const props = iss.properties?.ouch || {};
    for (const l of f.issuelinks || []) {
      const e = linkEdge(iss.key, l);
      if (e && issues.has(e.from) && issues.has(e.to)) edge(e.from, e.to, e.type);
    }
    for (const k of structuralKeys(iss)) if (issues.has(k)) edge(iss.key, k, 'linked');
    if (f.assignee) {
      const kind = f.assignee.accountType === 'app' ? 'agent' : 'person';
      edge(iss.key, actor(`user:${f.assignee.accountId}`, f.assignee.displayName, kind), 'worked_on');
    }
    for (const p of props.people || []) edge(iss.key, actor(`demo:${p.id}`, p.label, p.type || 'person'), p.type === 'team' ? 'member_of' : 'worked_on');
    if (props.builtOn && issues.has(props.builtOn.key)) {
      // built_on replaces a Jira link (of any type) between the same two items
      const pair = pairKey(iss.key, props.builtOn.key, '');
      for (const t of LINK_EDGE_TYPES) seenEdge.delete(pairKey(iss.key, props.builtOn.key, t));
      g.edges = g.edges.filter((e) => !(LINK_EDGE_TYPES.has(e.type) && pairKey(e.from, e.to, '') === pair));
      rebuildAdjacency(g);
      edge(iss.key, props.builtOn.key, 'built_on', { version: props.builtOn.version });
    }
    if (Array.isArray(props.path) && props.path.length > 1) incidents.push({ id: iss.key, label: `${iss.key} ${f.summary}`, path: props.path });
  }
  // demo people who belong to a team: link people that share the same team entry
  return { graph: g, incidents, issues: [...issues.keys()], partial, truncated };
}

/**
 * Jira issue link -> Ouch edge. Read from one end's `issuelinks` entry: an entry with `outwardIssue` reads
 * "this item <type.outward> that item"; with `inwardIssue`, "this item <type.inward> that item". The link's
 * source is the item the outward text is said of. The text decides first (any site's own link types), then the
 * type name of Jira's built-in types. Ouch edge types:
 *   depends_on  from the consumer to the provider; impact flows provider -> consumer only (engine canFlow)
 *   caused      from the cause to what it caused (incident, bug)
 *   duplicates, clones, linked   no direction for impact (walked both ways)
 * See LINK_TABLE for the table in the docs.
 */
export const LINK_TABLE = [
  { name: 'Blocks', outward: 'blocks', inward: 'is blocked by', edge: 'depends_on', impact: 'A blocks B: B depends on A, a change to A can impact B (not the reverse)' },
  { name: '(any) depends on / is depended on by, requires / is required by', outward: 'depends on', inward: 'is depended on by', edge: 'depends_on', impact: 'A depends on B: a change to B can impact A (not the reverse)' },
  { name: 'Problem/Incident', outward: 'causes', inward: 'is caused by', edge: 'caused', impact: 'A causes B: links the cause A to the incident or bug B; walked both ways' },
  { name: 'Duplicate', outward: 'duplicates', inward: 'is duplicated by', edge: 'duplicates', impact: 'the same problem twice: walked both ways' },
  { name: 'Cloners', outward: 'clones', inward: 'is cloned by', edge: 'clones', impact: 'a copy: walked both ways' },
  { name: 'Relates and any other type', outward: 'relates to', inward: 'relates to', edge: 'linked', impact: 'no direction: walked both ways' },
];
/** Edge types an issue link can become. */
export const LINK_EDGE_TYPES = new Set(['depends_on', 'caused', 'duplicates', 'clones', 'linked']);

const DEPENDS = /^(depends on|requires|is blocked by|needs)$/i;
const PROVIDES = /^(blocks|is depended on by|is required by|is needed by|is a dependency of)$/i;
const CAUSES = /^causes$/i;
const IS_CAUSED = /^is caused by$/i;

/** One issuelinks entry of item `self` -> { from, to, type } or null. */
export function linkEdge(self, link) {
  const other = (link?.outwardIssue || link?.inwardIssue)?.key;
  if (!other) return null;
  const t = link.type || {};
  const outward = String(t.outward ?? '').trim();
  const inward = String(t.inward ?? '').trim();
  const name = String(t.name ?? '').trim().toLowerCase();
  // source: the item the outward text is said of
  const [source, dest] = link.outwardIssue ? [self, other] : [other, self];
  if (DEPENDS.test(outward) || PROVIDES.test(inward)) return { from: source, to: dest, type: 'depends_on' };
  if (PROVIDES.test(outward) || DEPENDS.test(inward) || name === 'blocks') return { from: dest, to: source, type: 'depends_on' };
  if (CAUSES.test(outward) || name === 'problem/incident') return { from: source, to: dest, type: 'caused' };
  if (IS_CAUSED.test(outward)) return { from: dest, to: source, type: 'caused' };
  if (name === 'duplicate' || /^duplicates$/i.test(outward)) return { from: source, to: dest, type: 'duplicates' };
  if (name === 'cloners' || /^clones$/i.test(outward)) return { from: source, to: dest, type: 'clones' };
  return { from: self, to: other, type: 'linked' };
}

function structuralKeys(iss) {
  const f = iss.fields;
  const out = [];
  if (f.parent) out.push(f.parent.key);
  for (const s of f.subtasks || []) out.push(s.key);
  return out.filter(Boolean);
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
 *   taskKey         the work item the agent says it was asked to do (MCP and Rovo). Accepted only if a JQL search
 *                   `key = "<taskKey>" AND assignee = <owner>` returns it, where owner is taskOwner:
 *                     undefined (default)  currentUser(): the caller (an MCP client or Rovo acts as that user)
 *                     an account id        that account (a delegator's item must be assigned to the delegator)
 *                     false                no assignment check, only that the caller can open it (the panel's
 *                                          what-if view, which is about the item itself, not a claim by an agent)
 *                   A taskKey that is not assigned to the owner fails closed: a self-declared task clears nothing.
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
export async function agentClearance(jira, { agentAccountId, taskKey, taskOwner, include = [], limit = ASSIGNMENT_LIMIT, settings = null } = {}) {
  const base = withSettings(defaultClearance(null), settings);
  if (taskKey != null && String(taskKey).trim() !== '') {
    const key = validKey(taskKey);
    if (taskOwner === false) {
      const visible = await jira(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary`).then(() => true, () => false);
      if (!visible) return noAssignment('task', `task ${key} was not found or cannot be opened, so every change is outside clearance`, { taskKey: key }, settings);
      return { ...base, anchors: [key], basis: { source: 'task', taskKey: key, verified: false, note: `clearance anchored on ${key}, the work item this view is open on` } };
    }
    const owner = taskOwner == null ? null : validAccountId(taskOwner);
    const jql = `key = "${key}" AND assignee = ${owner ? `"${owner}"` : 'currentUser()'}`;
    // Jira answers 400 for a key that does not exist or that the caller cannot see: not assigned either way.
    const assigned = await jira('/rest/api/3/search/jql', { method: 'POST', body: { jql, fields: ['summary'], maxResults: 1 } })
      .then((res) => (res.issues || []).some((i) => String(i.key).toUpperCase() === key), () => false);
    if (!assigned) {
      const note = owner
        ? `${key} is not assigned to the delegating AI agent, so it can't be that agent's task: every change is outside clearance`
        : `${key} is not assigned to you, so it can't be your task: every change is outside clearance`;
      return noAssignment('task', note, { taskKey: key }, settings);
    }
    return { ...base, anchors: [key], basis: { source: 'task', taskKey: key, verified: true, note: `clearance anchored on ${key}, the work item assigned to ${owner ? 'the delegating AI agent' : 'the caller'} that the agent says it was asked to do` } };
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
