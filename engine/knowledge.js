// Decision drift and single points of knowledge.

/**
 * Items built on an older version of a decision.
 * A built_on edge carries attrs.version: the decision version the item was planned against.
 */
export function staleOnDecision(graph, decisionId) {
  const dec = graph.node(decisionId);
  if (!dec || dec.type !== 'decision') throw new Error(`${decisionId} is not a decision`);
  const current = dec.attrs.version;
  return graph
    .neighbours(decisionId)
    .filter(({ edge }) => edge.type === 'built_on' && (edge.attrs.version ?? 0) < current)
    .map(({ id, edge }) => ({ id, label: graph.node(id).label, builtOn: edge.attrs.version, current }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

const ARTIFACT = new Set(['code', 'page', 'work', 'service']);
const ACTOR = new Set(['person', 'agent']);

/** artifact id -> set of actors that worked on it (edges of type worked_on). */
export function contributors(graph) {
  const map = new Map();
  for (const e of graph.edges) {
    if (e.type !== 'worked_on') continue;
    const [a, b] = [graph.node(e.from), graph.node(e.to)];
    const actor = ACTOR.has(a.type) ? a : ACTOR.has(b.type) ? b : null;
    const art = ARTIFACT.has(a.type) ? a : ARTIFACT.has(b.type) ? b : null;
    if (!actor || !art) continue;
    if (!map.has(art.id)) map.set(art.id, new Set());
    map.get(art.id).add(actor.id);
  }
  return map;
}

/** What goes dark if this person or agent leaves: artifacts where they are the only contributor. */
export function soleOwnership(graph, actorId) {
  const out = [];
  for (const [art, who] of contributors(graph)) {
    if (who.size === 1 && who.has(actorId)) out.push({ id: art, label: graph.node(art).label, type: graph.node(art).type });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** Next-best expert for a set of artifacts: the actor who shares the most neighbouring work. */
export function nextExpert(graph, actorId, artifactIds) {
  const score = new Map();
  for (const art of artifactIds) {
    for (const { id: nb } of graph.neighbours(art)) {
      for (const { id: who } of graph.neighbours(nb)) {
        const n = graph.node(who);
        if (who === actorId || !ACTOR.has(n.type) || n.type === 'agent') continue;
        score.set(who, (score.get(who) || 0) + 1);
      }
    }
  }
  const best = [...score.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return best ? { id: best[0], label: graph.node(best[0]).label, overlap: best[1] } : null;
}

/**
 * Truck factor (Avelino et al. 2016, greedy): remove the top contributor repeatedly until more
 * than half of the artifacts have no contributor left. Returns how many removals that took.
 */
export function truckFactor(graph) {
  const map = contributors(graph);
  const total = map.size;
  if (!total) return { factor: 0, removed: [] };
  const live = new Map([...map].map(([k, v]) => [k, new Set(v)]));
  const removed = [];
  const orphaned = () => [...live.values()].filter((s) => s.size === 0).length;
  while (orphaned() <= total / 2) {
    const tally = new Map();
    for (const s of live.values()) for (const who of s) tally.set(who, (tally.get(who) || 0) + 1);
    const top = [...tally.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    if (!top) break;
    removed.push(top[0]);
    for (const s of live.values()) s.delete(top[0]);
  }
  return { factor: removed.length, removed };
}

/** Articulation points (Tarjan): nodes whose removal disconnects the graph. */
export function articulationPoints(graph) {
  const disc = new Map();
  const low = new Map();
  const out = new Set();
  let time = 0;
  const visit = (u, parent) => {
    disc.set(u, ++time);
    low.set(u, time);
    let children = 0;
    for (const { id: v } of graph.neighbours(u)) {
      if (!disc.has(v)) {
        children++;
        visit(v, u);
        low.set(u, Math.min(low.get(u), low.get(v)));
        if (parent !== null && low.get(v) >= disc.get(u)) out.add(u);
      } else if (v !== parent) {
        low.set(u, Math.min(low.get(u), disc.get(v)));
      }
    }
    if (parent === null && children > 1) out.add(u);
  };
  for (const id of graph.nodes.keys()) if (!disc.has(id)) visit(id, null);
  return [...out].sort();
}
