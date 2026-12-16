import api, { assumeTrustedRoute } from '@forge/api';
import Resolver from '@forge/resolver';
import { Queue } from '@forge/events';
import { publishGlobal } from '@forge/realtime';
import { sql, migrationRunner } from '@forge/sql';
import { assess, walk, pathTo, staleOnDecision, soleOwnership, nextExpert, WEIGHTS } from './engine/index.js';
import { buildGraph, defaultClearance, conduitsFor } from './graphSource.js';
import { seedDemo } from './seed.js';
import { createHash, timingSafeEqual } from 'crypto';

const KEY_RE = /^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$/;
export function validKey(k) {
  const key = String(k || '').trim().toUpperCase();
  if (!KEY_RE.test(key)) throw new Error('Not a valid Jira work item key');
  return key;
}

// ---------- platform helpers ----------

// Reads as the signed-in user wherever a person or their agent asked (panel, Rovo, MCP), so Ouch never
// shows a work item the caller cannot open. The app identity is used only for background work (triggers, seed).
const asUser = (path, opts) => request(api.asUser(), path, opts);
const jira = (path, opts) => request(api.asApp(), path, opts);

async function request(client, path, { method = 'GET', body } = {}) {
  const res = await client.requestJira(assumeTrustedRoute(path), {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return {};
  const text = await res.text();
  if (!res.ok) {
    console.error(`Jira ${method} ${path.split('?')[0]} -> ${res.status}: ${text.slice(0, 300)}`);
    throw new Error(`Jira request failed (${res.status})`);
  }
  return text ? JSON.parse(text) : {};
}

const migrations = migrationRunner.enqueue(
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
);
let migrated = false;
async function recordVerdict(issueKey, actorKind, r) {
  try {
    if (!migrated) { await migrations.run(); migrated = true; }
    await sql
      .prepare('INSERT INTO verdicts (issue_key, actor_kind, score, verdict, reasons) VALUES (?, ?, ?, ?, ?)')
      .bindParams(issueKey, actorKind, r.score, r.verdict, JSON.stringify(r.reasons))
      .execute();
  } catch (e) {
    console.warn('verdict not recorded', e.message);
  }
}

// ---------- core ----------

export async function runAssessment(issueKey, actorKind = 'human', client = asUser) {
  const { graph, incidents } = await buildGraph(client, issueKey);
  if (!graph.nodes.has(issueKey)) throw new Error(`Ouch cannot open ${issueKey}: it does not exist or you cannot see it`);
  const actor = { kind: actorKind, clearance: actorKind === 'agent' ? defaultClearance(issueKey) : null };
  // Impact travels through issues labelled ouch-type-code/service. On a site without those labels every
  // issue is a work item, so fall back to treating work items as conduits.
  const conduits = conduitsFor(graph);
  const result = assess(graph, { epicenters: [issueKey], actor, maxHops: 4, conduits }, { incidents });
  const epi = graph.node(issueKey);
  const extras = {};
  if (epi?.type === 'decision') extras.stale = staleOnDecision(graph, issueKey);
  const people = [...graph.nodes.values()].filter((n) => n.type === 'person' || n.type === 'agent');
  extras.singlePoints = people
    .map((p) => {
      const sole = soleOwnership(graph, p.id);
      return sole.length ? { id: p.id, label: p.label, sole, next: nextExpert(graph, p.id, sole.map((s) => s.id)) } : null;
    })
    .filter(Boolean);
  extras.handTo = pickReviewer(graph, result, extras.singlePoints);
  return { graph, result, extras };
}

function pickReviewer(graph, result, singlePoints) {
  // The human who knows the riskiest hit best: the next expert of a single point inside the radius,
  // otherwise the closest person in the radius.
  const inRadius = new Set(result.hits.map((h) => h.id));
  const sp = singlePoints.find((s) => s.sole.some((x) => inRadius.has(x.id)) && s.next);
  if (sp) return sp.next.label;
  const person = result.hits.filter((h) => h.type === 'person').sort((a, b) => a.hops - b.hops)[0];
  return person ? person.label : null;
}

const serialiseGraph = (g, result) => {
  const dist = Object.fromEntries(result.hits.map((h) => [h.id, h.hops]));
  return {
    nodes: [...g.nodes.values()].map((n) => ({ id: n.id, type: n.type, label: n.label, hops: dist[n.id] ?? null })),
    edges: g.edges.map((e) => ({ from: e.from, to: e.to, type: e.type })),
  };
};

const summary = (key, { result, extras }) => ({
  workItem: key,
  verdict: result.verdict,
  score: result.score,
  reasons: result.reasons,
  handTo: result.verdict === 'pass' ? null : extras.handTo,
  hitCounts: result.counts,
  breach: result.breach ? { reason: result.breach.reason, path: result.breach.path } : null,
  incidents: result.incidents,
  stale: extras.stale,
});

// ---------- Jira panel ----------

const resolver = new Resolver();

resolver.define('assess', async ({ payload, context }) => {
  // Only the work item the panel is open on: never a key sent from the browser.
  const key = validKey(context.extension?.issue?.key);
  const actorKind = payload?.actorKind === 'agent' ? 'agent' : 'human';
  const out = await runAssessment(key, actorKind, asUser);
  await recordVerdict(key, actorKind, out.result);
  return { issueKey: key, graph: serialiseGraph(out.graph, out.result), ...summary(key, out), singlePoints: out.extras.singlePoints, breakdown: out.result.breakdown };
});
resolver.define('probeUser', async () => probeTeamworkGraph('asUser'));

export const resolverHandler = resolver.getDefinitions();

// ---------- async walk with live shockwave ----------

export async function walker(event) {
  const { issueKey, actorKind, comment } = event.body || {};
  if (!issueKey) return; // probe pings
  const key = validKey(issueKey);
  const kind = actorKind === 'agent' ? 'agent' : 'human';
  const { result } = await runAssessment(key, kind, jira);
  await recordVerdict(key, kind, result);
  if (comment && result.verdict !== 'pass') {
    await jira(`/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { method: 'POST', body: { body: verdictComment(result) } });
  }
  // Tell open panels to re-check. Only a signal: each panel re-reads with its own user's permissions.
  await publishGlobal(`ouch-issue-${key}`, { phase: 'verdict' });
}

function verdictComment(result) {
  // No labels of linked items here: readers of this comment may not be allowed to see them.
  const title = result.verdict === 'stop' ? 'Ouch stopped this change' : 'Ouch: check before you ship';
  const high = ['customer', 'incident', 'decision', 'goal'].map((t) => (result.counts[t] ? `${result.counts[t]} ${t}` : null)).filter(Boolean);
  const lines = [
    `Risk ${result.score}/100.${result.breach ? ' The change reaches outside the agent\u2019s clearance.' : ''}`,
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
  await new Queue({ key: 'ouch-walks' }).push([{ body: { issueKey: key, actorKind: assignedToAgent ? 'agent' : 'human', comment: assignedToAgent } }]);
}

// ---------- Rovo actions (also MCP tools) ----------

const keyFrom = (p) => validKey(p.issueKey || p.context?.jira?.issueKey);

export async function checkChange(payload) {
  const key = keyFrom(payload);
  const actorKind = String(payload.actorKind || 'human').toLowerCase() === 'agent' ? 'agent' : 'human';
  const out = await runAssessment(key, actorKind, asUser);
  await recordVerdict(key, actorKind, out.result);
  return summary(key, out);
}

export async function contextPack(payload) {
  const key = keyFrom(payload);
  const { graph, result, extras } = await runAssessment(key, 'agent', asUser);
  const decisions = graph.edges
    .filter((e) => e.type === 'built_on' && (e.from === key || e.to === key))
    .map((e) => {
      const d = graph.node(e.to === key ? e.from : e.to);
      return { decision: d.label, builtOnVersion: e.attrs.version, currentVersion: d.attrs.version, stale: (e.attrs.version ?? 0) < (d.attrs.version ?? 0) };
    });
  return {
    workItem: key,
    decisions,
    owners: graph.neighbours(key).filter(({ id }) => ['person', 'agent'].includes(graph.node(id).type)).map(({ id }) => graph.node(id).label),
    onlyExperts: extras.singlePoints.map((s) => ({ person: s.label, only: s.sole.map((x) => x.label), next: s.next?.label })),
    pastIncidents: result.incidents,
    customerImpact: result.hits.filter((h) => h.type === 'customer').map((h) => ({ what: h.label, hops: h.hops })),
    rule: 'Ask a human before changing anything outside this work item and its direct links.',
  };
}

export async function explainPath(payload) {
  const key = keyFrom(payload);
  const target = String(payload.target || '').trim();
  const { graph } = await buildGraph(asUser, key);
  const w = walk(graph, [key], { maxHops: 6 });
  const id = graph.nodes.has(target) ? target : [...graph.nodes.values()].find((n) => n.label.toLowerCase().includes(target.toLowerCase()))?.id;
  if (!id || !w.dist.has(id)) return { workItem: key, target, reachable: false };
  return { workItem: key, target: graph.node(id).label, hops: w.dist.get(id), path: pathTo(w, id).map((x) => graph.node(x).label) };
}

// ---------- web triggers: probe and seed (protected by OUCH_KEY) ----------

const json = (statusCode, data) => ({ statusCode, headers: { 'Content-Type': ['application/json'] }, body: JSON.stringify(data, null, 2) });
const sha = (v) => createHash('sha256').update(String(v)).digest();
const authorised = (req) => !!process.env.OUCH_KEY && timingSafeEqual(sha((req.headers?.['x-ouch-key'] || [])[0] ?? ''), sha(process.env.OUCH_KEY));
const q = (req, k) => (req.queryParameters?.[k] || [])[0];

async function probeTeamworkGraph(as) {
  try {
    const client = as === 'asUser' ? api.asUser() : api.asApp();
    if (typeof client.requestTeamworkGraph !== 'function') return { ok: false, detail: 'requestTeamworkGraph not in this @forge/api' };
    const r = await client.requestTeamworkGraph('query ouch_echo { echo(myString: "ouch") }');
    const body = await r.json();
    return { ok: r.ok && body?.data?.echo === 'ouch', status: r.status, body };
  } catch (e) {
    return { ok: false, detail: e.message };
  }
}

export async function probe(req) {
  if (!authorised(req)) return json(401, { error: 'missing or wrong x-ouch-key' });
  const checks = {};
  const run = async (name, fn) => {
    try { checks[name] = { ok: true, detail: await fn() }; } catch (e) { checks[name] = { ok: false, detail: e.message }; }
  };
  await run('jira', async () => (await jira('/rest/api/3/project/search?maxResults=5')).values?.map((p) => p.key));
  await run('sql', async () => { await migrations.run(); migrated = true; return (await sql.prepare('SELECT COUNT(*) AS n FROM verdicts').execute()).rows; });
  await run('queue', async () => { await new Queue({ key: 'ouch-walks' }).push([{ body: { probe: true } }]); return 'pushed'; });
  await run('realtime', async () => publishGlobal('ouch-probe', { ping: Date.now() }));
  checks.teamworkGraphAsApp = await probeTeamworkGraph('asApp');
  return json(200, { checks });
}

export async function seed(req) {
  if (!authorised(req)) return json(401, { error: 'missing or wrong x-ouch-key' });
  try {
    return json(200, await seedDemo(jira, { projectKey: q(req, 'project'), reset: q(req, 'reset') === '1', lead: q(req, 'lead') }));
  } catch (e) {
    return json(500, { error: e.message });
  }
}
