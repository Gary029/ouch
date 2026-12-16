// Fake @forge/bridge for the panel UI harness: runs the real engine on the demo workspace, or a stress case.
// Cases: ?case=demo|worst|zero|eighty|missing|warnbreach|stopnobreach|unknown|error|anchored|anchoredsrc|noanchor|assigned|appcaller|noperm|noreviewer|slow|collision|collisionapproved|lanehold|delegated|delegationrejected|handoffagent|agentmoverefused|agentmoveallowed|agentmoveerror|agentmovenotransition|agentmovenoperm|guardmissing|guardmissingstuck|twg|admin|paused|pausednotadmin|zeronodemo|go
import { Graph, assess } from '../../engine/index.js';
import demo from '../../data/demo-workspace.json';

const CASE = new URLSearchParams(location.search).get('case') || 'demo';
const EPI = 'pay301';

function real(kind) {
  const g = Graph.fromJSON(demo);
  const labelled = [...g.nodes.values()].some((n) => n.type === 'code' || n.type === 'service');
  const conduits = labelled ? ['code', 'service'] : ['code', 'service', 'work'];
  const clearance = kind === 'agent' ? { anchors: [EPI], reach: 1, denyTypes: ['decision', 'customer', 'incident', 'goal'], guardHops: 2 } : null;
  const r = assess(g, { epicenters: [EPI], actor: { kind, clearance }, maxHops: 4, conduits }, { incidents: demo.incidents });
  const dist = Object.fromEntries(r.hits.map((h) => [h.id, h.hops]));
  return {
    issueKey: EPI,
    graph: { nodes: [...g.nodes.values()].map((n) => ({ id: n.id, type: n.type, label: n.label, hops: dist[n.id] ?? null })), edges: g.edges.map((e) => ({ from: e.from, to: e.to, type: e.type })) },
    verdict: r.verdict, score: r.score, reasons: r.reasons, handTo: r.verdict === 'pass' ? null : 'Dewi Lestari', hitCounts: r.counts,
    breach: r.breach ? { reason: r.breach.reason, path: r.breach.path } : null, incidents: r.incidents, stale: [], breakdown: r.breakdown,
    // The backend's reviewer resolution (teamwork.js): ?case=twg says Teamwork Graph picked them, else Jira.
    ...(r.verdict === 'pass' ? {} : { teamwork: { source: CASE === 'twg' ? 'teamwork-graph' : 'jira', note: '', person: { label: 'Dewi Lestari', accountId: null, recentItems: [], teams: [] } } }),
  };
}

const LANE_CASES = new Set(['collision', 'collisionapproved', 'lanehold', 'delegated', 'delegationrejected', 'handoffagent']);
const SHARED = ['payments-api', 'checkout'];
const HELD = Date.UTC(2026, 11, 16, 3, 0);
const TRIAGE = { accountId: 'acc-triage', name: 'Triage agent' };
function lanes(kind) {
  const d = real(kind);
  const mark = (ids) => ({ ...d.graph, nodes: d.graph.nodes.map((n) => (ids.includes(n.id) ? { ...n, shared: true } : n)) });
  const theirs = { agent: TRIAGE, itemKey: 'pay305', shared: SHARED, heldSince: HELD, holdsFirst: true };
  const info = 'For information: overlaps Payments API and Checkout with the lane held by Triage agent on PAY-305';
  if (CASE === 'collision' || CASE === 'collisionapproved') {
    if (kind === 'human') return { ...d, graph: mark(SHARED), lanes: { holding: null, overlapping: [theirs] }, collision: null, reasons: [...d.reasons, info] };
    const approved = CASE === 'collisionapproved';
    const reason = `Overlaps Payments API and Checkout with the lane held by Triage agent on PAY-305${approved ? ' (shared: a person approved this work item)' : ''}`;
    return {
      ...d, graph: mark(SHARED), verdict: 'stop', lanes: { holding: null, overlapping: [theirs] },
      collision: { with: { agentAccountId: TRIAGE.accountId, itemKey: 'pay305' }, shared: SHARED, heldSince: HELD, severity: 'stop', approved },
      reasons: [reason, ...d.reasons],
    };
  }
  if (CASE === 'lanehold') {
    return {
      ...d, graph: mark(['payments-api']),
      lanes: { holding: { agent: { accountId: 'acc-code', name: 'Coding agent' }, itemKey: 'pay301', since: HELD - 3600e3, expiresAt: HELD + 86400e3, shared: true, nodes: ['pay301', 'payments-api', 'retry'] },
        overlapping: [{ ...theirs, shared: ['payments-api'], holdsFirst: false }] },
      collision: null,
    };
  }
  if (CASE === 'delegated' || CASE === 'delegationrejected') {
    const chain = [{ itemKey: 'PAY-13', accountId: 'acc-code' }, { itemKey: 'PAY-2', accountId: 'acc-triage' }];
    return { ...d, delegation: { chain, text: 'PAY-13 (Coding agent) acting for PAY-2 (Triage agent)', rejected: CASE === 'delegationrejected' ? 'the chain loops back to PAY-13, so Ouch refuses it and every change is outside clearance' : null } };
  }
  // handoffagent: the stop names a person and an AI agent whose clearance covers this change.
  return kind === 'agent'
    ? { ...d, handoff: { person: { id: 'demo:dewi', label: 'Dewi Lestari', accountId: null }, agent: { ...TRIAGE, itemKey: 'pay305', via: 'lane' }, why: 'the AI agent on PAY-305 has a clearance that covers this change.' } }
    : d;
}

const TYPES = ['work', 'code', 'service', 'customer', 'incident', 'decision', 'goal', 'person'];
function big(kind, n) {
  const d = real(kind);
  const nodes = [{ id: 'PAYMENTS-301', type: 'work', label: d.graph.nodes.find((x) => x.id === EPI).label, hops: 0 }];
  const edges = [];
  for (let i = 1; i < n; i++) {
    const hop = 1 + (i % 4);
    const t = TYPES[i % TYPES.length];
    nodes.push({ id: 'N' + i, type: t, label: `${t} ${i}: Settlement reconciliation service for EU merchants`, hops: hop });
    edges.push({ from: i < 5 ? 'PAYMENTS-301' : 'N' + (i - 4), to: 'N' + i, type: 'rel' });
  }
  return {
    ...d, issueKey: 'PAYMENTS-301', graph: { nodes, edges }, verdict: 'stop', score: 100,
    breach: kind === 'agent' ? { reason: 'x', path: ['PAYMENTS-301', 'N1', 'N5'] } : null,
    hitCounts: { work: 9999, code: 12840, service: 1, customer: 1284, incident: 0 },
    reasons: Array.from({ length: 12 }, (_, i) => `Reaches customer N${i}: Settlement reconciliation service for EU merchants through 3 hops`),
  };
}

function fixture(kind) {
  if (CASE === 'demo') return real(kind);
  if (CASE === 'worst') {
    const d = real(kind);
    const long = 'Migrate the legacy payment-settlement reconciliation pipeline for EU/UK merchants to the new ledger service without downtime during the Q4 freeze';
    d.graph.nodes = d.graph.nodes.map((n, i) => (i % 3 === 0 ? { ...n, label: long } : i % 3 === 1 ? { ...n, label: 'Pengelolaan klaim BPJS Kesehatan 日本語の決済システム移行 تحويل نظام الدفع' } : n));
    d.reasons = [...d.reasons,
      'Touches https://bitbucket.example.com/projects/PAYMENTS/repos/settlement-reconciliation-service/browse/src/main/java/com/example/payments/settlement/ReconciliationJobScheduler.java',
      'Outside clearance: PAYMENTSPLATFORM-123456789 → CUSTOMERSUCCESS-987654321 → INCIDENTMANAGEMENT-111111111'];
    d.handTo = 'Aleksandra Wiśniewska-Kowalczyk (bartholomew.fitzgerald@northwind-industries-holdings.example.com)';
    d.hitCounts = { ...d.hitCounts, customer: 1, incident: 1284 };
    d.stale = [1];
    return d;
  }
  // Nothing linked: ?case=zero carries the demo item's key (demoKey, as the resolver reports it once the demo is
  // loaded); ?case=zeronodemo does not, so the panel hides the demo link.
  if (CASE === 'zero' || CASE === 'zeronodemo') {
    const d = real(kind);
    const ep = d.graph.nodes.find((n) => n.id === EPI);
    return { ...d, graph: { nodes: [{ ...ep, hops: 0 }], edges: [] }, verdict: 'pass', score: 0, reasons: [], hitCounts: {}, breach: null, handTo: null, ...(CASE === 'zero' ? { demoKey: 'PAY-12' } : {}) };
  }
  // ?case=go: a Go item ("Fix typo in receipt email", like PAY-15): only its email template is linked, nothing guarded.
  if (CASE === 'go') {
    const d = real(kind);
    const ep = d.graph.nodes.find((n) => n.id === EPI);
    const tpl = { id: 'receipt-tpl', type: 'code', label: 'Receipt email template', hops: 1 };
    return { ...d, graph: { nodes: [{ ...ep, label: 'Fix typo in receipt email', hops: 0 }, tpl], edges: [{ from: EPI, to: tpl.id, type: 'touches' }] }, verdict: 'pass', score: 4, reasons: [], hitCounts: { code: 1 }, breach: null, handTo: null };
  }
  if (CASE === 'eighty') return big(kind, 80);
  if (CASE === 'missing') {
    const d = real(kind);
    return { issueKey: d.issueKey, graph: { nodes: d.graph.nodes.map(({ label, ...n }, i) => (i % 4 ? { ...n, label } : n)), edges: d.graph.edges }, verdict: d.verdict, score: d.score };
  }
  if (CASE === 'warnbreach') return { ...real('agent'), verdict: 'warn', score: 30 };
  if (CASE === 'stopnobreach') return { ...real('human'), verdict: 'stop', score: 88, breach: null };
  // Upcoming resolver fields: who the change was assessed as, and what the agent's clearance is anchored on.
  if (CASE === 'anchored') {
    const d = real(kind);
    return kind === 'agent'
      ? { ...d, actor: { kind: 'agent', reason: 'assessed as an AI agent: called through MCP' }, clearance: { anchors: ['PAY-2'], basis: 'assigned to the agent' } }
      : { ...d, actor: { kind: 'human', reason: 'assessed as a person: changed in Jira' } };
  }
  // The same fields in the resolver's current shape: actor as a kind string, assessedAs, basis as a source code.
  if (CASE === 'anchoredsrc') {
    const d = real(kind);
    return kind === 'agent'
      ? { ...d, actor: 'agent', assessedAs: 'assessed as an AI agent: the panel’s agent view', clearance: { anchors: ['PAY-2', 'PAY-7', 'PAY-9', 'PAY-11'], basis: 'assignee', note: 'clearance anchored on 4 items' } }
      : { ...d, actor: 'human', assessedAs: 'assessed as a person: the panel’s person view', clearance: null };
  }
  if (CASE === 'noanchor' && kind === 'agent') {
    return { ...real(kind), actor: 'agent', assessedAs: 'assessed as an AI agent: called through MCP', clearance: { anchors: [], basis: 'caller', note: 'no assignment found, so every change is outside clearance' } };
  }
  // Lanes: another AI agent (Triage agent, on pay305) holds a lane over Payments API and Checkout.
  if (LANE_CASES.has(CASE)) return lanes(kind);
  if (CASE === 'unknown') return { ...real(kind), verdict: 'review' };
  // The assigned agent is paused: its what-if is a stop that says so.
  if (PAUSE_CASES.has(CASE) && kind === 'agent' && paused) {
    const d = real(kind);
    return { ...d, verdict: 'stop', paused: 'Ouch: this agent is paused by an admin', reasons: ['Ouch: this agent is paused by an admin.', ...d.reasons] };
  }
  if (CASE === 'error') throw new Error('Ouch cannot open PAYMENTS-301: it does not exist or you cannot see it');
  return real(kind);
}

// Panel actions. ?case=assigned: the item is assigned to an agent. ?case=appcaller: the caller is an app
// account (approval refused). ?case=noperm: Jira 403 on the label edit. ?case=noreviewer: no hand-to.
// ?case=slow: actions take 600 ms, so the disabled state can be seen.
let approved = false;
// The kill switch. ?case=admin: assigned to an agent, the user is a Jira admin. ?case=paused: that agent is paused
// (admin). ?case=pausednotadmin: paused, the user is not an admin.
const PAUSE_CASES = new Set(['admin', 'paused', 'pausednotadmin']);
let paused = CASE === 'paused' || CASE === 'pausednotadmin';
const ADMIN = CASE === 'admin' || CASE === 'paused';
function pause(action) {
  if (action === 'status') return { ok: true, admin: ADMIN, assignedToAgent: CASE === 'assigned' || PAUSE_CASES.has(CASE), paused };
  if (!ADMIN) return { ok: false, error: 'Only Jira admins can pause or resume an AI agent.' };
  const want = action === 'pause';
  const changed = paused !== want;
  paused = want;
  return { ok: true, paused, changed };
}
// Try an AI agent move. ?case=agentmoverefused|agentmoveallowed (and go)|agentmoveerror|agentmovenotransition|agentmovenoperm
// ?case=guardmissing: the workflow has no Ouch rule, so Jira let the simulated agent through and Ouch moved the item
// back by itself (guardMissing + steps). ?case=guardmissingstuck: the same, but the move back failed.
// The steps and the permission message as forge/src/seed.js guardSteps('PAY') and panelActions.js send them.
export const GUARD_STEPS = [
  'In the PAY project, open Project settings, then Workflows, and edit the workflow.',
  'Select the transition into In Progress (and the one into Done), choose Add rule, then the validator Ouch: stop unsafe agent changes.',
  'Save the workflow. A person approves a stopped move in the Ouch panel on that work item.',
];
let movedByOuch = false;
function agentMove(action) {
  if (CASE === 'agentmoveerror') return { ok: false, error: 'Ouch is not allowed to move this work item.' };
  if (CASE === 'agentmovenoperm') return { ok: false, error: 'You can\'t move this work item, so you can\'t try an AI agent move here.' };
  if ((CASE === 'guardmissing' || CASE === 'guardmissingstuck') && action === 'move') {
    const stuck = CASE === 'guardmissingstuck';
    movedByOuch = stuck;
    return {
      ok: true, refused: false, moved: true, to: 'In Progress', guardMissing: true, movedBack: !stuck, ...(stuck ? { backError: 'This work item has no transition back to where it was.' } : { backTo: 'To Do' }),
      message: `The Ouch rule isn't on this workflow's move to In Progress yet, so Jira let the AI agent through. ${stuck ? 'Ouch couldn\'t move PAY-301 back, so move it back yourself.' : 'Ouch moved PAY-301 back to To Do.'}`,
      steps: GUARD_STEPS,
    };
  }
  if (CASE === 'agentmovenotransition') return { ok: false, error: 'This work item has no transition into an In Progress status from where it is now.' };
  if (action === 'back') {
    if (!movedByOuch) return { ok: false, error: 'Ouch can only move it back if Ouch moved it.' };
    movedByOuch = false;
    return { ok: true, movedBack: true, to: 'To Do' };
  }
  if (CASE === 'agentmoveallowed' || CASE === 'go') {
    movedByOuch = true;
    return { ok: true, refused: false, moved: true, to: 'In Progress', message: 'Moved to In Progress. Ouch let the AI agent through.' };
  }
  return { ok: true, refused: true, message: "Ouch held this move: PAY-12 is linked to a team decision (PAY-11) that's outside the agent's work. Ask a person to approve it in the Ouch panel on PAY-12." };
}
const calls = (window.__ouchCalls = []);
async function action(name, payload) {
  await new Promise((r) => setTimeout(r, CASE === 'slow' ? 600 : 80));
  if (name === 'tryAgentMove') return agentMove(payload.action);
  if (name === 'agentPause') return pause(payload.action);
  if (name === 'askReview') return { ok: true, reviewer: 'Dewi Lestari', mentioned: true };
  if (payload.action === 'status') { const on = CASE === 'assigned' || PAUSE_CASES.has(CASE); return { ok: true, approved, assignedToAgent: on, ...(on ? { agentName: 'Coding agent' } : {}), ...(approved ? { approvedByYou: true } : {}) }; }
  if (CASE === 'appcaller') return { ok: false, error: 'An AI agent cannot approve its own changes. A person has to approve this work item.' };
  if (CASE === 'noperm') return { ok: false, error: 'You need permission to edit this work item to approve it.' };
  approved = payload.action === 'approve';
  return { ok: true, approved };
}

export async function invoke(name, payload = {}) {
  calls.push({ name, ...payload });
  if (name === 'askReview' || name === 'approval' || name === 'tryAgentMove' || name === 'agentPause') return action(name, payload);
  await new Promise((r) => setTimeout(r, 50));
  const d = fixture(payload.actorKind);
  return CASE === 'noreviewer' ? { ...d, handTo: null } : d;
}
export const router = { navigate: async (to) => { window.__ouchNavigated = to; }, open: async (to) => { window.__ouchNavigated = to; } };
export const view = { theme: { enable: async () => {} }, getContext: async () => ({ extension: { issue: { key: 'PAY-301' } } }) };
// The test fires window.__ouchRealtime({ phase: 'verdict' }) to simulate a realtime push from the walker.
export const realtime = { subscribeGlobal: async (channel, cb) => { window.__ouchRealtime = cb; } };
