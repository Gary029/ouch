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
    const fetched = await Promise.all(batch.map((k) => getIssue(jira, k).catch(() => null)));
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

/** Labelled site: code and services carry impact. Unlabelled site (no code or service nodes): work items do too. */
export function conduitsFor(graph) {
  const labelled = [...graph.nodes.values()].some((n) => n.type === 'code' || n.type === 'service');
  return labelled ? ['code', 'service'] : ['code', 'service', 'work'];
}
