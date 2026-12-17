// 3D impact view: the work item at the centre, each link step on its own shell. When the view opens (and on a view
// switch or Replay) one soft shockwave plays once, about 2 s: a thin translucent shell in the brand blue grows out
// from the work item one link step at a time (about 350 ms a step, eased out), and each node it reaches lifts a
// little (at most 8%) while its incoming edge lights in the wave colour. The story path is the breach path for an
// AI agent outside its assigned work, else the path the panel names (opts.path, for example to the nearest
// decision a Check names). In the AI agent Stop view the wave stops at the node that matters: that node takes a
// short red ripple (two thin rings, about 700 ms), the path stays red and everything beyond fades. In the person
// view the wave passes through and the node takes an amber ripple; a Go item gets the blue wave alone.
// Calm on purpose (docs/research/ui-slop-audit.md, section 3): matte nodes in Atlassian design tokens under one soft
// light, no glow or rim light, no floor or shadows, no unexplained rings. Only the origin, the path and the named
// nodes are drawn in full; every other node is a small faint dot. The camera frames the origin, the reached nodes and
// the path, so a stray far node never shrinks the story. Labels are HTML and keep clear of each other and the key
// nodes; a label pushed away from its node gets a thin leader line. Colours follow Jira's light and dark themes.
// Cost: a handful of draw calls whatever the graph size (nodes and edges are one draw call each; the wave adds a
// shell, a floor ring and two ripple rings that share one geometry). Reduced motion: no wave, the final state.
import * as THREE from 'three';

const HIGH = new Set(['customer', 'incident', 'decision', 'goal']);
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const LABEL_H = 18;
const MARGIN = 0.86; // the fitted story fills at most this share of the frame
const NARROW = 420; // Jira's issue view with its right sidebar renders the panel about 340px wide
const TAN = Math.tan((45 / 2) * (Math.PI / 180));
// The shockwave timeline (ms): a short lead, one eased step per link, then the ripple on the node that matters.
const LEAD_MS = 120;
const HOP_MS = 350;
const RIPPLE_MS = 700; // two rings: the second starts RING_GAP later, each lasts RIPPLE_MS - RING_GAP
const RING_GAP = 180;
const TAIL_MS = 350; // the shell fades out after the last step (person and Go views)
const HIT_MS = 260; // the shell fades out where an AI agent is stopped
const BEYOND_MS = 750; // in the Stop view, nodes past the stop fade over this
const POP_MS = 320; // a reached node lifts and settles
const POP = 0.08; // at most 8% larger
const SEG = 10; // sub-segments per edge, so the wave can travel along it
const FLAT = 0.75; // shells are flattened vertically

export function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

/** Points spread evenly on a sphere (Fibonacci lattice). */
function shellPoints(n, r) {
  const pts = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = n === 1 ? 0.2 : 1 - ((i + 0.5) / n) * 2;
    const rad = Math.sqrt(1 - y * y);
    const t = golden * i + r * 1.7;
    pts.push(new THREE.Vector3(Math.cos(t) * rad * r, y * r * FLAT, Math.sin(t) * rad * r));
  }
  return pts;
}

/** Resolve a CSS colour expression (design tokens included) to a THREE.Color. */
function cssColor(el, expr) {
  const probe = document.createElement('span');
  probe.style.display = 'none';
  probe.style.color = expr;
  el.appendChild(probe);
  const rgb = getComputedStyle(probe).color.match(/[\d.]+/g) || [0, 0, 0];
  probe.remove();
  return new THREE.Color().setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
}

function palette(el) {
  const P = {
    bg: cssColor(el, 'var(--ds-surface-sunken, #f7f8f9)'),
    ink: cssColor(el, 'var(--ds-text, #172b4d)'),
    sub: cssColor(el, 'var(--ds-text-subtlest, #626f86)'),
    blue: cssColor(el, 'var(--ds-icon-brand, #0c66e4)'),
    red: cssColor(el, 'var(--ds-icon-danger, #c9372c)'),
    amber: cssColor(el, 'var(--ds-icon-warning, #e56910)'),
    icon: cssColor(el, 'var(--ds-icon, #44546f)'),
    border: cssColor(el, 'var(--ds-border, #091e4224)'),
  };
  P.dark = P.bg.getHSL({}).l < 0.5;
  // Neutrals: named nodes in the icon token; everything else (unreached, or reached but unnamed) a faint dot, the
  // border token at about 35% over the stage. The border token is itself translucent, so it is mixed from text.
  P.idle = P.sub.clone().lerp(P.bg, P.dark ? 0.72 : 0.78);
  P.faint = P.idle;
  P.lo = P.icon.clone();
  P.hi = P.icon.clone();
  P.edgeIdle = P.bg.clone().lerp(P.sub, P.dark ? 0.22 : 0.2);
  P.edgeOn = P.bg.clone().lerp(P.sub, P.dark ? 0.45 : 0.45);
  return P;
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const easeOut = (x) => 1 - (1 - clamp(x, 0, 1)) ** 3;

// The wave shell: a thin translucent sphere, denser at its rim so it reads as a shell rather than a disc. Normal
// blending (no additive glow), no depth writes, so nodes and labels stay readable through it.
const shellMaterial = () => new THREE.ShaderMaterial({
  uniforms: { uColor: { value: new THREE.Vector3() }, uOpacity: { value: 0 } },
  vertexShader: `varying vec3 vN; varying vec3 vV;
    void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `uniform vec3 uColor; uniform float uOpacity; varying vec3 vN; varying vec3 vV;
    void main() { float f = 1.0 - abs(dot(normalize(vN), normalize(vV))); gl_FragColor = vec4(uColor, uOpacity * (0.08 + 0.92 * f * f * f)); }`,
  transparent: true,
  depthWrite: false,
});

/** Hop distances from one node over the (undirected) edges. */
function hopsFrom(start, edges) {
  const adj = new Map();
  for (const e of edges) {
    (adj.get(e.from) || adj.set(e.from, []).get(e.from)).push(e.to);
    (adj.get(e.to) || adj.set(e.to, []).get(e.to)).push(e.from);
  }
  const dist = new Map([[start, 0]]);
  const queue = [start];
  while (queue.length) {
    const id = queue.shift();
    for (const nb of adj.get(id) || []) if (!dist.has(nb)) dist.set(nb, dist.get(id) + 1), queue.push(nb);
  }
  return dist;
}

const Y = new THREE.Vector3(0, 1, 0);

export function mount3d(host, labelsHost) {
  const stage = host.closest('.stage') || host;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  host.innerHTML = '';
  host.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200);
  // One soft sky/ground light for matte (Lambert) nodes: a little shape, no highlights, no rim.
  const hemi = new THREE.HemisphereLight(0xffffff, 0xd8dde3, 2.6);
  scene.add(hemi);
  const world = new THREE.Group();
  scene.add(world);
  const unitSphere = new THREE.SphereGeometry(1, 32, 20);
  // Leader lines from a node to a label that had to move away from it: one SVG over the canvas.
  const SVGNS = 'http://www.w3.org/2000/svg';

  let state = null;
  let raf = 0;
  let drag = null;
  let rotY = 0.4; // azimuth, turns the world
  let rotX = 0.4; // elevation, moves the camera
  let dist = 11;
  let idle = true; // gentle drift until the person touches the view
  let reduce = motion.matches;
  motion.addEventListener?.('change', (e) => {
    reduce = e.matches;
    if (reduce && state) settle();
  });

  // ---------- framing: fit the camera to the story (origin, reached nodes, path) ----------
  const aim = new THREE.Vector3(); // the story's centre, in world (unrotated) coordinates
  const aimW = new THREE.Vector3();
  let fitKey = '';
  let fitDist = 11;
  const SWAY = 0.22;
  /** The camera distance that keeps every story point (with its pad) inside the frame at this turn and elevation. */
  function fitAt(pts, ry, rx) {
    const s = Math.sin(rx), c = Math.cos(rx);
    const tv = TAN * MARGIN, th = TAN * camera.aspect * MARGIN;
    const cy = Math.cos(ry), sy = Math.sin(ry);
    let need = 0;
    for (const [p, pad] of pts) {
      const dx = p.x - aim.x, dy = p.y - aim.y, dz = p.z - aim.z;
      // Turn about Y by ry (as the world group does), then into camera axes.
      const qx = dx * cy + dz * sy, qz = -dx * sy + dz * cy;
      const x = qx, y = c * dy - s * qz, z = s * dy + c * qz;
      need = Math.max(need, z + (Math.abs(x) + pad) / th, z + (Math.abs(y) + pad) / tv, z + pad * 3);
    }
    return need;
  }
  /** Move the aim so the story's projected box sits in the middle of the frame (the 3D box centre rarely does). */
  function centre(pts, ry, rx) {
    const s = Math.sin(rx), c = Math.cos(rx);
    const cy = Math.cos(ry), sy = Math.sin(ry);
    for (let pass = 0; pass < 3; pass++) {
      const d = fitAt(pts, ry, rx);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const [p, pad] of pts) {
        const dx = p.x - aim.x, dy = p.y - aim.y, dz = p.z - aim.z;
        const qx = dx * cy + dz * sy, qz = -dx * sy + dz * cy;
        const x = qx, y = c * dy - s * qz, z = s * dy + c * qz;
        const k = 1 / Math.max(0.1, d - z);
        x0 = Math.min(x0, (x - pad) * k), x1 = Math.max(x1, (x + pad) * k);
        y0 = Math.min(y0, (y - pad) * k), y1 = Math.max(y1, (y + pad) * k);
      }
      // Shift along the camera's right and up axes (world units at the aim's depth), back into unturned coordinates.
      const mx = ((x0 + x1) / 2) * d, my = ((y0 + y1) / 2) * d;
      const wx = mx, wy = my * c, wz = -my * s;
      aim.x += wx * cy - wz * sy;
      aim.y += wy;
      aim.z += wx * sy + wz * cy;
    }
  }
  function fit(now = false) {
    if (!state) return;
    const k = `${rotY.toFixed(3)}|${rotX.toFixed(3)}|${camera.aspect.toFixed(3)}|${reduce}`;
    if (k !== fitKey) {
      fitKey = k;
      centre(state.fitPts, rotY, rotX);
      // Cover the idle sway too, so the drift never pushes a node out of the frame.
      const swing = reduce || !idle ? [0] : [-SWAY, -SWAY / 2, 0, SWAY / 2, SWAY];
      fitDist = Math.max(3, ...swing.map((a) => fitAt(state.fitPts, rotY + a, rotX)));
    }
    dist = now || reduce ? fitDist : dist + (fitDist - dist) * 0.18;
  }

  let narrow = false;
  let turn = 0;
  const place = () => {
    aimW.copy(aim).applyAxisAngle(Y, turn);
    camera.position.set(aimW.x, aimW.y + Math.sin(rotX) * dist, aimW.z + Math.cos(rotX) * dist);
    camera.lookAt(aimW);
  };
  const size = () => {
    const w = host.clientWidth || 600;
    // Capped so the verdict and the actions stay above the fold in Jira's sidebar: 240px narrow, 280px wider.
    const h = w < NARROW ? 240 : 280;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    fit(true);
    place();
    const was = narrow;
    narrow = w < NARROW;
    stage.classList.toggle('narrow', narrow);
    if (state && was !== narrow) makeLabels();
  };
  new ResizeObserver(size).observe(host);
  size();

  const stopIdle = () => (idle = false);
  const endDrag = () => {
    drag = null;
    stage.classList.remove('dragging');
  };
  renderer.domElement.addEventListener('pointerdown', (e) => {
    stopIdle();
    drag = { x: e.clientX, y: e.clientY, ry: rotY, rx: rotX };
    stage.classList.add('dragging');
  });
  addEventListener('pointerup', endDrag);
  addEventListener('pointercancel', endDrag);
  addEventListener('pointermove', (e) => {
    if (!drag) return;
    rotY = drag.ry + (e.clientX - drag.x) * 0.008;
    rotX = clamp(drag.rx + (e.clientY - drag.y) * 0.006, 0.02, 0.9);
  });
  renderer.domElement.addEventListener('wheel', stopIdle, { passive: true });

  // Hover: the node under the pointer lifts a little and shows its label.
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  renderer.domElement.addEventListener('pointermove', (e) => {
    if (drag || !state) return;
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObject(state.nodeMesh)[0];
    state.hover = hit ? state.order[hit.instanceId] : null;
  });
  renderer.domElement.addEventListener('pointerleave', () => state && (state.hover = null));

  // Keyboard: arrow keys rotate; Enter steps through the labelled nodes (the focused one lifts); Escape clears it.
  stage.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-0.2, 0], ArrowRight: [0.2, 0], ArrowUp: [0, -0.12], ArrowDown: [0, 0.12] }[e.key];
    if (step) {
      e.preventDefault();
      stopIdle();
      rotY += step[0];
      rotX = clamp(rotX + step[1], 0.02, 0.9);
      return;
    }
    if (!state) return;
    if (e.key === 'Enter' && state.labels.length) {
      e.preventDefault();
      stopIdle();
      const i = state.labels.findIndex((L) => L.n.id === state.focus);
      state.focus = state.labels[(i + 1) % state.labels.length].n.id;
    } else if (e.key === 'Escape') state.focus = null;
  });
  stage.addEventListener('blur', () => state && (state.focus = null));

  function clear() {
    for (const o of [...world.children]) {
      world.remove(o);
      o.traverse((c) => {
        if (c.geometry !== unitSphere) c.geometry?.dispose?.();
        c.material?.dispose?.();
      });
    }
    labelsHost.innerHTML = '';
    stage.dataset.lit = '0';
    delete stage.dataset.target;
  }

  function show(data, opts = state?.opts || {}) {
    clear();
    const P = palette(stage);
    renderer.setClearColor(P.bg);
    hemi.groundColor.copy(P.dark ? P.bg.clone().lerp(P.sub, 0.35) : P.bg.clone().lerp(P.sub, 0.25));
    hemi.intensity = P.dark ? 2.4 : 2.6;
    const nodes = data.graph.nodes;
    const key = data.issueKey;
    const hopOf = (n) => (n.id === key ? 0 : n.hops ?? null);
    const maxHop = Math.max(1, ...nodes.map((n) => hopOf(n) ?? 0));
    const SHELL = 4.2 / maxHop;
    const groups = {};
    for (const n of nodes) (groups[hopOf(n) ?? maxHop + 1] ||= []).push(n);
    const pos = {};
    for (const [k, list] of Object.entries(groups)) {
      list.sort((a, b) => (a.type ?? '').localeCompare(b.type ?? '') || String(a.id).localeCompare(String(b.id)));
      const pts = Number(k) === 0 ? list.map(() => new THREE.Vector3()) : shellPoints(list.length, Number(k) * SHELL);
      list.forEach((n, i) => (pos[n.id] = pts[i]));
    }
    // The story path: the breach path, else the path the panel names. Its last node is the one that matters.
    const breachPath = data.breach?.path?.length > 1 ? data.breach.path.filter((id) => pos[id]) : [];
    const given = Array.isArray(opts.path) ? opts.path.filter((id) => pos[id]) : [];
    const path = breachPath.length > 1 ? breachPath : given.length > 1 ? given : [];
    const target = path.length > 1 ? path[path.length - 1] : null;
    const tone = data.verdict === 'stop' ? P.red : P.amber;
    if (target) stage.dataset.target = `${target}|${data.verdict === 'stop' ? 'red' : 'amber'}`;

    // Nodes: one instanced mesh of matte spheres; colour per instance. Unreached nodes are small faint dots.
    const order = nodes.slice();
    const nodeMesh = new THREE.InstancedMesh(unitSphere, new THREE.MeshLambertMaterial({ color: 0xffffff }), order.length);
    nodeMesh.frustumCulled = false;
    const radius = order.map((n) => (n.id === key ? 0.27 : n.id === target ? 0.25 : hopOf(n) == null ? 0.06 : HIGH.has(n.type) ? 0.18 : 0.12));
    order.forEach((n, i) => nodeMesh.setColorAt(i, P.idle));
    nodeMesh.name = 'nodes';
    world.add(nodeMesh);

    // Edges: one line-segments object, each edge cut into SEG pieces so the pulse can run along it.
    const edges = data.graph.edges.filter((e) => pos[e.from] && pos[e.to]);
    const verts = new Float32Array(edges.length * SEG * 6);
    const cols = new Float32Array(edges.length * SEG * 6);
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    edges.forEach((e, i) => {
      for (let s = 0; s < SEG; s++) {
        a.lerpVectors(pos[e.from], pos[e.to], s / SEG).toArray(verts, (i * SEG + s) * 6);
        b.lerpVectors(pos[e.from], pos[e.to], (s + 1) / SEG).toArray(verts, (i * SEG + s) * 6 + 3);
      }
    });
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    lineGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const lines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ vertexColors: true }));
    lines.frustumCulled = false;
    lines.name = 'edges';
    world.add(lines);
    const hopById = new Map(nodes.map((n) => [n.id, hopOf(n)]));

    // Another AI agent's lane: an amber pulse from its work item over the same edges, so the two pulses meet at
    // the shared nodes. Only when that item is in the graph and some node is shared; never with reduced motion.
    const other = opts.other;
    const sharedIds = nodes.filter((n) => n.shared && pos[n.id]).map((n) => n.id);
    let lane = null;
    if (other && pos[other.itemKey] && other.itemKey !== key && sharedIds.length) {
      const d2 = hopsFrom(other.itemKey, edges);
      const reach = Math.max(1, ...sharedIds.map((id) => d2.get(id) ?? 0));
      lane = { d2, reach };
    }
    stage.dataset.pulse2 = lane ? (reduce ? 'still' : 'on') : 'none';

    // What the camera frames: the origin, every reached node and the story path, each padded by its radius.
    const fitPts = [];
    order.forEach((n, i) => {
      if (hopOf(n) != null || path.includes(n.id)) fitPts.push([pos[n.id], radius[i] + 0.12]);
    });
    if (fitPts.length < 2) fitPts.push([new THREE.Vector3(1.4, 0, 0), 0], [new THREE.Vector3(-1.4, 0, 0), 0]);
    const lo = new THREE.Vector3(Infinity, Infinity, Infinity), hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    for (const [p] of fitPts) lo.min(p), hi.max(p);
    aim.copy(lo).add(hi).multiplyScalar(0.5);

    const reachedMax = Math.max(0, ...nodes.map((n) => hopOf(n) ?? 0));
    const wave = plan(data, opts, { target, hopOf, nodes, path, reachedMax, P, tone, SHELL });
    stage.dataset.ripple = wave.ripple;
    stage.dataset.wave = reduce ? 'off' : 'on';
    const hover = document.createElement('div');
    hover.className = 'lbl';
    hover.style.opacity = '0';
    state = {
      data, opts, P, hopOf, hopById, pos, SHELL, maxHop, reachedMax, order, radius, nodeMesh, lines, edges, lane, fitPts, tone, named: new Set(),
      path, target, ring: null, labels: [], hoverEl: hover, hover: null, focus: null, lift: new Float32Array(order.length), t0: performance.now(), lit: new Set(), pop: new Map(), stopped: false, settled: false,
      wave, dim: -1, freeze: null,
    };
    fitKey = '';
    fit(true);
    makeLabels();
    if (reduce) settle();
    else paintEdges(0, 0), applyDim(0);
    cancelAnimationFrame(raf);
    loop();
  }

  /**
   * The shockwave for this view. In the AI agent Stop view it stops at the node that matters (limit = that node's
   * link step) and the nodes past it fade; otherwise it runs out to the farthest reached node. The node that matters
   * takes a ripple in the story tone (red for Stop, amber for a Check); a Go item has none.
   */
  function plan(data, opts, { target, hopOf, nodes, path, reachedMax, P, tone, SHELL }) {
    const tNode = target != null ? nodes.find((n) => n.id === target) : null;
    const targetHop = tNode ? hopOf(tNode) ?? path.length - 1 : null;
    const stop = !!tNode && opts.actor === 'agent' && data.verdict === 'stop';
    const limit = stop ? targetHop : reachedMax;
    const arrive = LEAD_MS + limit * HOP_MS;
    const rippleAt = tNode ? LEAD_MS + targetHop * HOP_MS : null;
    const dimAt = stop ? rippleAt + 600 : null;
    const end = Math.max(stop ? arrive + HIT_MS : arrive + TAIL_MS, rippleAt != null ? rippleAt + RIPPLE_MS : 0, stop ? dimAt + BEYOND_MS : 0);
    const W = { stop, limit, targetHop, arrive, rippleAt, dimAt, end, ripple: tNode ? (data.verdict === 'stop' ? 'red' : 'amber') : 'none' };
    W.frontAt = (ms) => {
      const x = (ms - LEAD_MS) / HOP_MS;
      if (x <= 0) return 0;
      const k = Math.floor(x);
      return Math.min(limit, k + easeOut(x - k));
    };
    W.arriveAt = (hop) => LEAD_MS + Math.max(0, hop - 0.03) * HOP_MS;
    // The shell (fresnel sphere, flattened like the link shells) and a thin ring where it meets the floor plane.
    const blue = P.blue.clone().getRGB({}, THREE.SRGBColorSpace);
    const shell = new THREE.Mesh(unitSphere, shellMaterial());
    shell.material.uniforms.uColor.value.set(blue.r, blue.g, blue.b);
    shell.name = 'wave';
    shell.visible = false;
    shell.renderOrder = 2;
    const floor = new THREE.Mesh(new THREE.RingGeometry(0.992, 1, 128), new THREE.MeshBasicMaterial({ color: P.blue, transparent: true, opacity: 0, depthWrite: false }));
    floor.rotation.x = -Math.PI / 2;
    floor.name = 'wavefloor';
    floor.visible = false;
    floor.renderOrder = 2;
    // The ripple: two rings that share one geometry, facing the camera like the target ring.
    const ripGeo = new THREE.RingGeometry(0.9, 1, 64);
    const rings = [0, 1].map((i) => {
      const m = new THREE.Mesh(ripGeo, new THREE.MeshBasicMaterial({ color: tone, transparent: true, opacity: 0, depthWrite: false }));
      m.name = `ripple${i}`;
      m.visible = false;
      m.renderOrder = 3;
      return m;
    });
    if (!reduce) world.add(shell, floor, ...(tNode ? rings : []));
    W.shell = shell;
    W.floor = floor;
    W.rings = tNode ? rings : [];
    W.SHELL = SHELL;
    W.peak = data.verdict === 'pass' ? 0.12 : 0.16; // a Go item gets a gentler wave
    return W;
  }

  /** Draw the wave at a moment of its timeline (ms since it started). */
  function drawWave(ms, front) {
    const W = state.wave;
    const SH = W.SHELL;
    // The shell thins as it grows, so the far shells never cover the frame.
    let r = front * SH, o = W.peak * clamp((ms - LEAD_MS) / 120, 0, 1) * (1 - 0.45 * clamp(front / Math.max(1, W.limit), 0, 1));
    if (ms >= W.arrive) {
      const k = (ms - W.arrive) / (W.stop ? HIT_MS : TAIL_MS);
      r = W.stop ? W.limit * SH : (W.limit + 0.2 * easeOut(k)) * SH;
      o *= 1 - clamp(k, 0, 1);
    }
    const on = o > 0.002 && r > 0.3;
    W.shell.visible = W.floor.visible = on;
    if (on) {
      W.shell.scale.set(r, r * FLAT, r);
      W.shell.material.uniforms.uOpacity.value = o;
      W.floor.scale.setScalar(r);
      W.floor.material.opacity = o * 1.6;
    }
    W.rings.forEach((m, i) => {
      const k = (ms - W.rippleAt - i * RING_GAP) / (RIPPLE_MS - RING_GAP);
      m.visible = k > 0 && k < 1;
      if (!m.visible) return;
      const base = state.radius[state.order.findIndex((n) => n.id === state.target)] || 0.25;
      m.scale.setScalar(base * (1.2 + 2.6 * easeOut(k)));
      m.material.opacity = 0.7 * (1 - k) ** 1.4;
      m.position.copy(state.pos[state.target]);
      m.quaternion.copy(camera.quaternion).premultiply(q2.setFromAxisAngle(Y, -turn));
    });
  }

  /** Stop view: nodes past the stop fade toward the stage (0 = not yet, 1 = faded). */
  const dimC = new THREE.Color();
  function applyDim(dim) {
    if (!state || dim === state.dim) return;
    state.dim = dim;
    const { order, nodeMesh, P, hopOf, wave } = state;
    if (!wave.stop) return;
    order.forEach((n, i) => {
      const h = hopOf(n);
      if (h != null && h > wave.limit) nodeMesh.setColorAt(i, dimC.copy(P.idle).lerp(P.bg, 0.55 * dim));
    });
    if (nodeMesh.instanceColor) nodeMesh.instanceColor.needsUpdate = true;
  }

  /** Labels for the nodes that matter; on a narrow stage only the epicentre, story path and top high-risk nodes. */
  function makeLabels() {
    const { data, opts } = state;
    labelsHost.innerHTML = '';
    const key = data.issueKey;
    const path = state.path;
    const pick = opts.labels ? opts.labels(data, narrow) : null;
    const max = narrow ? 24 : 34;
    const short = (n) => {
      const name = String(n.label ?? n.id);
      return name.length > max ? name.slice(0, max - 1) + '…' : name;
    };
    const leaders = document.createElementNS(SVGNS, 'svg');
    leaders.setAttribute('class', 'leaders');
    leaders.setAttribute('aria-hidden', 'true');
    labelsHost.appendChild(leaders);
    const labelled = data.graph.nodes.filter((n) => (pick ? pick.has(String(n.id)) : n.id === key || (n.hops != null && HIGH.has(n.type))) || path.includes(n.id));
    state.labels = labelled.map((n) => {
      const d = document.createElement('div');
      d.className = 'lbl';
      if (n.id === state.target) d.classList.add('target', data.verdict === 'stop' ? 'red' : 'amber');
      d.dataset.id = n.id;
      d.textContent = short(n);
      d.style.opacity = '0';
      labelsHost.appendChild(d);
      const line = document.createElementNS(SVGNS, 'line');
      line.style.opacity = '0';
      leaders.appendChild(line);
      return { n, d, line, w: d.offsetWidth, h: d.offsetHeight || LABEL_H };
    });
    state.short = short;
    labelsHost.appendChild(state.hoverEl);
    // Only named nodes (and the origin, the path and shared nodes) are drawn in full; the rest fade to faint dots.
    state.named = new Set([key, ...path, ...labelled.map((n) => n.id), ...data.graph.nodes.filter((n) => n.shared).map((n) => n.id)].map(String));
    for (const id of state.lit) {
      const i = state.order.findIndex((n) => n.id === id);
      if (i >= 0) state.nodeMesh.setColorAt(i, colourOf(state.order[i]));
    }
    if (state.nodeMesh.instanceColor) state.nodeMesh.instanceColor.needsUpdate = true;
  }

  /** Jump to the end state: every reached node lit, edges at rest, no pulse. */
  function settle() {
    const W = state.wave;
    for (const n of state.data.graph.nodes) if (state.hopOf(n) != null && state.hopOf(n) <= W.limit) light(n, true);
    state.settled = true;
    if (state.lane) stage.dataset.pulse2 = 'still';
    stage.dataset.wave = 'off';
    for (const m of [W.shell, W.floor, ...W.rings]) m.visible = false;
    applyDim(1);
    paintEdges(W.limit, Infinity, 0);
    finish();
  }

  function colourOf(n) {
    const { data, P, target, tone } = state;
    if (n.id === data.issueKey) return P.blue;
    if (n.id === target) return tone;
    if (n.shared) return P.amber;
    if (!state.named.has(String(n.id))) return P.faint;
    return HIGH.has(n.type) ? P.hi : P.lo;
  }

  function light(n, still = false) {
    const { lit, order, nodeMesh } = state;
    if (lit.has(n.id)) return;
    lit.add(n.id);
    stage.dataset.lit = String(lit.size);
    nodeMesh.setColorAt(order.indexOf(n), colourOf(n));
    nodeMesh.instanceColor.needsUpdate = true;
    // The pop starts when the wave arrived at the node's link step (not "now"), so a seek gives the same frame.
    if (!still && !reduce) state.pop.set(n.id, state.wave.arriveAt(state.hopOf(n)));
  }

  function finish() {
    if (state.stopped) return;
    state.stopped = true;
    const { data, pos, path, target, tone } = state;
    // The story path: one thick coloured tube from the origin to the node that matters, drawn as the pulse ends,
    // and a thin flat ring around that node that always faces the camera (no glow sprite).
    if (path.length > 1) {
      const curve = new THREE.CurvePath();
      for (let i = 0; i < path.length - 1; i++) curve.add(new THREE.LineCurve3(pos[path[i]], pos[path[i + 1]]));
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 12 * (path.length - 1), 0.05, 8), new THREE.MeshBasicMaterial({ color: tone }));
      tube.userData.breach = true;
      tube.name = 'path';
      world.add(tube);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.36, 0.4, 48), new THREE.MeshBasicMaterial({ color: tone, side: THREE.DoubleSide }));
      ring.position.copy(pos[target]);
      ring.name = 'ring';
      world.add(ring);
      state.ring = ring;
      stage.dataset.path = String(path.length - 1);
    }
  }

  /**
   * Edge colours for a pulse front (in hops from the origin) and the lane pulse front (in hops from the other
   * item). Behind the front an edge rests in grey; at the front it is blue (amber for the lane pulse), fading.
   * Edges to nodes nothing reaches stay barely visible.
   */
  const ca = new THREE.Color();
  const fadeC = new THREE.Color();
  function paintEdges(front, front2, fade = 1) {
    const { edges, hopById, P, lines, lane, wave } = state;
    const dim = wave.stop ? Math.max(0, state.dim) : 0;
    const col = lines.geometry.attributes.color;
    const arr = col.array;
    const put = (k, c) => c.toArray(arr, k);
    edges.forEach((e, i) => {
      const ha = hopById.get(e.from), hb = hopById.get(e.to);
      const la = lane?.d2.get(e.from), lb = lane?.d2.get(e.to);
      for (let s = 0; s <= SEG; s++) {
        const t = s / SEG;
        let c = P.edgeIdle;
        // An edge to a node nothing reaches fades out from the reached end, so stray far nodes do not draw long
        // lines across the frame; between two unreached nodes it is not drawn at all.
        if (ha == null && hb == null) c = P.bg;
        else if (ha == null || hb == null) c = fadeC.copy(P.edgeIdle).lerp(P.bg, clamp((ha == null ? 1 - t : t) * 1.6, 0, 1));
        if (ha != null && hb != null) {
          const u = ha + (hb - ha) * t;
          const k = front - u;
          if (k >= 0) {
            ca.copy(P.edgeOn).lerp(P.blue, Math.exp(-k * 2.6) * fade);
            c = ca;
          }
        }
        // Stop view: the part of an edge past the stop fades with the nodes there.
        if (dim > 0 && ha != null && hb != null && ha + (hb - ha) * t > wave.limit + 0.01) c = (c === ca ? ca : ca.copy(c)).lerp(P.bg, 0.6 * dim);
        if (lane && la != null && lb != null && Math.max(la, lb) <= lane.reach) {
          const k2 = front2 - (la + (lb - la) * t);
          if (k2 >= 0 && fade > 0) {
            const w = Math.exp(-k2 * 2.6) * fade;
            if (w > 0.05) c = (c === ca ? ca : ca.copy(c)).lerp(P.amber, w);
          }
        }
        if (s < SEG) put((i * SEG + s) * 6, c);
        if (s > 0) put((i * SEG + s - 1) * 6 + 3, c);
      }
    });
    col.needsUpdate = true;
  }

  // ---------- labels: placed in priority order, clear of each other and the key nodes ----------
  const v = new THREE.Vector3();
  const vw = new THREE.Vector3();
  function screenOf(id, lift, r, w, h) {
    vw.copy(state.pos[id]);
    vw.y += lift;
    vw.applyMatrix4(world.matrixWorld);
    const depth = Math.max(0.1, vw.distanceTo(camera.position));
    v.copy(vw).project(camera);
    return { sx: (v.x * 0.5 + 0.5) * w, sy: (-v.y * 0.5 + 0.5) * h, rp: (r * h) / (2 * depth * TAN), vis: v.z < 1 };
  }
  function placeLabels(liftOf) {
    const w = renderer.domElement.clientWidth;
    const h = renderer.domElement.clientHeight;
    const { data, target, path } = state;
    const key = data.issueKey;
    const rOf = (id) => state.radius[state.order.findIndex((n) => n.id === id)] || 0.12;
    const items = state.labels.map((L) => ({ L, ...screenOf(L.n.id, liftOf(L.n.id), rOf(L.n.id), w, h) }));
    // The origin keeps its spot, then the node that matters, then the rest of the path, then top to bottom.
    const rank = (id) => (id === key ? 0 : id === target ? 1 : path.includes(id) ? 2 : 3);
    items.sort((a, b) => rank(a.L.n.id) - rank(b.L.n.id) || a.sy - b.sy);
    const placed = [];
    // The labelled nodes themselves are obstacles: no label covers the origin, the node that matters or any other
    // labelled node.
    for (const it of items) if (it.vis) placed.push({ x: it.sx - it.rp, y: it.sy - it.rp, w: it.rp * 2, h: it.rp * 2 });
    const hits = (x, y, lw, lh) => placed.some((p) => x < p.x + p.w + 2 && p.x < x + lw + 2 && y < p.y + p.h + 1 && p.y < y + lh + 1);
    const fits = (x, y, lw, lh) => x >= 0 && y >= 0 && x + lw <= w && y + lh <= h;
    const spot = (sx, sy, rp, lw, lh) => {
      const gap = rp + 5;
      const right = sx + gap, left = sx - gap - lw, mid = sy - lh / 2;
      const prefer = right + lw > w ? [left, right] : [right, left];
      const cands = [[prefer[0], mid], [prefer[1], mid], [sx - lw / 2, sy - gap - lh], [sx - lw / 2, sy + gap]];
      // Stack further up and down beside the node: these get a leader line.
      for (let k = 1; k <= 8; k++) for (const dir of [1, -1]) for (const x of prefer) cands.push([x, mid + dir * k * (lh + 3)]);
      for (let i = 0; i < cands.length; i++) {
        const [x, y] = cands[i];
        if (fits(x, y, lw, lh) && !hits(x, y, lw, lh)) return [x, y, i >= 4];
      }
      // Nothing free: the first spot, pulled inside the stage.
      const x = clamp(prefer[0], 0, Math.max(0, w - lw)), y = clamp(mid, 0, Math.max(0, h - lh));
      return [x, y, Math.abs(x - prefer[0]) > 8];
    };
    const lead = (line, on, sx, sy, rp, x, y, lw, lh, op = '1') => {
      if (!on) return void (line.style.opacity = '0');
      // From the node's rim to the nearest point of the label.
      const tx = clamp(sx, x, x + lw), ty = clamp(sy, y, y + lh);
      const d = Math.hypot(tx - sx, ty - sy) || 1;
      line.setAttribute('x1', String(Math.round(sx + ((tx - sx) / d) * rp)));
      line.setAttribute('y1', String(Math.round(sy + ((ty - sy) / d) * rp)));
      line.setAttribute('x2', String(Math.round(tx)));
      line.setAttribute('y2', String(Math.round(ty)));
      line.style.opacity = op;
    };
    const active = state.hover ?? (state.focus ? state.order.find((n) => n.id === state.focus) : null);
    for (const { L, sx, sy, rp, vis } of items) {
      if (!vis) {
        L.d.style.opacity = '0';
        L.line.style.opacity = '0';
        continue;
      }
      const [x, y, far] = spot(sx, sy, rp, L.w, L.h);
      placed.push({ x, y, w: L.w, h: L.h });
      L.d.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      const on = state.lit.has(L.n.id) || active?.id === L.n.id;
      L.d.style.opacity = on ? '1' : '0.35';
      L.d.classList.toggle('on', active?.id === L.n.id);
      L.d.classList.toggle('far', far);
      // A faded label (a node the wave did not reach, or past an AI agent's stop) keeps a faded leader line.
      lead(L.line, far, sx, sy, rp, x, y, L.w, L.h, L.d.style.opacity);
    }
    // A hovered node without a label of its own gets a temporary one, placed last.
    const H = state.hoverEl;
    if (active && !state.labels.some((L) => L.n.id === active.id)) {
      if (H.dataset.id !== active.id) {
        H.dataset.id = active.id;
        H.textContent = state.short(active);
        H.classList.add('on');
      }
      const lw = H.offsetWidth, lh = H.offsetHeight || LABEL_H;
      const s = screenOf(active.id, liftOf(active.id), rOf(active.id), w, h);
      const [x, y] = spot(s.sx, s.sy, s.rp, lw, lh);
      H.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      H.style.opacity = '1';
    } else if (H.style.opacity !== '0') {
      H.style.opacity = '0';
      H.dataset.id = '';
    }
  }

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const q2 = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  const p3 = new THREE.Vector3();
  const popC = new THREE.Color();
  const WHITE = new THREE.Color(1, 1, 1);
  function loop() {
    raf = requestAnimationFrame(loop);
    const now = performance.now();
    // The wave's clock: ms since the view opened, or a fixed moment while a test holds it (seek).
    const ms = state ? state.freeze ?? now - state.t0 : 0;
    // Idle: a slow sway around the start angle until the person drags, scrolls or uses the keys.
    const sway = idle && !reduce && state ? Math.sin(ms / 5200) * SWAY : 0;
    turn = rotY + sway;
    world.rotation.set(0, turn, 0);
    fit();
    place();
    world.updateMatrixWorld();
    if (state) {
      const { data, order, radius, nodeMesh, lift } = state;
      const W = state.wave;
      if (!reduce && !state.settled) {
        const front = W.frontAt(ms);
        // The other AI agent's lane pulse runs over the same time as the main wave.
        const front2 = state.lane ? easeOut(ms / W.arrive) * (state.lane.reach + 0.6) : 0;
        for (const n of data.graph.nodes) {
          const hop = state.hopOf(n);
          if (hop != null && hop <= W.limit && hop <= front + 0.03) light(n);
        }
        // The story path and its ring appear as the wave reaches the node that matters.
        if (W.rippleAt != null && ms >= W.rippleAt) finish();
        drawWave(ms, front);
        applyDim(W.stop ? easeOut((ms - W.dimAt) / BEYOND_MS) : 0);
        // After the last step the blue trail on the edges fades out with the shell.
        const fade = 1 - clamp((ms - W.arrive) / (W.end - W.arrive || 1), 0, 1);
        paintEdges(front, front2, fade);
        if (ms >= W.end) {
          state.settled = true;
          for (const n of data.graph.nodes) if (state.hopOf(n) != null && state.hopOf(n) <= W.limit) light(n, true);
          finish();
          drawWave(Infinity, W.limit);
          applyDim(W.stop ? 1 : 0);
          paintEdges(W.limit, Infinity, 0);
          if (state.lane) stage.dataset.pulse2 = 'done';
          stage.dataset.wave = 'done';
        }
      }
      // Hover and keyboard focus lift a node; a node that just lit pops a little.
      const active = state.hover?.id ?? state.focus;
      const liftOf = (id) => lift[order.findIndex((n) => n.id === id)] || 0;
      let recolour = false;
      const dim = W.stop ? Math.max(0, state.dim) : 0;
      order.forEach((n, i) => {
        const target = n.id === active ? 0.16 : 0;
        lift[i] = reduce ? target : lift[i] + (target - lift[i]) * 0.2;
        // A node the wave just reached: up to 8% larger and a little brighter, settling over POP_MS.
        const started = state.pop.get(n.id);
        let pop = 1;
        if (started != null && !reduce) {
          const k = clamp((ms - started) / POP_MS, 0, 1);
          pop = 1 + POP * Math.sin(Math.PI * k);
          nodeMesh.setColorAt(i, popC.copy(colourOf(n)).lerp(WHITE, 0.3 * (1 - k)));
          recolour = true;
          if (k >= 1) state.pop.delete(n.id);
        }
        const faint = state.named.has(String(n.id)) || n.id === active ? 1 : 0.6;
        const beyond = dim > 0 && state.hopOf(n) != null && state.hopOf(n) > W.limit ? 1 - 0.25 * dim : 1;
        const r = radius[i] * pop * faint * beyond * (1 + lift[i] * 0.9);
        p3.copy(state.pos[n.id]);
        p3.y += lift[i];
        nodeMesh.setMatrixAt(i, m4.compose(p3, q, sc.setScalar(r)));
      });
      if (state.ring) {
        state.ring.position.copy(state.pos[state.target]).setY(state.pos[state.target].y + liftOf(state.target));
        // Face the camera: the ring lives in the turned world group, so undo the turn and look at the camera.
        state.ring.quaternion.copy(camera.quaternion).premultiply(q2.setFromAxisAngle(Y, -turn));
      }
      nodeMesh.instanceMatrix.needsUpdate = true;
      if (recolour) nodeMesh.instanceColor.needsUpdate = true;
      placeLabels(liftOf);
    }
    renderer.render(scene, camera);
    const calls = renderer.info.render.calls;
    if (String(calls) !== stage.dataset.calls) stage.dataset.calls = String(calls);
  }

  return {
    show: (data, opts) => {
      idle = true;
      show(data, opts);
    },
    replay: () => state && show(state.data, state.opts),
    clear,
    /** For tests and recordings: restart the wave and hold it at a moment of its timeline (ms); null lets it run. */
    seek: (ms) => {
      if (!state) return;
      if (ms == null) {
        state.t0 = performance.now() - (state.freeze ?? 0);
        state.freeze = null;
        return;
      }
      idle = true;
      show(state.data, state.opts);
      state.freeze = ms;
    },
    /** For tests: where each node is on screen now (CSS px in the canvas), its radius in px, and what is drawn. */
    probe: () => {
      if (!state) return null;
      const w = renderer.domElement.clientWidth, h = renderer.domElement.clientHeight;
      const nodes = state.order.map((n, i) => ({ id: n.id, reached: state.hopOf(n) != null, ...screenOf(n.id, state.lift[i], state.radius[i], w, h) }));
      const W = state.wave;
      const visible = world.children.filter((o) => o.visible).map((o) => o.name || o.type);
      return {
        w, h, nodes, target: state.target, path: state.path, objects: world.children.map((o) => o.name || o.type), visible, lit: [...state.lit], calls: renderer.info.render.calls,
        wave: { phase: stage.dataset.wave, stop: W.stop, limit: W.limit, ripple: W.ripple, end: W.end, dim: state.dim, shell: W.shell.visible ? W.shell.scale.x : 0 },
      };
    },
  };
}
