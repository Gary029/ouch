import { invoke, view, realtime, router } from '@forge/bridge';
import { mount3d, webglAvailable } from './view3d.js';

// Let the --ds tokens follow the user's Jira theme (light or dark).
view.theme?.enable?.().catch?.(() => {});

const $ = (id) => document.getElementById(id);
const HIGH = new Set(['customer', 'incident', 'decision', 'goal']);
const TITLE = { stop: 'Stop', warn: 'Check', pass: 'Go' };
const REASONS_SHOWN = 3;
// Forge's consent error: rethrown by call() so the bridge can show its consent prompt; the panel says so plainly.
const NEEDS_AUTH = 'NEEDS_AUTHENTICATION_ERR';
const CONSENT = 'Ouch needs your permission. Allow access when Jira asks, then try again.';
const isConsent = (e) => e?.name === NEEDS_AUTH || e?.message === NEEDS_AUTH;
const GENERIC = 'Ouch could not read the result. Try again.';
async function call(name, payload) {
  try {
    return await invoke(name, payload);
  } catch (e) {
    if (isConsent(e)) e.consent = true;
    throw e;
  }
}
class BadReply extends Error {}

const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === 'string' ? v : null);
const fin = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const idOf = (v) => (typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)) ? String(v) : null);
const ids = (v) => arr(v).map(idOf).filter((x) => x != null);
/**
 * The assess reply, checked and normalised: anything the panel reads has the shape it expects, and a reply it
 * cannot use at all (no graph) is a BadReply. Unknown optional parts become null rather than crashing a render.
 */
function normalise(raw) {
  const d = obj(raw);
  const g = obj(d?.graph);
  if (!d || !g || !Array.isArray(g.nodes)) throw new BadReply('assess reply has no graph.nodes array');
  const nodes = g.nodes.filter((n) => obj(n) && idOf(n.id) != null).map((n) => ({
    ...n, id: idOf(n.id), type: str(n.type), label: n.label == null ? null : String(n.label), hops: fin(n.hops), ...(n.shared === true ? { shared: true } : {}),
  }));
  const known = new Set(nodes.map((n) => n.id));
  const edges = arr(g.edges).filter((e) => obj(e) && known.has(idOf(e.from)) && known.has(idOf(e.to))).map((e) => ({ ...e, from: idOf(e.from), to: idOf(e.to) }));
  const issueKey = idOf(d.issueKey);
  if (!issueKey || !known.has(issueKey)) throw new BadReply('assess reply has no epicentre node');
  const counts = {};
  for (const [k, c] of Object.entries(obj(d.hitCounts) || {})) if (typeof c === 'number' && Number.isFinite(c) && c > 0) counts[k] = Math.round(c);
  const score = fin(typeof d.score === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(d.score) ? Number(d.score) : d.score);
  const b = obj(d.breach);
  const path = b ? ids(b.path) : [];
  const lanesIn = obj(d.lanes);
  const lane = (l) => (obj(l) ? { ...l, agent: obj(l.agent) ? { accountId: str(l.agent.accountId), name: str(l.agent.name) } : null, itemKey: idOf(l.itemKey), shared: ids(l.shared), nodes: ids(l.nodes), heldSince: fin(l.heldSince), since: fin(l.since) } : null);
  const c = obj(d.collision);
  const h = obj(d.handoff);
  const dl = obj(d.delegation);
  const bd = obj(d.breakdown);
  return {
    ...d,
    issueKey,
    graph: { nodes, edges },
    verdict: str(d.verdict) ?? 'unknown',
    score: score == null ? null : Math.min(100, Math.max(0, score)),
    reasons: arr(d.reasons).filter((r) => typeof r === 'string' && r.trim()),
    hitCounts: counts,
    handTo: str(d.handTo),
    breach: b ? { ...b, reason: str(b.reason), path: path.length ? path : null } : null,
    incidents: arr(d.incidents).filter(obj),
    stale: Array.isArray(d.stale) ? d.stale : null,
    lanes: lanesIn ? { holding: lane(lanesIn.holding), overlapping: arr(lanesIn.overlapping).map(lane).filter(Boolean) } : null,
    collision: c ? { ...c, with: obj(c.with) ? { agentAccountId: str(c.with.agentAccountId), itemKey: idOf(c.with.itemKey) } : {}, shared: ids(c.shared), heldSince: fin(c.heldSince), approved: c.approved === true } : null,
    handoff: h ? { ...h, person: obj(h.person), agent: obj(h.agent) && idOf(h.agent.itemKey) ? { ...h.agent, itemKey: idOf(h.agent.itemKey), name: str(h.agent.name) } : null } : null,
    delegation: dl ? { chain: arr(dl.chain), text: dl.text == null ? '' : String(dl.text), rejected: dl.rejected == null ? null : String(dl.rejected) } : null,
    breakdown: bd && [bd.base, bd.incidents, bd.breach].every((x) => fin(x) != null) ? bd : null,
  };
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Copy: real plurals and grouped numbers, never "item(s)".
const plural = new Intl.PluralRules('en');
const num = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const NOUN = {
  work: ['work item', 'work items'], code: ['code change', 'code changes'], service: ['service', 'services'], customer: ['customer', 'customers'],
  incident: ['incident', 'incidents'], decision: ['decision', 'decisions'], goal: ['goal', 'goals'], page: ['page', 'pages'],
  person: ['person', 'people'], agent: ['agent', 'agents'], node: ['node', 'nodes'], hop: ['hop', 'hops'], item: ['item', 'items'],
};
function count(n, noun) {
  const [one, other] = NOUN[noun] ?? [noun, `${noun}s`];
  return `${num.format(n)} ${plural.select(n) === 'one' ? one : other}`;
}
const tidy = (reason) => String(reason).replace(/(\d[\d,]*)\s+([A-Za-z]+)\(s\)/g, (_, n, w) => count(Number(n.replace(/,/g, '')), w.toLowerCase()));

// The engine can name one node in several reasons ("Outside clearance: reaches decision X in 1 hop" and
// "Reaches X in 1 hop"). Show each node once: keep the most informative reason (breach > incident path >
// reach) and fold the hop count into it. Engine strings are left alone; this is display only.
const HOPS_TAIL = /\s+in\s+(\d[\d,]*)\s+hops?(?:\(s\))?$/;
const toNum = (s) => Number(String(s).replace(/,/g, ''));
function mergeReasons(d) {
  const nodes = d.graph?.nodes || [];
  const byId = new Map(nodes.map((n) => [String(n.id), n]));
  const byLabel = new Map();
  for (const n of nodes) if (n.label != null && !byLabel.has(String(n.label))) byLabel.set(String(n.label), n);
  const keyOf = (name, idHint) => (idHint != null && byId.has(String(idHint)) ? String(idHint) : byLabel.get(name)?.id ?? `label:${name}`);
  const items = (d.reasons || []).map((raw, i) => {
    const text = String(raw ?? '');
    let m;
    if (text.startsWith('Outside clearance:') && d.breach?.path?.length > 1) {
      return { i, text, kind: 0, key: String(d.breach.path[d.breach.path.length - 1]), hops: d.breach.path.length - 1 };
    }
    if ((m = text.match(/^Same path as (.+?) \(\d+% of its path/))) {
      const inc = (d.incidents || []).find((x) => x?.label != null && text.startsWith(`Same path as ${x.label} (`));
      const name = inc ? String(inc.label) : m[1];
      return { i, text, kind: 1, key: keyOf(name, inc?.id), name };
    }
    if ((m = text.match(/^Reaches (.+) in (\d[\d,]*) hops?(?:\(s\))?$/))) return { i, text, kind: 2, key: keyOf(m[1]), name: m[1], hops: toNum(m[2]) };
    return { i, text, kind: 3, key: null };
  });
  const groups = new Map();
  for (const it of items) if (it.key) (groups.get(it.key) || groups.set(it.key, []).get(it.key)).push(it);
  const out = [];
  for (const it of items) {
    const group = it.key ? groups.get(it.key) : [it];
    const best = group.reduce((a, b) => (b.kind < a.kind ? b : a));
    if (best !== it) continue;
    let text = it.text;
    if (group.length > 1) {
      const hops = group.find((g) => g.hops != null)?.hops ?? byId.get(it.key)?.hops;
      if (it.kind === 0 && HOPS_TAIL.test(text)) text = text.replace(HOPS_TAIL, (_, n) => ` (${count(toNum(n), 'hop')})`);
      else if (it.kind === 1 && hops != null) text = text.replace(`Same path as ${it.name} (`, `Same path as ${it.name}, ${count(hops, 'hop')} (`);
    }
    const node = it.key && !it.key.startsWith('label:') ? it.key : null;
    const hops = group.find((g) => g.hops != null)?.hops ?? (node ? byId.get(node)?.hops : null);
    out.push({ text: tidy(text), node, kind: it.kind, name: node ? String(byId.get(node)?.label ?? it.name ?? '') : it.name, type: node ? byId.get(node)?.type : null, hops });
  }
  return out;
}

// One plain sentence that leads the verdict, built from the strongest reasons. The coloured title right above
// it already says Stop / Check, so the sentence does not repeat it.
const shortName = (name, type) => {
  let s = String(name ?? '').replace(/^[A-Z][A-Z0-9_]{0,9}-\d+\s+/, '');
  if (type) s = s.replace(new RegExp(`^${type}:\\s*`, 'i'), '');
  return s.length > 40 ? s.slice(0, 39) + '…' : s;
};
function phrase(r) {
  const name = shortName(r.name, r.type);
  if (r.kind === 1) return /^[A-Z][A-Z0-9_]{0,9}-\d+/.test(String(r.name)) ? `the path of past incident ${String(r.name).split(/\s+/)[0]}` : 'a past incident’s path';
  if (r.kind !== 0 && r.kind !== 2) return null;
  if (!name) return null;
  const away = r.kind === 0 && r.hops != null ? ` ${count(r.hops, 'hop')} away` : '';
  if (r.type === 'customer' && /^\d/.test(name)) return `${name}${away}`;
  if (r.type === 'customer') return `customer "${name}"${away}`;
  return `the ${r.type || 'item'} "${name}"${away}`;
}
function leadSentence(d, merged) {
  const kind = (typeof d.actor === 'string' ? d.actor : d.actor?.kind) || actorKind;
  const agent = kind === 'agent';
  if (agent && d.paused) return 'An admin paused the AI agent on this item, so Ouch stops its changes.';
  const outside = (d.reasons || []).some((r) => String(r).startsWith('Outside clearance:')) && !(d.breach?.path?.length > 1);
  const parts = [];
  // The lane line is folded in here: another AI agent's lane this change would reach (not once a person approved sharing it).
  if (d.collision && !d.collision.approved && agent) parts.push(`another AI agent's lane on ${keyText(d, d.collision.with?.itemKey)}`);
  else if (!d.collision && d.lanes?.overlapping?.length) parts.push(`another AI agent's lane on ${keyText(d, otherLane(d)?.itemKey)}`);
  if (outside) parts.push('work outside its assignment');
  for (const r of merged) {
    if (parts.length >= 2) break;
    const p = phrase(r);
    if (p && !parts.includes(p)) parts.push(p);
  }
  if (!parts.length) {
    const total = Object.values(d.hitCounts || {}).reduce((a, c) => a + (c > 0 ? c : 0), 0);
    if (!total) return '';
    parts.push(count(total, 'item'));
  }
  const what = parts.join(' and ');
  return agent ? `An AI agent changing this would reach ${what}.` : `This change reaches ${what}.`;
}

// ---------- lanes: another AI agent working on the same part of the graph ----------
const KEYISH = /^([A-Z][A-Z0-9_]{0,9}-\d+)\b/;
const nodeOf = (d, id) => (d.graph?.nodes || []).find((n) => String(n.id) === String(id));
/** A work item's key as people read it: the id itself in Jira, or the key at the start of its label. */
function keyText(d, id) {
  if (id == null) return 'another work item';
  const s = String(id);
  if (KEYISH.test(s)) return s;
  const m = KEYISH.exec(String(nodeOf(d, s)?.label ?? ''));
  return m ? m[1] : s;
}
const nameOf = (d, id) => shortName(nodeOf(d, id)?.label ?? id, nodeOf(d, id)?.type);
function listNames(d, ids) {
  const names = [...new Set((ids || []).map((id) => nameOf(d, id)))];
  const shown = names.slice(0, 3);
  if (names.length > 3) shown.push(`${num.format(names.length - 3)} more`);
  return shown.length <= 1 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}
const hhmm = (ms) => (Number.isFinite(ms) ? ` since ${new Date(ms).toISOString().slice(11, 16)} UTC` : '');
/** The other lane whose epicentre the 3D view pulses: the collision's lane, else the first overlap. */
function otherLane(d) {
  const over = Array.isArray(d.lanes?.overlapping) ? d.lanes.overlapping : [];
  const hit = d.collision ? over.find((o) => o.itemKey === d.collision.with?.itemKey) : null;
  return hit || over[0] || null;
}
function laneLine(d) {
  const over = Array.isArray(d.lanes?.overlapping) ? d.lanes.overlapping : [];
  const hold = d.lanes?.holding || null;
  const c = d.collision || null;
  if (!hold && !over.length && !c) return '';
  const agentName = (a) => a?.name || 'another AI agent';
  if (c || (!hold && over.length)) {
    const o = otherLane(d);
    const item = keyText(d, c?.with?.itemKey ?? o?.itemKey);
    const since = hhmm(o?.heldSince ?? c?.heldSince);
    const shared = listNames(d, c?.shared ?? o?.shared);
    const others = over.length - 1;
    return `Lane held by ${agentName(o?.agent)} on ${item}${since}.${shared ? ` Shared: ${shared}.` : ''}${others > 0 ? ` ${others === 1 ? '1 more lane overlaps' : `${num.format(others)} more lanes overlap`}.` : ''}${c?.approved ? ' A person approved sharing this lane.' : ''}`;
  }
  const mine = `This item holds the lane${hold.agent?.name ? ` for ${hold.agent.name}` : ''}${hhmm(hold.since)}.`;
  if (!over.length) return mine;
  const o = over[0];
  return `${mine} ${agentName(o.agent)} on ${keyText(d, o.itemKey)} overlaps it${o.shared?.length ? ` on ${listNames(d, o.shared)}` : ''}${over.length > 1 ? `, and ${num.format(over.length - 1)} more` : ''}.`;
}
const isLaneReason = (t) => /^(For information: overlaps|Overlaps) /.test(String(t));
function delegationLine(d) {
  const g = d.delegation;
  if (!g) return '';
  if (g.rejected) return { text: `Delegation refused: ${String(g.rejected).replace(/\.$/, '')}.`, bad: true };
  const parts = String(g.text || '').split(' acting for ');
  if (parts.length < 2) return '';
  const n = parts.length;
  return { text: `Acting for ${parts.slice(1).join(', acting for ')}: clearance narrowed to ${n === 2 ? 'both' : `all ${num.format(n)}`}.`, bad: false };
}

// Optional context from the resolver: who the change was assessed as, and what an agent's clearance is
// anchored on. Accepts actor as { kind, reason } or as a kind string with assessedAs, and clearance.basis
// as prose or as a source code. Shown only for agent checks; a person's verdict stays as it was.
const BASIS = { task: 'the agent’s task', assignee: 'assigned to the agent', caller: 'assigned to you' };
function whoLine(d) {
  const kind = typeof d.actor === 'string' ? d.actor : d.actor?.kind;
  const c = d.clearance && typeof d.clearance === 'object' ? d.clearance : null;
  if (kind !== 'agent' && !c) return '';
  const head = kind === 'agent' ? 'Agent check' : kind === 'human' ? 'Person check' : 'Check';
  if (!c) {
    const why = String(d.actor?.reason ?? d.assessedAs ?? '').replace(/^[^:]*:\s*/, '');
    return why ? `${head} (${why})` : head;
  }
  const anchors = Array.isArray(c.anchors) ? c.anchors.filter((x) => x != null && x !== '').map(String) : [];
  if (!anchors.length) return `${head}: ${c.note || 'no assigned work found, so every change is outside clearance'}`;
  const list = anchors.length > 3 ? `${anchors.slice(0, 3).join(', ')} and ${num.format(anchors.length - 3)} more` : anchors.join(', ');
  const basis = c.basis ? BASIS[c.basis] ?? String(c.basis) : '';
  return `${head}, clearance anchored on ${list}${basis ? ` (${basis})` : ''}`;
}

const motion = matchMedia('(prefers-reduced-motion: reduce)');
let reduce = motion.matches;
motion.addEventListener?.('change', (e) => (reduce = e.matches));

let actorKind = 'human';
let last = null;
let timers = [];
let seq = 0;
let drawnWidth = 0;

function clearStamp() {
  document.querySelectorAll('.stamp').forEach((s) => s.remove());
}
function showStamp() {
  clearStamp();
  const s = document.createElement('div');
  s.className = 'stamp';
  s.setAttribute('aria-hidden', 'true'); // the verdict box already says "Stopped"
  s.textContent = 'Stopped';
  $('viz').appendChild(s);
}

const v3 = webglAvailable() ? mount3d($('gl'), $('labels'), { onStop: showStamp }) : null;
window.__ouch3d = v3; // read by the UI tests (probe)

function showViz(on) {
  $('stage').hidden = !(on && v3);
  if (on && !v3) $('g').removeAttribute('hidden');
  else $('g').setAttribute('hidden', '');
  $('replay').hidden = !on;
  if (on) $('empty').hidden = true;
}

// Nothing linked reaches anything Ouch guards: a short note instead of a 3D box with one lonely node. The demo link
// shows only when the resolver says which work item the demo data made (demoKey); the hint tells admins where to load it.
function showEmpty(d) {
  const box = $('empty');
  const demo = str(d.demoKey) ?? str(d.demo?.key) ?? str(d.demo?.epicenter);
  const here = keyText(d, d.issueKey);
  const link = demo && KEYISH.test(demo) && demo !== here && router?.navigate;
  const admin = pauseInfo.admin && router?.navigate;
  box.innerHTML = `<p class="emptytitle">Nothing linked to this work item reaches anything Ouch guards.</p>
    ${link ? `<p><button type="button" class="link inline" id="demolink">See Ouch on the demo item</button><span class="muted"> (${esc(demo)})</span></p>` : ''}
    <p class="muted emptyhint">${admin ? 'Jira admins can load demo data in <button type="button" class="link inline" id="getstarted">Ouch: get started</button>.' : 'Jira admins can load demo data in Ouch: get started.'}</p>`;
  $('demolink')?.addEventListener('click', () => router.navigate(`/browse/${encodeURIComponent(demo)}`)?.catch?.(() => {}));
  $('getstarted')?.addEventListener('click', () => router.navigate({ target: 'module', moduleKey: 'ouch-admin' })?.catch?.(() => {}));
  box.hidden = false;
  $('stage').hidden = true;
  $('g').setAttribute('hidden', '');
  $('replay').hidden = true;
}

// 2D fallback: epicentre in the middle, one ring per hop, unreached nodes on the outer ring.
// Below this width (Jira's issue view with its right sidebar is about 340px) the panel labels only the
// epicentre, the breach path and the top high-risk nodes, and keeps labels short.
const NARROW = 420;
function labelSet(data, narrow) {
  const key = data.issueKey;
  const path = storyPath(data) || [];
  const reached = new Map((data.graph?.nodes || []).map((n) => [String(n.id), n]));
  const set = new Set([key, ...path].map(String));
  // Nodes another agent's lane also holds always get a label: they are where two changes meet.
  for (const n of reached.values()) if (n.shared) set.add(String(n.id));
  if (!narrow) {
    for (const n of reached.values()) if (n.hops != null && HIGH.has(n.type)) set.add(String(n.id));
    return set;
  }
  // Top high-risk: the nodes the reasons name, in reason order; else the nearest high-risk nodes.
  const named = mergeReasons(data).map((r) => r.node).filter((id) => id && reached.get(id)?.hops != null);
  const nearest = [...reached.values()].filter((n) => n.hops != null && HIGH.has(n.type)).sort((a, b) => a.hops - b.hops).map((n) => String(n.id));
  let extra = 0;
  for (const id of [...named, ...nearest]) {
    if (extra >= 2) break;
    if (!set.has(id)) set.add(id), extra++;
  }
  return set;
}

/**
 * The path the 3D and 2D views draw thick: the breach path when an AI agent is outside its clearance, else (for a
 * Check or Stop) the shortest path to the nearest high-risk node the reasons name. Null when there is nothing to tell.
 */
function storyPath(d) {
  if (d.breach?.path?.length > 1) return d.breach.path.map(String);
  if (d.verdict !== 'warn' && d.verdict !== 'stop') return null;
  const byId = new Map((d.graph?.nodes || []).map((n) => [String(n.id), n]));
  const named = mergeReasons(d).map((r) => r.node).filter((id) => id && id !== d.issueKey && byId.get(id)?.hops != null);
  const high = named.filter((id) => HIGH.has(byId.get(id).type));
  const pool = high.length ? high : named;
  if (!pool.length) return null;
  const target = pool.reduce((a, b) => (byId.get(b).hops < byId.get(a).hops ? b : a));
  const adj = new Map();
  for (const e of d.graph.edges || []) {
    (adj.get(e.from) || adj.set(e.from, []).get(e.from)).push(e.to);
    (adj.get(e.to) || adj.set(e.to, []).get(e.to)).push(e.from);
  }
  const prev = new Map([[d.issueKey, null]]);
  const queue = [d.issueKey];
  while (queue.length && !prev.has(target)) {
    const id = queue.shift();
    for (const nb of adj.get(id) || []) if (!prev.has(nb)) prev.set(nb, id), queue.push(nb);
  }
  if (!prev.has(target)) return null;
  const path = [];
  for (let id = target; id != null; id = prev.get(id)) path.unshift(id);
  return path.length > 1 ? path : null;
}
/** Nothing but the work item itself is reached: the views show a short empty state instead of a lone node. */
const nothingReached = (d) => !(d.graph?.nodes || []).some((n) => n.id !== d.issueKey && n.hops != null);

function layout(nodes, w, h, key) {
  const cx = w / 2, cy = h / 2;
  const hopOf = (n) => (n.id === key ? 0 : n.hops ?? null);
  const maxHop = Math.max(1, ...nodes.map((n) => hopOf(n) ?? 0));
  const R = Math.max(0, Math.min(w / 2 - (w < NARROW ? 50 : 90), h / 2 - 24));
  const rings = {};
  for (const n of nodes) (rings[hopOf(n) ?? maxHop + 1] ||= []).push(n);
  const pos = {};
  const ringCount = maxHop + 1;
  for (const [k, list] of Object.entries(rings)) {
    const r = Number(k) === 0 ? 0 : (R * Number(k)) / ringCount;
    list.sort((a, b) => (a.type ?? '').localeCompare(b.type ?? '') || String(a.id).localeCompare(String(b.id)));
    list.forEach((n, i) => {
      const a = (2 * Math.PI * i) / list.length + Number(k) * 0.6;
      pos[n.id] = [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    });
  }
  return { pos, hopOf, rings: Object.keys(rings).map(Number).filter((k) => k > 0).map((k) => (R * k) / ringCount), cx, cy };
}

function draw(data) {
  timers.forEach(clearTimeout);
  timers = [];
  clearStamp();
  const svg = $('g');
  const w = svg.clientWidth || 600;
  drawnWidth = w;
  if (w < 120) {
    svg.innerHTML = '';
    return;
  }
  const h = Math.max(300, Math.min(520, Math.round(w * 0.75)));
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('height', h);
  const key = data.issueKey;
  const nodes = data.graph.nodes;
  const { pos, hopOf, rings, cx, cy } = layout(nodes, w, h, key);
  const path = storyPath(data) || [];
  const onPath = new Set(path);
  const narrow = w < NARROW;
  svg.dataset.tone = data.verdict === 'stop' ? 'red' : 'amber';
  const labelled = labelSet(data, narrow);
  for (const id of path) labelled.add(String(id));
  const maxChars = narrow ? 24 : 40;
  const pathEdge = new Set(path.slice(1).flatMap((b, i) => [`${path[i]}\n${b}`, `${b}\n${path[i]}`]));
  let html = rings.map((r) => `<circle class="ring" cx="${cx}" cy="${cy}" r="${r}"/>`).join('');
  html += data.graph.edges
    .filter((e) => pos[e.from] && pos[e.to])
    .map((e) => `<line data-a="${esc(e.from)}" data-b="${esc(e.to)}"${pathEdge.has(`${e.from}\n${e.to}`) ? ' data-breach="1"' : ''} x1="${pos[e.from][0]}" y1="${pos[e.from][1]}" x2="${pos[e.to][0]}" y2="${pos[e.to][1]}"/>`)
    .join('');
  html += nodes.map((n) => {
    const [x, y] = pos[n.id];
    const r = n.id === key ? 8 : HIGH.has(n.type) ? 6 : 4.5;
    const name = String(n.label ?? n.id);
    // Label only what matters; everything else keeps its name in the tooltip.
    const named = labelled.has(String(n.id));
    const left = x < cx - 4;
    const room = left ? x - r - 6 : w - (x + r + 6);
    const text = named && room > 24
      ? `<text x="${left ? x - r - 4 : x + r + 4}" y="${y + 4}" text-anchor="${left ? 'end' : 'start'}" data-room="${room}" data-rank="${n.id === key ? 0 : onPath.has(n.id) ? 1 : 1 + (n.hops ?? 9)}">${esc(name.length > maxChars ? name.slice(0, maxChars - 1) + '…' : name)}</text>`
      : '';
    return `<g class="n${n.shared ? ' sh' : ''}" data-id="${esc(n.id)}"><circle cx="${x}" cy="${y}" r="${r}"/>${text}<title>${esc(n.type ?? 'item')}: ${esc(name)}${n.shared ? ' (also in another AI agent\'s lane)' : ''}</title></g>`;
  }).join('');
  svg.innerHTML = html;
  // Truncate each label to the space it has.
  for (const t of svg.querySelectorAll('text[data-room]')) {
    const room = Number(t.dataset.room);
    let s = t.textContent;
    while (s.length > 1 && t.getComputedTextLength() > room) {
      s = s.slice(0, -2) + '…';
      t.textContent = s;
    }
  }
  // Drop labels that would sit on top of a more important one (epicentre, breach path, nearer hops first).
  const kept = [];
  const texts = [...svg.querySelectorAll('text[data-room]')].map((t) => ({ t, rank: Number(t.dataset.rank), b: t.getBBox() })).sort((a, b) => a.rank - b.rank);
  for (const { t, b } of texts) {
    if (kept.some((k) => b.x < k.x + k.width + 2 && k.x < b.x + b.width + 2 && b.y < k.y + k.height && k.y < b.y + b.height)) t.remove();
    else kept.push(b);
  }
  const hops = {};
  for (const n of nodes) {
    const hop = hopOf(n);
    if (hop != null) (hops[hop] ||= []).push(n);
  }
  const order = Object.keys(hops).map(Number).sort((a, b) => a - b);
  for (const hop of order) timers.push(setTimeout(() => lightHop(svg, hops[hop], hop === 0, key), reduce ? 0 : hop * 450));
  const endHop = path.length ? Math.max(1, path.length - 1) : order[order.length - 1] ?? 0;
  timers.push(setTimeout(() => {
    svg.querySelectorAll('line[data-breach]').forEach((l) => l.classList.add('breach'));
    if (data.verdict === 'stop') showStamp();
  }, reduce ? 0 : endHop * 450 + 150));
}

function lightHop(svg, nodes, isEpicenter) {
  for (const n of nodes) {
    const g = svg.querySelector(`.n[data-id="${CSS.escape(n.id)}"]`);
    if (g) g.classList.add(isEpicenter ? 'ep' : HIGH.has(n.type) ? 'hi' : 'lo');
  }
  const on = new Set([...svg.querySelectorAll('.n.hi,.n.lo,.n.ep')].map((g) => g.dataset.id));
  svg.querySelectorAll('line').forEach((l) => l.classList.toggle('on', on.has(l.dataset.a) && on.has(l.dataset.b)));
}

function verdict(d) {
  const box = $('verdict');
  const known = Object.hasOwn(TITLE, d.verdict);
  const merged = mergeReasons(d);
  const lane = laneLine(d);
  // The lead sentence already names another agent's lane; the lane's own reason lines would repeat it.
  const reasons = merged.map((r) => r.text).filter((t) => !(lane && isLaneReason(t)));
  const lead = known && d.verdict !== 'pass' ? leadSentence(d, merged) : '';
  const shown = reasons.slice(0, REASONS_SHOWN);
  const total = Object.values(d.hitCounts || {}).reduce((a, c) => a + (c > 0 ? c : 0), 0);
  box.className = known ? `verdict ${d.verdict}` : 'verdict';
  box.innerHTML = `<div class="vt"><b class="word">${known ? TITLE[d.verdict] : 'Risk checked'}</b>${Number.isFinite(d.score) ? `<span class="score">Risk ${num.format(d.score)}/100</span>` : ''}</div>
    ${lead ? `<p class="lead">${esc(lead)}</p>` : ''}
    ${shown.length ? `<ul>${shown.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : total || nothingReached(d) ? '' : '<p class="muted none">Nothing else depends on this work item.</p>'}`;
  details(d, { lane, rest: reasons.slice(REASONS_SHOWN) });
}

// Everything that is not the verdict: who it was checked as, lanes, delegation, counts, the rest of the reasons,
// the reviewer's source, an AI agent that could take it, and the score breakdown. Behind one "Details".
function details(d, { lane = '', rest = [] } = {}) {
  const info = $('info');
  if (!d) {
    info.innerHTML = '';
    $('foot').textContent = '';
    return;
  }
  const counts = Object.entries(d.hitCounts || {})
    .filter(([, c]) => c > 0)
    .sort(([a], [b]) => HIGH.has(b) - HIGH.has(a))
    .map(([t, c]) => `<span class="c">${esc(count(c, t))}</span>`)
    .join(' · ');
  const who = whoLine(d);
  const dele = delegationLine(d);
  const risky = d.verdict === 'warn' || d.verdict === 'stop';
  const src = risky && d.handTo ? SOURCE_TEXT[d.teamwork?.source] : null;
  const ag = d.verdict === 'stop' ? d.handoff?.agent : null;
  let agent = '';
  if (ag) {
    const k = keyText(d, ag.itemKey);
    const link = KEYISH.test(k) && router?.navigate;
    agent = `<p class="alt">An AI agent cleared for this change: ${link ? `<button type="button" class="keylink" id="handagent">${esc(k)}</button>` : esc(k)}${ag.name ? ` (${esc(ag.name)})` : ''}</p>`;
  }
  const stale = d.stale?.length || 0;
  info.innerHTML = `${who ? `<p class="muted who">${esc(who)}</p>` : ''}
    ${lane ? `<div class="lane"><span class="lanemark" aria-hidden="true"></span><span>${esc(lane)}</span></div>` : ''}
    ${dele ? `<p class="muted dele${dele.bad ? ' bad' : ''}">${esc(dele.text)}</p>` : ''}
    ${counts ? `<p class="muted counts">${counts}</p>` : ''}
    ${rest.length ? `<ul class="rest">${rest.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
    ${src ? `<p class="muted src">${src}</p>` : ''}
    ${agent}
    ${stale ? `<p class="hand">${stale === 1 ? '1 item is' : `${num.format(stale)} items are`} still built on an older version of this decision</p>` : ''}`;
  $('handagent')?.addEventListener('click', () => router.navigate(`/browse/${encodeURIComponent($('handagent').textContent)}`)?.catch?.(() => {}));
  const b = d.breakdown;
  $('foot').textContent = b ? `Score: graph ${num.format(b.base)} + incident path ${num.format(b.incidents)} + clearance ${num.format(b.breach)}` : '';
}

// ---------- actions: one primary action per state ----------
let approvalState = { approved: false, assignedToAgent: false };
// The assigned AI agent's kill switch, and whether the signed-in user is a Jira admin (agentPause status).
let pauseInfo = { admin: false, paused: false };
let asked = null; // reviewer name once asked on this page
let busy = false;
// The action control the person last used: after a re-render, focus goes to it or its counterpart, never to body.
let pendingFocus = null;
const FOCUS_NEXT = { approve: ['undo', 'approve'], undo: ['approve', 'undo'], ask: ['ask'], pause: ['resume', 'pause'], resume: ['pause', 'resume'] };
function restoreFocus(id) {
  for (const c of FOCUS_NEXT[id] || [id]) {
    const el = $(c);
    if (el && !el.disabled && !el.closest('[hidden]')) return el.focus();
  }
  $('actmsg').focus();
}

function say(text, bad = false) {
  const m = $('actmsg');
  m.textContent = text;
  m.classList.toggle('bad', bad);
}

// Where the suggested reviewer comes from (teamwork.js resolveReviewer on the backend).
const SOURCE_TEXT = { 'teamwork-graph': 'Reviewer suggested from recent work in Teamwork Graph', jira: 'Reviewer suggested from linked work in Jira' };

function actions(d) {
  const box = $('actions');
  const inside = box.contains(document.activeElement) && document.activeElement.id ? document.activeElement.id : null;
  const want = inside || pendingFocus;
  const risky = d && (d.verdict === 'warn' || d.verdict === 'stop');
  const name = d?.handTo ? String(d.handTo) : '';
  const short = name.length > 32 ? name.slice(0, 31) + '…' : name;
  const assigned = approvalState.assignedToAgent;
  const forAgent = assigned || actorKind === 'agent';
  const canApprove = risky && forAgent;
  const paused = !!d && forAgent && (pauseInfo.paused || !!d.paused);
  const tryLink = actorKind === 'agent' ? '<button type="button" class="link" id="trybtn" title="Ouch\'s own app account tries to move this to In Progress, the way an AI agent would. Your own moves are never blocked.">See what Jira does</button>' : '';
  const ask = (label) => (asked ? '<button type="button" id="ask" disabled>Review requested</button>' : `<button type="button" id="ask"${label.primary ? ' class="primary"' : ''}>${esc(label.text)}</button>`);
  const parts = [];
  if (!d) {
    // nothing to act on
  } else if (paused) {
    parts.push('<p class="state">Agent paused</p>');
    if (pauseInfo.admin && assigned) parts.push('<button type="button" id="resume">Resume</button>');
  } else if (canApprove && approvalState.approved) {
    parts.push('<p class="state">Approved by you<span aria-hidden="true"> ·</span></p><button type="button" class="link" id="undo" aria-label="Undo approval">Undo</button>', tryLink);
  } else if (canApprove) {
    parts.push('<button type="button" id="approve" class="primary">Approve for this agent</button>');
    if (name) parts.push(ask({ text: `Ask ${short}` }));
    parts.push(tryLink);
    if (pauseInfo.admin && assigned && d.verdict === 'stop') parts.push('<button type="button" class="link" id="pause">Pause this agent</button>');
  } else if (risky && name) {
    parts.push(ask({ text: `Ask ${short} to review`, primary: true }));
  }
  box.innerHTML = parts.filter(Boolean).join('');
  box.hidden = !box.innerHTML;
  if (box.hidden && !busy) say('');
  for (const b of box.querySelectorAll('button')) b.disabled = b.disabled || busy;
  $('ask')?.addEventListener('click', () => act('ask'));
  $('approve')?.addEventListener('click', () => act('approve'));
  $('undo')?.addEventListener('click', () => act('undo'));
  $('pause')?.addEventListener('click', () => act('pause'));
  $('resume')?.addEventListener('click', () => act('resume'));
  $('trybtn')?.addEventListener('click', () => tryMove('move'));
  if (want && !busy) {
    restoreFocus(want);
    pendingFocus = null;
  }
  renderTry(d);
}

// ---------- "See what Jira does": Ouch's own app account attempts the move, so Jira's validator runs ----------
let tryState = null; // { kind: 'refused' | 'moved' | 'back' | 'guard' | 'error' | 'running', message, to, steps, back, perm }
const GUARD_MISSING = 'Jira let this move through: the Ouch rule isn’t on this workflow yet.';
const NO_MOVE_PERMISSION = 'You need permission to transition this work item to try an AI agent move.';
/** A refusal because the signed-in person may not move the item: said plainly, never as "try again". */
const isPermission = (r) => r?.permission === true || r?.code === 'permission' || r?.reason === 'permission' || r?.status === 403 || /^You need permission\b/.test(str(r?.error) ?? '');
const KEY_IN_TEXT = /\b[A-Z][A-Z0-9_]{1,9}-\d+\b/g;
/** Text with every work item key turned into a button that opens it. */
function withKeyLinks(text) {
  const t = String(text ?? '');
  if (!router?.navigate) return esc(t);
  let out = '';
  let at = 0;
  for (const m of t.matchAll(KEY_IN_TEXT)) {
    out += esc(t.slice(at, m.index)) + `<button type="button" class="keylink" data-key="${esc(m[0])}">${esc(m[0])}</button>`;
    at = m.index + m[0].length;
  }
  return out + esc(t.slice(at));
}
function renderTry(d) {
  const box = $('tryresult');
  const r = !!d && actorKind === 'agent' ? tryState : null;
  let result = '';
  if (r?.kind === 'refused') result = `<div class="refused"><b>Stopped</b><p>${withKeyLinks(r.message)}</p></div>`;
  else if (r?.kind === 'moved') result = `<p class="moved">${withKeyLinks(r.message || `An AI agent's move${r.to ? ` to ${r.to}` : ''} went through: Ouch did not stop it.`)}</p><button type="button" id="moveback">Move back</button>`;
  else if (r?.kind === 'back') result = `<p class="moved">Moved back${r.to ? ` to ${esc(r.to)}` : ''}.</p>`;
  else if (r?.kind === 'guard') {
    // The workflow has no Ouch rule, so Jira let the simulated AI agent through. Ouch moved it back by itself.
    const steps = r.steps?.length ? `<p class="guardhow">To turn it on:</p><ol>${r.steps.map((s) => `<li>${withKeyLinks(s)}</li>`).join('')}</ol>` : '';
    const back = r.back ? `<p class="muted">Ouch moved it back${r.to ? ` to ${esc(r.to)}` : ''}.</p>`
      : `<p>Ouch could not move it back${r.backError ? `: ${esc(r.backError.replace(/\.$/, ''))}` : ''}.</p><button type="button" id="moveback">Move back</button>`;
    result = `<div class="guardmiss"><b>${esc(GUARD_MISSING)}</b>${steps}${back}</div>`;
  } else if (r?.kind === 'error') result = `<p class="tryerr${r.perm ? ' perm' : ''}">${esc(r.message)}</p>`;
  else if (r?.kind === 'running') result = `<p class="muted">${esc(r.message)}</p>`;
  // A re-run re-renders the result: keep keyboard focus where it was (Move back, or a key link).
  const had = document.activeElement?.closest?.('#tryresult') ? document.activeElement : null;
  const hadId = had?.id || null;
  const hadKey = had?.dataset?.key || null;
  box.innerHTML = result;
  $('moveback')?.toggleAttribute('disabled', busy);
  $('moveback')?.addEventListener('click', () => tryMove('back'));
  for (const k of box.querySelectorAll('.keylink')) {
    k.addEventListener('click', () => router.navigate(`/browse/${encodeURIComponent(k.dataset.key)}`)?.catch?.(() => {}));
  }
  if (hadId) $(hadId)?.focus();
  else if (hadKey) box.querySelector(`.keylink[data-key="${CSS.escape(hadKey)}"]`)?.focus();
}

async function tryMove(action) {
  if (busy) return;
  busy = true;
  tryState = { kind: 'running', message: action === 'move' ? 'Trying the move as an AI agent…' : 'Moving it back…' };
  actions(last);
  $('actions').setAttribute('aria-busy', 'true');
  let rerun = false;
  try {
    const r = await call('tryAgentMove', { action });
    if (r?.ok !== true) {
      const perm = isPermission(r);
      tryState = { kind: 'error', perm, message: str(r?.error) || (perm ? NO_MOVE_PERMISSION : 'Could not try the move. Try again.') };
    } else if (r.guardMissing === true && action === 'move') {
      const steps = arr(r.steps).map((x) => str(x) ?? str(x?.text)).filter((x) => x && x.trim()).slice(0, 8);
      const back = r.movedBack !== false;
      tryState = { kind: 'guard', steps, back, to: back ? str(r.backTo) ?? str(r.movedBackTo) : null, backError: back ? null : str(r.backError) };
      rerun = !back;
    } else if (action === 'back') {
      if (r.movedBack === true) {
        tryState = { kind: 'back', to: str(r.to) };
        rerun = true;
      } else tryState = { kind: 'error', message: 'Could not move it back. Try again.' };
    } else if (r.refused === true) tryState = { kind: 'refused', message: str(r.message) || 'Jira refused the move.' };
    else if (r.moved === true) {
      tryState = { kind: 'moved', message: str(r.message), to: str(r.to) };
      rerun = true;
    } else tryState = { kind: 'error', message: 'Could not try the move. Try again.' };
  } catch (e) {
    tryState = { kind: 'error', message: e?.consent || isConsent(e) ? CONSENT : 'Could not try the move. Try again.' };
  } finally {
    busy = false;
    $('actions').removeAttribute('aria-busy');
    actions(last);
    ($('moveback') || $('trybtn'))?.focus();
  }
  if (rerun) run({ keepMessage: true });
}

const WORKING = { ask: 'Asking for a review…', pause: 'Pausing the agent…', resume: 'Resuming the agent…' };
async function act(what) {
  if (busy) return;
  busy = true;
  pendingFocus = what;
  actions(last);
  $('actions').setAttribute('aria-busy', 'true');
  say(WORKING[what] || 'Saving…');
  let rerun = false;
  try {
    const r = what === 'ask' ? await call('askReview', { actorKind })
      : what === 'pause' || what === 'resume' ? await call('agentPause', { action: what })
        : await call('approval', { action: what });
    if (r?.ok !== true) say(str(r?.error) || 'That did not work. Try again.', true);
    else if (what === 'ask') {
      const who = str(r.reviewer)?.trim();
      asked = who || true;
      say(who ? `Asked ${who} to review.` : 'Review requested.');
    } else if (what === 'pause' || what === 'resume') {
      pauseInfo = { ...pauseInfo, paused: r.paused === true };
      tryState = null;
      say(r.paused === true ? 'Agent paused. It cannot move work items until an admin resumes it.' : 'Agent resumed.');
      rerun = true;
    } else {
      approvalState = { ...approvalState, approved: what === 'approve' };
      // A refusal (or a move) from before the approval no longer describes what an agent can do.
      tryState = null;
      say(what === 'approve' ? 'Approved. An AI agent can now move this item.' : 'Approval removed. An AI agent needs a person’s approval again.');
      rerun = true;
    }
  } catch (e) {
    say(e?.consent || isConsent(e) ? CONSENT : 'That did not work. Try again.', true);
  } finally {
    busy = false;
    $('actions').removeAttribute('aria-busy');
    actions(last);
  }
  if (rerun) run({ keepMessage: true });
}

function footer() {
  $('footer').hidden = !(pauseInfo.admin && router?.navigate);
}
$('allact').addEventListener('click', () => router.navigate({ target: 'module', moduleKey: 'ouch-activity' })?.catch?.(() => {}));

async function run({ live = false, keepMessage = false, status = null } = {}) {
  const mine = ++seq;
  $('live').textContent = 'Walking the graph…';
  if (!keepMessage && !live) say('');
  let stage = 'invoke';
  try {
    const approvalP = status ? Promise.resolve(status) : call('approval', { action: 'status' }).catch(() => null);
    const pauseP = call('agentPause', { action: 'status' }).catch(() => null);
    const raw = await call('assess', { actorKind });
    const [st, ps] = await Promise.all([approvalP, pauseP]);
    // A run that is no longer the latest changes nothing, not even the approval state.
    if (mine !== seq) return;
    stage = 'render';
    const d = normalise(raw);
    const before = { verdict: last?.verdict ?? null, approved: approvalState.approved };
    if (st?.ok === true) {
      const next = { approved: st.approved === true, assignedToAgent: st.assignedToAgent === true };
      // A live re-run after the approval changed elsewhere (for example the item was reassigned): the old message is stale.
      if (live && next.approved !== approvalState.approved) say('');
      approvalState = next;
    }
    if (ps?.ok === true) pauseInfo = { admin: ps.admin === true, paused: ps.paused === true };
    footer();
    if (before.verdict !== null && (before.verdict !== d.verdict || before.approved !== approvalState.approved)) tryState = null;
    last = d;
    window.__ouchLast = d;
    verdict(d);
    actions(d);
    clearStamp();
    if (nothingReached(d)) {
      v3?.clear();
      timers.forEach(clearTimeout);
      showEmpty(d);
    } else {
      showViz(true);
      if (v3) v3.show(d, { labels: labelSet, other: otherLane(d), path: storyPath(d) });
      else draw(d);
    }
    $('live').textContent = `${live ? 'Updated live' : 'Live'} · ${count(d.graph.nodes.length, 'node')}`;
  } catch (e) {
    if (mine !== seq) return;
    last = null;
    timers.forEach(clearTimeout);
    clearStamp();
    showViz(false);
    $('empty').hidden = true;
    v3?.clear();
    actions(null);
    details(null);
    $('verdict').className = 'verdict';
    // A failed call shows the backend's message; a reply the panel cannot use shows a generic one (details in the console).
    let text = GENERIC;
    if (isConsent(e) || e?.consent) text = CONSENT;
    else if (stage === 'invoke' && typeof e?.message === 'string' && e.message.trim() && !(e instanceof TypeError)) text = e.message;
    else console.error('Ouch panel: could not use the assess reply', e);
    $('verdict').innerHTML = `<p class="err">${esc(text)}</p>`;
    $('live').textContent = '';
  }
}

function setView(kind) {
  actorKind = kind;
  $('human').setAttribute('aria-pressed', kind === 'human');
  $('agent').setAttribute('aria-pressed', kind === 'agent');
}
for (const id of ['human', 'agent']) {
  $(id).addEventListener('click', () => {
    setView(id);
    run();
  });
}
$('replay').addEventListener('click', () => {
  if (!last || nothingReached(last)) return;
  clearStamp();
  if (v3) v3.replay();
  else draw(last);
});
if (!v3) new ResizeObserver(() => last && !nothingReached(last) && $('g').clientWidth !== drawnWidth && draw(last)).observe($('g'));

(async () => {
  const ctx = await view.getContext().catch(() => null);
  const key = ctx?.extension?.issue?.key;
  // Open in the view that matters: an item assigned to an AI agent opens as that agent's what-if.
  const status = await call('approval', { action: 'status' }).catch(() => null);
  if (status?.ok === true && status.assignedToAgent === true) setView('agent');
  await run({ status });
  if (key) {
    // When an agent is assigned or the item changes, the walker publishes the new verdict here.
    realtime.subscribeGlobal(`ouch-issue-${key}`, (msg) => {
      if (msg?.phase === 'verdict' || msg?.phase === 'lanes') run({ live: true });
    }).catch(() => {});
  }
})();
