import { invoke, view, realtime } from '@forge/bridge';
import { mount3d, webglAvailable } from './view3d.js';

const use3d = webglAvailable();
let v3 = null;
if (use3d) {
  v3 = mount3d(document.getElementById('gl'), document.getElementById('labels'));
  document.getElementById('replay').addEventListener('click', () => v3.replay());
} else {
  document.getElementById('stage').hidden = true;
  document.getElementById('g').hidden = false;
}

const HIGH = new Set(['customer', 'incident', 'decision', 'goal']);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const NS = 'http://www.w3.org/2000/svg';
let actorKind = 'human';
let issueKey = null;
let timers = [];

function layout(nodes, w, h) {
  const cx = w / 2, cy = h / 2;
  const maxHop = Math.max(1, ...nodes.map((n) => n.hops ?? 0));
  const R = Math.min(w, h) / 2 - 28;
  const rings = {};
  for (const n of nodes) {
    const k = n.hops == null ? maxHop + 1 : n.hops;
    (rings[k] = rings[k] || []).push(n);
  }
  const pos = {};
  const ringCount = maxHop + 1;
  for (const [k, list] of Object.entries(rings)) {
    const r = Number(k) === 0 ? 0 : (R * Number(k)) / ringCount;
    list.sort((a, b) => a.type.localeCompare(b.type) || a.id.localeCompare(b.id));
    list.forEach((n, i) => {
      const a = (2 * Math.PI * i) / list.length + Number(k) * 0.6;
      pos[n.id] = [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    });
  }
  return { pos, rings: Object.keys(rings).map(Number).filter((k) => k > 0).map((k) => (R * k) / ringCount), cx, cy };
}

function draw(data) {
  timers.forEach(clearTimeout);
  timers = [];
  const svg = $('g');
  const w = svg.clientWidth || 600;
  const h = Math.max(300, Math.min(520, Math.round(w * 0.75)));
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('height', h);
  const { pos, rings, cx, cy } = layout(data.graph.nodes, w, h);
  let html = rings.map((r) => `<circle class="ring" cx="${cx}" cy="${cy}" r="${r}"/>`).join('');
  html += data.graph.edges.map((e) => `<line data-a="${esc(e.from)}" data-b="${esc(e.to)}" x1="${pos[e.from][0]}" y1="${pos[e.from][1]}" x2="${pos[e.to][0]}" y2="${pos[e.to][1]}"/>`).join('');
  html += data.graph.nodes.map((n) => {
    const [x, y] = pos[n.id];
    const r = n.id === data.issueKey ? 8 : HIGH.has(n.type) ? 6 : 4.5;
    const label = n.label.length > 30 ? n.label.slice(0, 29) + '…' : n.label;
    const left = x < cx - 4;
    return `<g class="n" data-id="${esc(n.id)}"><circle cx="${x}" cy="${y}" r="${r}"/><text x="${left ? x - r - 4 : x + r + 4}" y="${y + 4}" text-anchor="${left ? 'end' : 'start'}">${esc(label)}</text><title>${esc(n.type)}: ${esc(n.label)}</title></g>`;
  }).join('');
  svg.innerHTML = html;
  const hops = {};
  for (const n of data.graph.nodes) if (n.hops != null || n.id === data.issueKey) (hops[n.id === data.issueKey ? 0 : n.hops] ||= []).push(n);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  for (const hop of Object.keys(hops).map(Number).sort((a, b) => a - b)) {
    timers.push(setTimeout(() => lightHop(svg, hops[hop], hop === 0), reduce ? 0 : hop * 450));
  }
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
  const title = { stop: 'Stopped', warn: 'Check before you ship', pass: 'Safe to go' }[d.verdict];
  const counts = Object.entries(d.hitCounts || {}).map(([t, c]) => `${c} ${t}`).join(' · ');
  $('verdict').className = `verdict ${d.verdict}`;
  $('verdict').innerHTML = `<div class="vt"><b>${title}</b><span>Risk ${d.score}/100</span></div>
    <div class="muted">${esc(counts)}</div>
    <ul>${(d.reasons || []).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
    ${d.handTo ? `<div class="hand">Hand to ${esc(d.handTo)}</div>` : ''}
    ${d.stale?.length ? `<div class="hand">${d.stale.length} item(s) still built on an older version of this decision</div>` : ''}`;
}

async function run() {
  $('live').textContent = 'Walking the graph…';
  try {
    const d = await invoke('assess', { actorKind });
    issueKey = d.issueKey;
    verdict(d);
    if (v3) v3.show(d);
    else draw(d);
    $('live').textContent = `Live · ${d.graph.nodes.length} nodes`;
    $('foot').textContent = `Score: graph ${d.breakdown.base} + incident path ${d.breakdown.incidents} + clearance ${d.breakdown.breach}. No AI decides the verdict.`;
    window.__ouchLast = d;
  } catch (e) {
    $('verdict').innerHTML = `<p class="err">Ouch could not read the graph: ${esc(e.message)}</p>`;
    $('live').textContent = '';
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
if (!v3) new ResizeObserver(() => window.__ouchLast && draw(window.__ouchLast)).observe($('g'));

(async () => {
  const ctx = await view.getContext().catch(() => null);
  const key = ctx?.extension?.issue?.key;
  await run();
  if (key) {
    // When an agent is assigned or the item changes, the walker publishes the new verdict here.
    realtime.subscribeGlobal(`ouch-issue-${key}`, (msg) => {
      if (msg?.phase === 'verdict') {
        $('live').textContent = 'Updated live';
        run();
      }
    }).catch(() => {});
  }
})();
