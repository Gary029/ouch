// 3D blast radius: the epicenter at the centre, each hop on its own shell, a shockwave sphere that
// expands outward and lights each shell as it arrives. For an agent outside its clearance, the
// breach path turns into a solid red line when the wave reaches the denied node. When the verdict
// is stop, the clearance ring turns red and the panel shows the Stopped stamp (via onStop).
// Colours come from the Atlassian design tokens, so the stage follows Jira's light and dark themes.
import * as THREE from 'three';

const HIGH = new Set(['customer', 'incident', 'decision', 'goal']);
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const LABEL_H = 18;
const NARROW = 420; // Jira's issue view with its right sidebar renders the panel about 340px wide
const TAN = Math.tan((45 / 2) * (Math.PI / 180));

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
    pts.push(new THREE.Vector3(Math.cos(t) * rad * r, y * r * 0.75, Math.sin(t) * rad * r));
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
    hi: cssColor(el, 'var(--ds-icon-danger, #c9372c)'),
    lo: cssColor(el, 'var(--ds-icon-success, #22a06b)'),
    sh: cssColor(el, 'var(--ds-icon-warning, #e56910)'),
  };
  P.idle = P.sub.clone().lerp(P.bg, 0.3);
  P.dark = P.bg.getHSL({}).l < 0.5;
  return P;
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

export function mount3d(host, labelsHost, { onStop = () => {} } = {}) {
  const stage = host.closest('.stage') || host;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  host.innerHTML = '';
  host.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xffffff, 9, 22);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(0, 3.2, 11);
  camera.lookAt(0, 0, 0);
  scene.add(new THREE.AmbientLight(0xffffff, 1.1));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(4, 8, 6);
  scene.add(sun);
  const world = new THREE.Group();
  scene.add(world);

  let state = null;
  let raf = 0;
  let drag = null;
  let rotY = 0.4;
  let rotX = 0.12;
  let reduce = motion.matches;
  motion.addEventListener?.('change', (e) => {
    reduce = e.matches;
    if (reduce && state) settle();
  });

  let narrow = false;
  const size = () => {
    const w = host.clientWidth || 600;
    const h = w < NARROW ? Math.max(240, Math.round(w * 0.76)) : Math.max(300, Math.min(460, Math.round(w * 0.62)));
    renderer.setSize(w, h);
    camera.aspect = w / h;
    // Keep the outer shell inside the frame horizontally on a tall, narrow stage.
    const dist = Math.max(11, 6.6 / (TAN * camera.aspect));
    camera.position.set(0, (3.2 * dist) / 11, dist);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    const was = narrow;
    narrow = w < NARROW;
    stage.classList.toggle('narrow', narrow);
    if (state && was !== narrow) makeLabels();
  };
  new ResizeObserver(size).observe(host);
  size();

  const endDrag = () => {
    drag = null;
    stage.classList.remove('dragging');
  };
  renderer.domElement.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, y: e.clientY, ry: rotY, rx: rotX };
    stage.classList.add('dragging');
  });
  addEventListener('pointerup', endDrag);
  addEventListener('pointercancel', endDrag);
  addEventListener('pointermove', (e) => {
    if (!drag) return;
    rotY = drag.ry + (e.clientX - drag.x) * 0.008;
    rotX = clamp(drag.rx + (e.clientY - drag.y) * 0.006, -0.6, 0.8);
  });
  stage.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-0.2, 0], ArrowRight: [0.2, 0], ArrowUp: [0, -0.12], ArrowDown: [0, 0.12] }[e.key];
    if (!step) return;
    e.preventDefault();
    rotY += step[0];
    rotX = clamp(rotX + step[1], -0.6, 0.8);
  });

  function clear() {
    for (const o of [...world.children]) {
      world.remove(o);
      o.traverse((c) => {
        c.geometry?.dispose?.();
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
    scene.fog.color.copy(P.bg);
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

    const meshes = {};
    for (const n of nodes) {
      const r = n.id === key ? 0.26 : HIGH.has(n.type) ? 0.18 : 0.12;
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), new THREE.MeshStandardMaterial({ color: P.idle, roughness: 0.7, metalness: 0 }));
      m.position.copy(pos[n.id]);
      m.userData = { n, pop: 0 };
      world.add(m);
      meshes[n.id] = m;
    }
    const edgeObjs = data.graph.edges
      .filter((e) => pos[e.from] && pos[e.to])
      .map((e) => {
        const g = new THREE.BufferGeometry().setFromPoints([pos[e.from], pos[e.to]]);
        const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: P.sub, transparent: true, opacity: 0.25 }));
        l.userData = e;
        world.add(l);
        return l;
      });

    const wave = new THREE.Mesh(
      new THREE.SphereGeometry(1, 40, 24),
      new THREE.MeshBasicMaterial({ color: P.hi, transparent: true, opacity: P.dark ? 0.22 : 0.3, wireframe: true, depthWrite: false }),
    );
    wave.scale.setScalar(0.01);
    world.add(wave);

    // Another AI agent's lane: a second, smaller amber pulse from its work item, so the two waves meet at the
    // shared nodes. Only when that item is in the graph and some node is shared; never with reduced motion.
    let wave2 = null;
    const other = opts.other;
    const sharedIds = nodes.filter((n) => n.shared && pos[n.id]).map((n) => n.id);
    if (other && pos[other.itemKey] && other.itemKey !== key && sharedIds.length) {
      const origin = pos[other.itemKey];
      const reachR = Math.max(...sharedIds.map((id) => origin.distanceTo(pos[id]))) + 0.25;
      wave2 = new THREE.Mesh(
        new THREE.SphereGeometry(1, 32, 18),
        new THREE.MeshBasicMaterial({ color: P.sh, transparent: true, opacity: P.dark ? 0.2 : 0.26, wireframe: true, depthWrite: false }),
      );
      wave2.position.copy(origin);
      wave2.scale.setScalar(0.01);
      wave2.userData = { reachR };
      wave2.visible = !reduce;
      world.add(wave2);
    }
    stage.dataset.pulse2 = wave2 ? (reduce ? 'still' : 'on') : 'none';

    // The agent's clearance boundary: two thin rings (equator and meridian) just outside the first shell.
    let fence = null;
    const breach = data.breach?.path?.length ? data.breach : null;
    if (breach) {
      fence = new THREE.Group();
      const R = SHELL + 0.35;
      for (const tilt of [Math.PI / 2, 0]) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(R, 0.016, 6, 128), new THREE.MeshBasicMaterial({ color: P.lo, transparent: true, opacity: 0.7 }));
        ring.rotation.x = tilt;
        ring.scale.y = tilt ? 1 : 0.75; // match the flattened shells
        fence.add(ring);
      }
      world.add(fence);
    }

    const reachedMax = Math.max(0, ...nodes.map((n) => hopOf(n) ?? 0));
    const stopHop = breach ? Math.max(1, breach.path.length - 1) : data.verdict === 'stop' ? reachedMax : Infinity;
    state = { data, opts, P, hopOf, meshes, edgeObjs, wave, wave2, fence, labels: [], pos, SHELL, maxHop, stopHop, t0: performance.now(), lit: new Set(), stopped: false };
    makeLabels();
    if (reduce) settle();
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
    const labelled = data.graph.nodes.filter((n) => (pick ? pick.has(String(n.id)) : n.id === key || (n.hops != null && HIGH.has(n.type)) || path.includes(n.id)));
    state.labels = labelled.map((n) => {
      const d = document.createElement('div');
      d.className = 'lbl';
      const name = String(n.label ?? n.id);
      d.textContent = name.length > max ? name.slice(0, max - 1) + '…' : name;
      d.style.opacity = '0';
      labelsHost.appendChild(d);
      return { n, d, w: d.offsetWidth, h: d.offsetHeight || LABEL_H };
    });
  }

  /** Jump to the end state: light every reached node, no wave, no pop. */
  function settle() {
    for (const n of state.data.graph.nodes) if (state.hopOf(n) != null) light(n);
    state.wave.visible = false;
    if (state.wave2) state.wave2.visible = false;
    if (state.wave2) stage.dataset.pulse2 = 'still';
    finish();
  }

  function light(n) {
    const { meshes, data, lit, P } = state;
    if (lit.has(n.id)) return;
    lit.add(n.id);
    stage.dataset.lit = String(lit.size);
    const m = meshes[n.id];
    m.material.color.copy(n.id === data.issueKey ? P.ink : n.shared ? P.sh : HIGH.has(n.type) ? P.hi : P.lo);
    m.userData.pop = reduce ? 0 : performance.now();
    for (const l of state.edgeObjs) {
      if (lit.has(l.userData.from) && lit.has(l.userData.to)) {
        l.material.opacity = 0.75;
        l.material.color.copy(P.hi);
      }
    }
  }

  function finish() {
    if (state.stopped) return;
    state.stopped = true;
    const { data, fence, P, pos } = state;
    if (data.verdict === 'stop') {
      if (fence) for (const ring of fence.children) ring.material.color.copy(P.hi), (ring.material.opacity = 0.9);
      onStop();
    }
    const p = data.breach?.path || [];
    for (let i = 0; i < p.length - 1; i++) {
      if (!pos[p[i]] || !pos[p[i + 1]]) continue;
      const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(pos[p[i]], pos[p[i + 1]]), 1, 0.045, 8), new THREE.MeshBasicMaterial({ color: P.hi }));
      tube.userData.breach = true;
      world.add(tube);
    }
  }

  const v = new THREE.Vector3();
  function placeLabels() {
    const w = renderer.domElement.clientWidth;
    const h = renderer.domElement.clientHeight;
    const items = state.labels.map((L) => {
      v.copy(state.pos[L.n.id]).applyMatrix4(world.matrixWorld).project(camera);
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
    for (const { L, sx, sy, vis } of items) {
      if (!vis) {
        L.d.style.opacity = '0';
        continue;
      }
      const { w: lw, h: lh } = L;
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
      placed.push({ x, y, w: lw, h: lh });
      L.d.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      L.d.style.opacity = state.lit.has(L.n.id) ? '1' : '0.35';
    }
  }

  function loop() {
    raf = requestAnimationFrame(loop);
    if (!drag && !reduce) rotY += 0.0018;
    world.rotation.set(rotX, rotY, 0);
    world.updateMatrixWorld();
    if (state) {
      const { data, wave, SHELL, maxHop, stopHop, hopOf } = state;
      const now = performance.now();
      if (!reduce) {
        const front = ((now - state.t0) / 1000) * 1.15; // shells per second
        if (wave.visible) {
          wave.scale.setScalar(Math.max(0.01, Math.min(front, maxHop + 0.4) * SHELL));
          wave.material.opacity = (state.P.dark ? 0.22 : 0.3) * (1 - Math.min(1, front / (maxHop + 1)) * 0.6);
          if (front > maxHop + 0.4) wave.visible = false;
        }
        const w2 = state.wave2;
        if (w2?.visible) {
          // Same speed as the main wave, so both fronts reach the shared nodes at about the same moment.
          const r = front * SHELL;
          w2.scale.setScalar(Math.max(0.01, Math.min(r, w2.userData.reachR)));
          w2.material.opacity = (state.P.dark ? 0.2 : 0.26) * (1 - Math.min(1, r / (w2.userData.reachR * 1.6)));
          if (r > w2.userData.reachR * 1.6 || front > maxHop + 0.4) {
            w2.visible = false;
            stage.dataset.pulse2 = 'done';
          }
        }
        for (const n of data.graph.nodes) {
          const hop = hopOf(n);
          if (hop != null && hop <= front) light(n);
        }
        if (front >= stopHop + 0.15) finish();
      }
      for (const m of Object.values(state.meshes)) {
        const p = m.userData.pop;
        m.scale.setScalar(p && !reduce ? 1 + 0.45 * Math.max(0, 1 - (now - p) / 350) : 1);
      }
      if (state.fence && state.stopped && data.verdict === 'stop' && !reduce) {
        for (const ring of state.fence.children) ring.material.opacity = 0.75 + 0.2 * Math.sin(now / 220);
      }
      placeLabels();
    }
    renderer.render(scene, camera);
  }

  return { show, replay: () => state && show(state.data, state.opts), clear };
}
