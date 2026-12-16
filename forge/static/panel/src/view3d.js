// 3D impact view: the work item at the centre, each hop on its own shell. When the view opens, a light pulse
// travels along the edges hop by hop from the origin (ease-out, about 1.2 s, once) and lights each node as it
// arrives. For an AI agent outside its clearance the breach path is drawn and the breached node turns red; when the
// verdict is stop the panel shows the Stopped stamp (via onStop) as the pulse ends.
// Look: light and clean. Satin spheres with soft contact shadows on an invisible floor, thin lines, two hues at
// most (Atlassian blue for the origin and the pulse, amber for another AI agent's lane) plus red for the breached
// node only. Colours come from the Atlassian design tokens, so the stage follows Jira's light and dark themes.
// Cost: a handful of draw calls whatever the graph size (nodes, shadows and edges are one draw call each).
import * as THREE from 'three';

const HIGH = new Set(['customer', 'incident', 'decision', 'goal']);
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const LABEL_H = 18;
const NARROW = 420; // Jira's issue view with its right sidebar renders the panel about 340px wide
const TAN = Math.tan((45 / 2) * (Math.PI / 180));
const PULSE_MS = 1200; // the whole pulse, origin to the outer shell
const SEG = 10; // sub-segments per edge, so the pulse can travel along it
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
  };
  P.dark = P.bg.getHSL({}).l < 0.5;
  // Neutrals: unreached nodes sit close to the stage, reached ones are slate, high-risk ones a deeper slate.
  P.idle = P.sub.clone().lerp(P.bg, P.dark ? 0.55 : 0.62);
  P.lo = P.sub.clone().lerp(P.bg, P.dark ? 0.05 : 0.18);
  P.hi = P.ink.clone().lerp(P.sub, P.dark ? 0.15 : 0.42);
  P.edgeIdle = P.bg.clone().lerp(P.sub, P.dark ? 0.22 : 0.2);
  P.edgeOn = P.bg.clone().lerp(P.sub, P.dark ? 0.5 : 0.55);
  P.path = P.ink.clone();
  P.shadow = P.dark ? new THREE.Color(0, 0, 0) : P.bg.clone().lerp(P.ink, 0.55);
  return P;
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const easeOut = (x) => 1 - (1 - clamp(x, 0, 1)) ** 3;

/** A soft round contact shadow: dark in the middle, fading to nothing. */
function shadowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  // White with an alpha falloff: the colour comes from each instance (the stage colour pulled toward the shadow colour).
  grad.addColorStop(0, 'rgba(255,255,255,0.6)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.25)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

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

export function mount3d(host, labelsHost, { onStop = () => {} } = {}) {
  const stage = host.closest('.stage') || host;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  host.innerHTML = '';
  host.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  // Soft studio light: a sky/ground fill for the satin falloff, one key light from the upper left, a weak rim.
  const hemi = new THREE.HemisphereLight(0xffffff, 0xd8dde3, 1.35);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xffffff, 1.5);
  key.position.set(-5, 9, 7);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xffffff, 0.35);
  rim.position.set(6, 2, -6);
  scene.add(rim);
  const world = new THREE.Group();
  scene.add(world);
  const shadowTex = shadowTexture();
  const unitSphere = new THREE.SphereGeometry(1, 32, 20);
  const unitPlane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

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

  let narrow = false;
  const place = () => {
    camera.position.set(0, Math.sin(rotX) * dist, Math.cos(rotX) * dist);
    camera.lookAt(0, -0.2, 0);
  };
  const size = () => {
    const w = host.clientWidth || 600;
    const h = w < NARROW ? Math.max(240, Math.round(w * 0.76)) : Math.max(300, Math.min(460, Math.round(w * 0.62)));
    renderer.setSize(w, h);
    camera.aspect = w / h;
    // Keep the outer shell inside the frame horizontally on a tall, narrow stage.
    dist = Math.max(11, 6.6 / (TAN * camera.aspect));
    place();
    camera.updateProjectionMatrix();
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
        if (c.geometry !== unitSphere && c.geometry !== unitPlane) c.geometry?.dispose?.();
        c.material?.dispose?.();
      });
    }
    labelsHost.innerHTML = '';
    stage.dataset.lit = '0';
  }

  function show(data, opts = state?.opts || {}) {
    clear();
    const P = palette(stage);
    renderer.setClearColor(P.bg);
    hemi.groundColor.copy(P.dark ? P.bg.clone().lerp(P.sub, 0.2) : P.bg.clone().lerp(P.sub, 0.15));
    hemi.intensity = P.dark ? 1.1 : 1.35;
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
    const outer = (maxHop + 1) * SHELL;
    const floor = -outer * FLAT * 0.92;
    const path = data.breach?.path?.length ? data.breach.path.filter((id) => pos[id]) : [];
    const breached = path.length > 1 ? path[path.length - 1] : null;

    // Nodes: one instanced mesh of satin spheres; colour per instance.
    const order = nodes.slice();
    const nodeMesh = new THREE.InstancedMesh(unitSphere, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0 }), order.length);
    nodeMesh.frustumCulled = false;
    const radius = order.map((n) => (n.id === key ? 0.27 : HIGH.has(n.type) ? 0.19 : 0.13));
    order.forEach((n, i) => nodeMesh.setColorAt(i, P.idle));
    world.add(nodeMesh);

    // Contact shadows on an invisible floor under the whole graph: one instanced mesh.
    const shadowMesh = new THREE.InstancedMesh(unitPlane, new THREE.MeshBasicMaterial({ color: 0xffffff, map: shadowTex, transparent: true, depthWrite: false }), order.length);
    shadowMesh.frustumCulled = false;
    shadowMesh.renderOrder = -1;
    world.add(shadowMesh);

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

    // The agent's clearance boundary: two thin neutral rings just outside the first shell.
    let fence = null;
    if (path.length) {
      fence = new THREE.Group();
      const R = SHELL + 0.35;
      const ringCol = P.sub.clone().lerp(P.bg, 0.35);
      for (const tilt of [Math.PI / 2, 0]) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(R, 0.012, 6, 128), new THREE.MeshBasicMaterial({ color: ringCol, transparent: true, opacity: 0.55 }));
        ring.rotation.x = tilt;
        ring.scale.y = tilt ? 1 : FLAT;
        fence.add(ring);
      }
      world.add(fence);
    }

    const reachedMax = Math.max(0, ...nodes.map((n) => hopOf(n) ?? 0));
    const hover = document.createElement('div');
    hover.className = 'lbl';
    hover.style.opacity = '0';
    state = {
      data, opts, P, hopOf, hopById, pos, SHELL, maxHop, reachedMax, floor, order, radius, nodeMesh, shadowMesh, lines, edges, lane, fence,
      path, breached, labels: [], hoverEl: hover, hover: null, focus: null, lift: new Float32Array(order.length), t0: performance.now(), lit: new Set(), pop: new Map(), stopped: false, settled: false,
    };
    makeLabels();
    if (reduce) settle();
    else paintEdges(0, 0);
    cancelAnimationFrame(raf);
    loop();
  }

  /** Labels for the nodes that matter; on a narrow stage only the epicentre, breach path and top high-risk nodes. */
  function makeLabels() {
    const { data, opts } = state;
    labelsHost.innerHTML = '';
    const key = data.issueKey;
    const path = data.breach?.path || [];
    const pick = opts.labels ? opts.labels(data, narrow) : null;
    const max = narrow ? 24 : 34;
    const short = (n) => {
      const name = String(n.label ?? n.id);
      return name.length > max ? name.slice(0, max - 1) + '…' : name;
    };
    const labelled = data.graph.nodes.filter((n) => (pick ? pick.has(String(n.id)) : n.id === key || (n.hops != null && HIGH.has(n.type)) || path.includes(n.id)));
    state.labels = labelled.map((n) => {
      const d = document.createElement('div');
      d.className = 'lbl';
      d.textContent = short(n);
      d.style.opacity = '0';
      labelsHost.appendChild(d);
      return { n, d, w: d.offsetWidth, h: d.offsetHeight || LABEL_H };
    });
    state.short = short;
    labelsHost.appendChild(state.hoverEl);
  }

  /** Jump to the end state: every reached node lit, edges at rest, no pulse. */
  function settle() {
    for (const n of state.data.graph.nodes) if (state.hopOf(n) != null) light(n, true);
    state.settled = true;
    if (state.lane) stage.dataset.pulse2 = 'still';
    paintEdges(Infinity, Infinity);
    finish();
  }

  function colourOf(n) {
    const { data, P, breached } = state;
    if (n.id === data.issueKey) return P.blue;
    if (n.id === breached) return P.red;
    if (n.shared) return P.amber;
    return HIGH.has(n.type) ? P.hi : P.lo;
  }

  function light(n, still = false) {
    const { lit, order, nodeMesh } = state;
    if (lit.has(n.id)) return;
    lit.add(n.id);
    stage.dataset.lit = String(lit.size);
    nodeMesh.setColorAt(order.indexOf(n), colourOf(n));
    nodeMesh.instanceColor.needsUpdate = true;
    if (!still && !reduce) state.pop.set(n.id, performance.now());
  }

  function finish() {
    if (state.stopped) return;
    state.stopped = true;
    const { data, P, pos, path } = state;
    // The breach path: a thin solid line from the origin to the breached node, drawn once the pulse arrives.
    if (path.length > 1) {
      const curve = new THREE.CurvePath();
      for (let i = 0; i < path.length - 1; i++) curve.add(new THREE.LineCurve3(pos[path[i]], pos[path[i + 1]]));
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 12 * (path.length - 1), 0.028, 8), new THREE.MeshBasicMaterial({ color: P.path }));
      tube.userData.breach = true;
      world.add(tube);
    }
    if (data.verdict === 'stop') onStop();
  }

  /**
   * Edge colours for a pulse front (in hops from the origin) and the lane pulse front (in hops from the other
   * item). Behind the front an edge rests in slate; at the front it is blue (amber for the lane pulse), fading.
   */
  const ca = new THREE.Color();
  function paintEdges(front, front2, fade = 1) {
    const { edges, hopById, P, lines, lane } = state;
    const col = lines.geometry.attributes.color;
    const arr = col.array;
    const put = (k, c) => c.toArray(arr, k);
    edges.forEach((e, i) => {
      const ha = hopById.get(e.from), hb = hopById.get(e.to);
      const la = lane?.d2.get(e.from), lb = lane?.d2.get(e.to);
      for (let s = 0; s <= SEG; s++) {
        const t = s / SEG;
        let c = P.edgeIdle;
        if (ha != null && hb != null) {
          const u = ha + (hb - ha) * t;
          const k = front - u;
          if (k >= 0) {
            ca.copy(P.edgeOn).lerp(P.blue, Math.exp(-k * 2.6) * fade);
            c = ca;
          }
        }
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

  const v = new THREE.Vector3();
  function placeLabels(liftOf) {
    const w = renderer.domElement.clientWidth;
    const h = renderer.domElement.clientHeight;
    const items = state.labels.map((L) => {
      v.copy(state.pos[L.n.id]);
      v.y += liftOf(L.n.id);
      v.applyMatrix4(world.matrixWorld).project(camera);
      return { L, sx: (v.x * 0.5 + 0.5) * w, sy: (-v.y * 0.5 + 0.5) * h, vis: v.z < 1 };
    });
    // Epicentre first so it keeps its spot, then top to bottom; later labels move out of the way.
    items.sort((a, b) => (b.L.n.id === state.data.issueKey) - (a.L.n.id === state.data.issueKey) || a.sy - b.sy);
    const placed = [];
    const stamp = stage.parentElement?.querySelector('.stamp');
    if (stamp) {
      const a = stamp.getBoundingClientRect(), b = stage.getBoundingClientRect();
      placed.push({ x: a.left - b.left, y: a.top - b.top, w: a.width, h: a.height });
    }
    const hits = (x, y, lw, lh) => placed.find((p) => x < p.x + p.w + 2 && p.x < x + lw + 2 && y < p.y + p.h && p.y < y + lh);
    const spot = (sx, sy, lw, lh) => {
      const right = clamp(sx + 10, 0, Math.max(0, w - lw));
      const left = clamp(sx - 10 - lw, 0, Math.max(0, w - lw));
      let x = sx + 10 + lw > w ? left : right;
      let y = clamp(sy - lh / 2, 0, h - lh);
      for (let tries = 0; tries < 10; tries++) {
        const hit = hits(x, y, lw, lh);
        if (!hit) break;
        const other = x === right ? left : right;
        if (!hits(other, y, lw, lh)) {
          x = other;
          break;
        }
        const down = hit.y + hit.h + 1;
        y = down + lh <= h ? down : clamp(hit.y - lh - 1, 0, h - lh);
      }
      return [x, y];
    };
    const active = state.hover ?? (state.focus ? state.order.find((n) => n.id === state.focus) : null);
    for (const { L, sx, sy, vis } of items) {
      if (!vis) {
        L.d.style.opacity = '0';
        continue;
      }
      const [x, y] = spot(sx, sy, L.w, L.h);
      placed.push({ x, y, w: L.w, h: L.h });
      L.d.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      L.d.style.opacity = state.lit.has(L.n.id) || active?.id === L.n.id ? '1' : '0.35';
      L.d.classList.toggle('on', active?.id === L.n.id);
    }
    // A hovered node without a label of its own gets a temporary one, placed last.
    const H = state.hoverEl;
    if (active && !state.labels.some((L) => L.n.id === active.id)) {
      if (H.dataset.id !== active.id) {
        H.dataset.id = active.id;
        H.textContent = state.short(active);
        H.classList.add('on');
      }
      v.copy(state.pos[active.id]);
      v.y += liftOf(active.id);
      v.applyMatrix4(world.matrixWorld).project(camera);
      const lw = H.offsetWidth, lh = H.offsetHeight || LABEL_H;
      const [x, y] = spot((v.x * 0.5 + 0.5) * w, (-v.y * 0.5 + 0.5) * h, lw, lh);
      H.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      H.style.opacity = '1';
    } else if (H.style.opacity !== '0') {
      H.style.opacity = '0';
      H.dataset.id = '';
    }
  }

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  const p3 = new THREE.Vector3();
  const sh = new THREE.Color();
  function loop() {
    raf = requestAnimationFrame(loop);
    const now = performance.now();
    // Idle: a slow sway around the start angle until the person drags, scrolls or uses the keys.
    const sway = idle && !reduce && state ? Math.sin((now - state.t0) / 5200) * 0.22 : 0;
    world.rotation.set(0, rotY + sway, 0);
    place();
    world.updateMatrixWorld();
    if (state) {
      const { data, order, radius, nodeMesh, shadowMesh, floor, lift, P } = state;
      const t = (now - state.t0) / PULSE_MS;
      if (!reduce && !state.settled) {
        const front = easeOut(t) * (state.reachedMax + 0.6);
        const front2 = state.lane ? easeOut(t) * (state.lane.reach + 0.6) : 0;
        for (const n of data.graph.nodes) {
          const hop = state.hopOf(n);
          if (hop != null && hop <= front) light(n);
        }
        // After the pulse the blue trail fades out over 0.4 s.
        const fade = t <= 1 ? 1 : Math.max(0, 1 - (t - 1) / 0.33);
        paintEdges(front, front2, fade);
        if (t >= 1) finish();
        if (fade === 0) {
          state.settled = true;
          for (const n of data.graph.nodes) if (state.hopOf(n) != null) light(n, true);
          paintEdges(Infinity, Infinity, 0);
          if (state.lane) stage.dataset.pulse2 = 'done';
        }
      }
      // Hover and keyboard focus lift a node; a node that just lit pops a little.
      const active = state.hover?.id ?? state.focus;
      const liftOf = (id) => lift[order.findIndex((n) => n.id === id)] || 0;
      order.forEach((n, i) => {
        const target = n.id === active ? 0.16 : 0;
        lift[i] = reduce ? target : lift[i] + (target - lift[i]) * 0.2;
        const started = state.pop.get(n.id);
        const pop = started && !reduce ? 1 + 0.18 * Math.sin(Math.PI * clamp((now - started) / 320, 0, 1)) : 1;
        const r = radius[i] * pop * (1 + lift[i] * 0.9);
        p3.copy(state.pos[n.id]);
        p3.y += lift[i];
        nodeMesh.setMatrixAt(i, m4.compose(p3, q, sc.setScalar(r)));
        // The shadow sits on the floor under the node: smaller and darker when the node is close to it.
        const height = p3.y - floor;
        const near = clamp(1 - height / (Math.abs(floor) * 2), 0, 1);
        p3.y = floor;
        const spread = r * (4.2 + (1 - near) * 3.5);
        shadowMesh.setMatrixAt(i, m4.compose(p3, q, sc.set(spread, 1, spread)));
        shadowMesh.setColorAt(i, sh.copy(P.bg).lerp(P.shadow, 0.1 + 0.4 * near * near));
      });
      nodeMesh.instanceMatrix.needsUpdate = true;
      shadowMesh.instanceMatrix.needsUpdate = true;
      shadowMesh.instanceColor.needsUpdate = true;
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
  };
}
