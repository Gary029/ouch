// Ouch graph engine: an in-memory typed graph plus a bounded breadth-first walk.
// Pure JavaScript, no platform calls, so the same code runs in Forge functions and in tests.

export class Graph {
  constructor(nodes = [], edges = []) {
    this.nodes = new Map();
    this.adj = new Map();
    this.edges = [];
    nodes.forEach((n) => this.addNode(n));
    edges.forEach((e) => this.addEdge(e));
  }

  addNode(n) {
    if (!n || !n.id || !n.type) throw new Error('node needs id and type');
    this.nodes.set(n.id, { attrs: {}, ...n });
    if (!this.adj.has(n.id)) this.adj.set(n.id, []);
    return this;
  }

  addEdge(e) {
    const { from, to } = e;
    if (!this.nodes.has(from) || !this.nodes.has(to)) {
      throw new Error(`edge ${from} -> ${to} references a missing node`);
    }
    const edge = { type: 'related', attrs: {}, ...e };
    this.edges.push(edge);
    this.adj.get(from).push({ id: to, edge });
    this.adj.get(to).push({ id: from, edge });
    return this;
  }

  node(id) {
    return this.nodes.get(id);
  }

  neighbours(id) {
    return this.adj.get(id) || [];
  }

  static fromJSON(json) {
    return new Graph(json.nodes, json.edges);
  }
}

export const edgeKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * Walk out from one or more epicenter nodes, up to maxHops, keeping at most fanoutCap
 * new nodes per hop (highest-weight first, so a huge site still returns the nodes that matter).
 * Returns hop distance and the parent of every reached node, so any hit can be explained by a path.
 */
export function walk(graph, epicenters, { maxHops = 3, fanoutCap = 200, weightOf = () => 0 } = {}) {
  const starts = Array.isArray(epicenters) ? epicenters : [epicenters];
  const dist = new Map();
  const parent = new Map();
  const treeEdges = new Set();
  let frontier = [];
  for (const id of starts) {
    if (!graph.nodes.has(id)) throw new Error(`unknown epicenter ${id}`);
    dist.set(id, 0);
    parent.set(id, null);
    frontier.push(id);
  }
  let truncated = false;
  for (let hop = 1; hop <= maxHops && frontier.length; hop++) {
    const next = [];
    for (const u of frontier) {
      for (const { id: v } of graph.neighbours(u)) {
        if (dist.has(v) || next.some((c) => c.v === v)) continue;
        next.push({ v, u });
      }
    }
    next.sort((a, b) => weightOf(graph.node(b.v)) - weightOf(graph.node(a.v)) || a.v.localeCompare(b.v));
    if (next.length > fanoutCap) truncated = true;
    frontier = [];
    for (const { v, u } of next.slice(0, fanoutCap)) {
      dist.set(v, hop);
      parent.set(v, u);
      treeEdges.add(edgeKey(u, v));
      frontier.push(v);
    }
  }
  // Every edge between two reached nodes is inside the blast radius.
  const radiusEdges = new Set(treeEdges);
  for (const e of graph.edges) {
    if (dist.has(e.from) && dist.has(e.to)) radiusEdges.add(edgeKey(e.from, e.to));
  }
  return { dist, parent, radiusEdges, truncated };
}

/** The chain of node ids from the epicenter to `id`, using the walk's parent pointers. */
export function pathTo(walkResult, id) {
  const out = [];
  let cur = id;
  while (cur != null) {
    out.unshift(cur);
    cur = walkResult.parent.get(cur);
  }
  return out;
}
