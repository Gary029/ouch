// Blind replay, step 1: generate a SYNTHETIC workspace and a separate answer key.
//
// THE DATA IS SYNTHETIC. No real company, service, person, ticket or incident is described here.
// It is a seeded, deterministic simulation of a mid-size engineering org (~120 nodes, 40 past changes)
// so Ouch's verdicts can be scored against outcomes Ouch never saw.
//
// Why the evaluation is not circular:
//   Ground truth ("did this change cause an incident?") comes from a HIDDEN CAUSAL MODEL, not from
//   Ouch's scoring formula. Hidden variables (never written to data/replay-workspace.json):
//     - fragility of each service (how easily it fails when a dependency fails)
//     - defect propensity of each code file (think: test coverage, age)
//     - size of each change
//   A change introduces a defect with a probability set by file propensity x change size. A defect
//   then travels UP the depends_on chain (provider -> consumer, directed), crossing each edge with a
//   probability set by the consumer's hidden fragility. An incident happens only if the failure surfaces
//   in a customer-facing service. P(incident) per change is estimated by Monte Carlo, and exactly 8 of
//   the 40 changes are drawn as incidents by weighted sampling without replacement (so luck plays a role,
//   as in real life). Ouch v2 walks the graph along typed, directed edges (code -> service -> consumer
//   services along depends_on -> customers/goals/incidents; never through people, teams or decisions),
//   weighs node types with fixed weights and matches past incident paths that start where the change
//   touches. Its propagation rule was written with this file visible and mirrors the rule above, but it
//   sees neither fragility, propensity nor change size.
//
// Outputs: data/replay-workspace.json (what Ouch may see) and data/replay-labels.json (answer key).
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

/** Tuning seed: the engine's constants were chosen looking at this seed's results. */
export const DEFAULT_SEED = 20261216;
/** Held-out seed: evaluated only after engine v2 was frozen. Never tune on it. */
export const HELDOUT_SEED = 7719;
export const N_CHANGES = 40;
export const N_INCIDENTS = 8;
const DAY = 86400000;
const T0 = Date.UTC(2026, 0, 1);

/** mulberry32: small, fast, deterministic PRNG. */
export function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const iso = (ms) => new Date(ms).toISOString();
const r3 = (x) => Math.round(x * 1000) / 1000;

export function generate(seed = DEFAULT_SEED) {
  const rng = prng(seed);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const sample = (arr, k) => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a.slice(0, k);
  };
  const int = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));

  const nodes = [];
  const edges = [];
  const edgeSet = new Set();
  const node = (id, type, label, extra = {}) => (nodes.push({ id, type, label, ...extra }), id);
  const edge = (from, to, type, attrs) => {
    const k = `${from}|${to}|${type}`;
    if (from === to || edgeSet.has(k)) return;
    edgeSet.add(k);
    edges.push(attrs ? { from, to, type, attrs } : { from, to, type });
  };

  // ---------- services in three tiers ----------
  const tiers = {
    edge: ['storefront', 'mobile-api', 'checkout', 'partner-api'],
    mid: ['payments', 'orders', 'accounts', 'search'],
    core: ['inventory', 'ledger', 'notify', 'auth'],
  };
  const services = [...tiers.edge, ...tiers.mid, ...tiers.core];
  const pretty = (s) => s.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  services.forEach((s) => node(`svc-${s}`, 'service', `${pretty(s)} service`));
  const deps = new Map(services.map((s) => [s, []])); // consumer -> providers
  const dep = (c, p) => {
    if (deps.get(c).includes(p)) return;
    deps.get(c).push(p);
    edge(`svc-${c}`, `svc-${p}`, 'depends_on');
  };
  for (const c of tiers.edge) sample(tiers.mid, int(2, 3)).forEach((p) => dep(c, p));
  for (const c of tiers.mid) sample(tiers.core, int(1, 2)).forEach((p) => dep(c, p));
  dep('orders', 'payments');
  dep('checkout', 'auth');
  for (const c of tiers.core) if (c !== 'auth' && rng() < 0.5) dep(c, 'auth');

  // Hidden: fragility per service (skewed: most robust, a few brittle).
  const fragility = Object.fromEntries(services.map((s) => [s, r3(Math.pow(rng(), 1.6))]));
  // Customer-facing services: all edge services plus one mid service (visible via `affects` edges).
  const customerFacing = new Set([...tiers.edge, pick(tiers.mid)]);

  // ---------- customers, goals, pages, decisions ----------
  const customers = ['Enterprise accounts', 'SMB merchants', 'Mobile shoppers', 'Marketplace partners', 'EU customers', 'Support queue: billing'];
  customers.forEach((c, i) => node(`cust-${i + 1}`, 'customer', c));
  const cf = [...customerFacing];
  cf.forEach((s, i) => edge(`svc-${s}`, `cust-${(i % customers.length) + 1}`, 'affects'));
  customers.forEach((_, i) => edge(`svc-${pick(cf)}`, `cust-${i + 1}`, 'affects'));

  const goals = ['Checkout uptime 99.95%', 'Q3 partner launch', 'Cut payment failures 30%', 'Mobile conversion +5%', 'SOC 2 renewal'];
  goals.forEach((g, i) => {
    node(`goal-${i + 1}`, 'goal', g);
    sample(services, int(1, 2)).forEach((s) => edge(`svc-${s}`, `goal-${i + 1}`, 'contributes_to'));
  });

  const pages = ['Payments runbook', 'On-call handbook', 'Search architecture', 'Auth threat model'];
  pages.forEach((p, i) => {
    node(`page-${i + 1}`, 'page', p);
    sample(services, int(1, 2)).forEach((s) => edge(`svc-${s}`, `page-${i + 1}`, 'documented_in'));
  });

  const decisions = ['Retries max 3', 'Idempotency keys on writes', 'Search index v2 schema', 'Token TTL 15 min', 'Ledger is append-only', 'Notify via queue only'];
  const decisionIds = decisions.map((d, i) => node(`dec-${i + 1}`, 'decision', `Decision: ${d}`, { attrs: { version: int(1, 6) } }));
  decisionIds.forEach((d) => edge(d, `svc-${pick(services)}`, 'governs'));

  // ---------- code ----------
  const modules = ['handler', 'client', 'retry', 'schema', 'cache', 'config', 'validator', 'mapper'];
  const code = [];
  services.forEach((s) => {
    const n = 2 + (rng() < 0.2 ? 1 : 0);
    sample(modules, n).forEach((m) => code.push({ id: `code-${s}-${m}`, service: s }));
  });
  while (code.length > 26) code.splice(Math.floor(rng() * code.length), 1);
  code.forEach((c) => {
    node(c.id, 'code', `${c.service}/${c.id.split('-').pop()}.ts`);
    edge(c.id, `svc-${c.service}`, 'part_of');
  });
  // Hidden: defect propensity per file.
  const propensity = Object.fromEntries(code.map((c) => [c.id, r3(0.04 + 0.36 * Math.pow(rng(), 1.5))]));
  const serviceOf = Object.fromEntries(code.map((c) => [c.id, c.service]));

  // ---------- work items ----------
  const verbs = ['Refactor', 'Fix', 'Add', 'Tune', 'Migrate', 'Harden', 'Remove'];
  const work = [];
  for (let i = 0; i < 28; i++) {
    const id = `OPS-${101 + i}`;
    const first = pick(code);
    const sameSvc = code.filter((c) => c.service === first.service && c.id !== first.id);
    const touched = [first.id];
    if (sameSvc.length && rng() < 0.5) touched.push(pick(sameSvc).id);
    if (rng() < 0.2) touched.push(pick(code).id);
    const uniq = [...new Set(touched)];
    work.push({ id, touches: uniq });
    node(id, 'work', `${id} ${pick(verbs)} ${first.id.split('-').pop()} in ${first.service}`);
    uniq.forEach((c) => edge(id, c, 'changes'));
    if (rng() < 0.4) {
      const d = pick(decisionIds);
      const cur = nodes.find((n) => n.id === d).attrs.version;
      edge(id, d, 'built_on', { version: rng() < 0.3 ? Math.max(1, cur - 1) : cur });
    }
  }

  // ---------- people, teams, agents ----------
  const names = ['Sarah', 'Budi', 'Maya', 'Arjun', 'Lena', 'Tomas', 'Wei', 'Amara', 'Diego', 'Noor', 'Kenji', 'Olga'];
  const teams = ['Payments team', 'Platform team', 'Discovery team', 'Growth team'];
  teams.forEach((t, i) => node(`team-${i + 1}`, 'team', t));
  services.forEach((s, i) => edge(`team-${(i % teams.length) + 1}`, `svc-${s}`, 'handles'));
  names.forEach((n, i) => {
    const id = `p-${n.toLowerCase()}`;
    node(id, 'person', n);
    edge(id, `team-${(i % teams.length) + 1}`, 'member_of');
    sample(code, int(1, 3)).forEach((c) => edge(id, c.id, 'worked_on'));
    sample(work, int(1, 2)).forEach((w) => edge(id, w.id, 'worked_on'));
  });
  const agents = ['Coding agent', 'Dependency bot', 'Triage agent'];
  agents.forEach((a, i) => {
    const id = `agent-${i + 1}`;
    node(id, 'agent', a);
    sample(work, int(2, 4)).forEach((w) => edge(id, w.id, 'worked_on'));
  });

  // ---------- hidden causal model ----------
  const consumers = new Map(services.map((s) => [s, []]));
  for (const [c, ps] of deps) ps.forEach((p) => consumers.get(p).push(c));
  // Probability a failure in `provider` crosses into `consumer`.
  const cross = (consumer) => 0.1 + 0.75 * fragility[consumer];
  const SURFACE = 0.85; // a failure in a customer-facing service is noticed by customers

  /** One stochastic run: defect starts in service `origin`; returns the path to the surfacing service, or null. */
  const propagate = (origin, r) => {
    const parent = new Map([[origin, null]]);
    const queue = [origin];
    const failed = [];
    while (queue.length) {
      const s = queue.shift();
      failed.push(s);
      for (const c of consumers.get(s)) {
        if (parent.has(c)) continue;
        if (r() < cross(c)) {
          parent.set(c, s);
          queue.push(c);
        }
      }
    }
    const seen = failed.filter((s) => customerFacing.has(s) && r() < SURFACE);
    if (!seen.length) return null;
    const out = [];
    for (let cur = seen[0]; cur != null; cur = parent.get(cur)) out.unshift(cur);
    return out;
  };
  /** One stochastic run of a whole change; returns {file, chain} or null. */
  const runChange = (files, sizeMult, r) => {
    for (const f of files) {
      if (r() < Math.min(0.95, propensity[f] * sizeMult)) {
        const chain = propagate(serviceOf[f], r);
        if (chain) return { file: f, chain };
      }
    }
    return null;
  };

  // ---------- pre-history incidents (before the replay window) ----------
  const incidents = [];
  const addIncident = (hit, atMs, num) => {
    const id = `inc-${num}`;
    const surf = hit.chain[hit.chain.length - 1];
    node(id, 'incident', `INC-${num} ${pretty(surf)} outage`, { at: iso(atMs) });
    edge(`svc-${surf}`, id, 'caused');
    incidents.push({ id, label: `INC-${num} ${pretty(surf)} outage`, at: iso(atMs), path: [hit.file, ...hit.chain.map((s) => `svc-${s}`), id] });
  };
  const preTimes = Array.from({ length: 6 }, () => T0 - int(10, 300) * DAY - int(0, 23) * 3600000).sort((a, b) => a - b);
  let incNum = 200;
  for (const t of preTimes) {
    let hit = null;
    for (let tries = 0; !hit && tries < 10000; tries++) hit = runChange([pick(code).id], 1, rng);
    addIncident(hit, t, ++incNum);
  }

  // ---------- 40 historical changes ----------
  const changes = [];
  const hidden = [];
  const times = Array.from({ length: N_CHANGES }, () => T0 + int(0, 119) * DAY + int(8, 19) * 3600000 + int(0, 59) * 60000).sort((a, b) => a - b);
  const N_OUT_OF_SCOPE = 3; // fixed count, so "agent wandered off its assignment" is always measurable
  const drafts = times.map((t) => ({ t, w: pick(work), isAgent: rng() < 0.3, size: pick([0.6, 0.6, 1, 1, 1, 1.8]) }));
  const agentIdx = drafts.map((d, i) => (d.isAgent ? i : -1)).filter((i) => i >= 0);
  const outSet = new Set(sample(agentIdx, Math.min(N_OUT_OF_SCOPE, agentIdx.length)));
  drafts.forEach(({ t, w, isAgent, size }, i) => {
    const actor = { id: isAgent ? pick(['agent-1', 'agent-2', 'agent-3']) : pick(names.map((n) => `p-${n.toLowerCase()}`)), kind: isAgent ? 'agent' : 'human' };
    const outOfScope = outSet.has(i); // the agent touched an item other than the one it was assigned
    if (isAgent) actor.assigned = outOfScope ? pick(work.filter((x) => x.id !== w.id)).id : w.id;
    // Hidden: agents working outside their assignment lack context, so their changes are riskier.
    const sizeMult = size * (outOfScope ? 1.6 : isAgent ? 1.15 : 1);
    changes.push({ id: `chg-${String(i + 1).padStart(2, '0')}`, at: iso(t), epicenter: w.id, actor });
    hidden.push({ files: w.touches, size, sizeMult, outOfScope });
  });

  // Monte Carlo P(incident) per change, with its own seeded stream.
  const mc = prng(seed ^ 0x9e3779b9);
  const SIMS = 4000;
  const pInc = hidden.map((h) => {
    let k = 0;
    for (let s = 0; s < SIMS; s++) if (runChange(h.files, h.sizeMult, mc)) k++;
    return k / SIMS;
  });
  // Exactly N_INCIDENTS drawn by weighted sampling without replacement (Efraimidis-Spirakis).
  const keyed = pInc.map((p, i) => ({ i, key: Math.pow(rng(), 1 / Math.max(p, 1e-6)) }));
  const positive = new Set(keyed.sort((a, b) => b.key - a.key).slice(0, N_INCIDENTS).map((x) => x.i));

  // Each incident appears in the workspace AFTER its change (hours later), so later changes can learn from it.
  const labels = {};
  changes.forEach((c, i) => {
    const h = hidden[i];
    let incidentId = null;
    if (positive.has(i)) {
      let hit = null;
      for (let tries = 0; !hit && tries < 100000; tries++) hit = runChange(h.files, h.sizeMult, rng);
      if (!hit) hit = { file: h.files[0], chain: [serviceOf[h.files[0]]] };
      addIncident(hit, Date.parse(c.at) + int(2, 70) * 3600000, ++incNum);
      incidentId = `inc-${incNum}`;
    }
    labels[c.id] = { causedIncident: positive.has(i), incidentId, pIncident: r3(pInc[i]), size: h.size, outOfScope: h.outOfScope };
  });
  incidents.sort((a, b) => a.at.localeCompare(b.at));

  const workspace = {
    _note: 'SYNTHETIC replay workspace generated by scripts/replay-gen.mjs. Fictional services, people, tickets and incidents. Contains no ground-truth labels: see data/replay-labels.json.',
    seed,
    nodes,
    edges,
    incidents,
    changes,
  };
  const answerKey = {
    _note: 'SYNTHETIC answer key for the blind replay. Read only AFTER verdicts are recorded (scripts/replay-eval.mjs).',
    seed,
    hidden: { fragility, propensity, customerFacing: [...customerFacing].sort(), crossFormula: '0.1 + 0.75 * fragility[consumer]', surface: SURFACE },
    labels,
  };
  return { workspace, labels: answerKey };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  // Seed: first CLI argument, else REPLAY_SEED, else the tuning seed. Only the seed changes; the hidden model does not.
  const seed = Number(process.argv[2] || process.env.REPLAY_SEED || DEFAULT_SEED);
  if (!Number.isInteger(seed)) throw new Error(`seed must be an integer, got ${process.argv[2] || process.env.REPLAY_SEED}`);
  const { workspace, labels } = generate(seed);
  mkdirSync(join(root, 'data'), { recursive: true });
  writeFileSync(join(root, 'data', 'replay-workspace.json'), JSON.stringify(workspace, null, 1) + '\n');
  writeFileSync(join(root, 'data', 'replay-labels.json'), JSON.stringify(labels, null, 1) + '\n');
  const pos = Object.values(labels.labels).filter((l) => l.causedIncident).length;
  console.log(`replay workspace: ${workspace.nodes.length} nodes, ${workspace.edges.length} edges, ${workspace.changes.length} changes, ${workspace.incidents.length} incidents (${pos} caused by replayed changes); seed ${seed}`);
}
