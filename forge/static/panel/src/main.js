import { invoke, view, realtime } from '@forge/bridge';
import { mount3d, webglAvailable } from './view3d.js';

// Let the --ds tokens follow the user's Jira theme (light or dark).
view.theme?.enable?.().catch?.(() => {});

const $ = (id) => document.getElementById(id);
const HIGH = new Set(['customer', 'incident', 'decision', 'goal']);
const TITLE = { stop: 'Stopped', warn: 'Check before you ship', pass: 'Safe to go' };
const REASONS_SHOWN = 5;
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

const motion = matchMedia('(prefers-reduced-motion: reduce)');
let reduce = motion.matches;
motion.addEventListener?.('change', (e) => (reduce = e.matches));

let actorKind = 'human';
let last = null;
let timers = [];
let expanded = false;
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

function showViz(on) {
  $('stage').hidden = !(on && v3);
  if (on && !v3) $('g').removeAttribute('hidden');
  else $('g').setAttribute('hidden', '');
  $('replay').hidden = !on;
}

// 2D fallback: epicentre in the middle, one ring per hop, unreached nodes on the outer ring.
function layout(nodes, w, h, key) {
  const cx = w / 2, cy = h / 2;
  const hopOf = (n) => (n.id === key ? 0 : n.hops ?? null);
  const maxHop = Math.max(1, ...nodes.map((n) => hopOf(n) ?? 0));
  const R = Math.max(0, Math.min(w / 2 - 90, h / 2 - 24));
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
  const path = data.breach?.path || [];
  const onPath = new Set(path);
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
    const named = n.id === key || (n.hops != null && HIGH.has(n.type)) || onPath.has(n.id);
    const left = x < cx - 4;
    const room = left ? x - r - 6 : w - (x + r + 6);
    const text = named && room > 24
      ? `<text x="${left ? x - r - 4 : x + r + 4}" y="${y + 4}" text-anchor="${left ? 'end' : 'start'}" data-room="${room}" data-rank="${n.id === key ? 0 : onPath.has(n.id) ? 1 : 1 + (n.hops ?? 9)}">${esc(name.length > 40 ? name.slice(0, 39) + '…' : name)}</text>`
      : '';
    return `<g class="n" data-id="${esc(n.id)}"><circle cx="${x}" cy="${y}" r="${r}"/>${text}<title>${esc(n.type ?? 'item')}: ${esc(name)}</title></g>`;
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
  const counts = Object.entries(d.hitCounts || {}).filter(([, c]) => c > 0).map(([t, c]) => count(c, t)).join(' · ');
  const reasons = (d.reasons || []).map(tidy);
  const shown = expanded ? reasons : reasons.slice(0, REASONS_SHOWN);
  const more = reasons.length - shown.length;
  const stale = d.stale?.length || 0;
  box.className = known ? `verdict ${d.verdict}` : 'verdict';
  box.innerHTML = `<div class="vt"><b>${known ? TITLE[d.verdict] : 'Risk checked'}</b>${Number.isFinite(d.score) ? `<span>Risk ${num.format(d.score)}/100</span>` : ''}</div>
    ${counts ? `<div class="muted">${esc(counts)}</div>` : ''}
    ${shown.length ? `<ul>${shown.map((r) => `<li tabindex="-1">${esc(r)}</li>`).join('')}</ul>` : counts ? '' : '<div class="muted">Nothing else depends on this work item.</div>'}
    ${more > 0 ? `<button type="button" class="more" id="more">Show ${num.format(more)} more</button>` : ''}
    ${d.handTo ? `<div class="hand">Hand to ${esc(d.handTo)}</div>` : ''}
    ${stale ? `<div class="hand">${stale === 1 ? '1 item is' : `${num.format(stale)} items are`} still built on an older version of this decision</div>` : ''}`;
  $('more')?.addEventListener('click', () => {
    expanded = true;
    verdict(d);
    box.querySelectorAll('li')[REASONS_SHOWN]?.focus();
  });
}

async function run({ live = false } = {}) {
  const mine = ++seq;
  $('live').textContent = 'Walking the graph…';
  try {
    const d = await invoke('assess', { actorKind });
    if (mine !== seq) return;
    if (!d?.graph?.nodes) throw new Error('Ouch could not read the graph for this work item.');
    last = d;
    window.__ouchLast = d;
    expanded = false;
    verdict(d);
    clearStamp();
    showViz(true);
    if (v3) v3.show(d);
    else draw(d);
    $('live').textContent = `${live ? 'Updated live' : 'Live'} · ${count(d.graph.nodes.length, 'node')}`;
    const b = d.breakdown;
    $('foot').textContent = b ? `Score: graph ${num.format(b.base)} + incident path ${num.format(b.incidents)} + clearance ${num.format(b.breach)}` : '';
  } catch (e) {
    if (mine !== seq) return;
    last = null;
    timers.forEach(clearTimeout);
    clearStamp();
    showViz(false);
    v3?.clear();
    $('verdict').className = 'verdict';
    $('verdict').innerHTML = `<p class="err">${esc(e?.message || 'Ouch could not read the graph for this work item.')}</p>`;
    $('live').textContent = '';
    $('foot').textContent = '';
  }
}

for (const id of ['human', 'agent']) {
  $(id).addEventListener('click', () => {
    actorKind = id;
    $('human').setAttribute('aria-pressed', id === 'human');
    $('agent').setAttribute('aria-pressed', id === 'agent');
    run();
  });
}
$('replay').addEventListener('click', () => {
  if (!last) return;
  clearStamp();
  if (v3) v3.replay();
  else draw(last);
});
if (!v3) new ResizeObserver(() => last && $('g').clientWidth !== drawnWidth && draw(last)).observe($('g'));

(async () => {
  const ctx = await view.getContext().catch(() => null);
  const key = ctx?.extension?.issue?.key;
  await run();
  if (key) {
    // When an agent is assigned or the item changes, the walker publishes the new verdict here.
    realtime.subscribeGlobal(`ouch-issue-${key}`, (msg) => {
      if (msg?.phase === 'verdict') run({ live: true });
    }).catch(() => {});
  }
})();
