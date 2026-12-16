// Local preview of the 3D view without Jira: runs the real engine on the demo workspace.
import { Graph, assess } from '../../../src/engine/index.js';
import demo from '../../../src/demoWorkspace.js';
import { mount3d } from './view3d.js';

const g = Graph.fromJSON(demo);
const clearance = { anchors: ['pay301'], reach: 1, denyTypes: ['decision', 'customer', 'incident', 'goal'], guardHops: 2 };
const v3 = mount3d(document.getElementById('gl'), document.getElementById('labels'));
const box = document.getElementById('verdict');

function run(kind) {
  const r = assess(g, { epicenters: ['pay301'], actor: { kind, clearance }, maxHops: 4 }, { incidents: demo.incidents });
  const dist = Object.fromEntries(r.hits.map((h) => [h.id, h.hops]));
  v3.show({
    issueKey: 'pay301',
    breach: r.breach,
    graph: { nodes: [...g.nodes.values()].map((n) => ({ ...n, hops: dist[n.id] ?? null })), edges: g.edges },
  });
  box.className = `verdict ${r.verdict}`;
  box.textContent = `${kind}: ${r.verdict} · risk ${r.score}/100 · ${r.reasons.join(' | ')}`;
}
document.getElementById('human').onclick = () => run('human');
document.getElementById('agent').onclick = () => run('agent');
document.getElementById('replay').onclick = () => v3.replay();
run(location.hash === '#human' ? 'human' : 'agent');
