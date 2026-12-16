// 3D blast radius: the epicenter at the centre, each hop on its own shell, a shockwave sphere that
// expands outward and lights each shell as it arrives. For an agent outside its clearance, the
// clearance shell turns red when the wave hits a denied node, the wave freezes, and the breach path glows.
import * as THREE from 'three';

const HIGH = new Set(['customer', 'incident', 'decision', 'goal']);
const COL = { hi: 0xe2483d, lo: 0x2ab3a3, ep: 0xffffff, idle: 0x5a6470, wave: 0xe2483d, fence: 0x2ab3a3, stop: 0xff3b30 };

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

export function mount3d(host, labelsHost) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0x14181c);
  host.innerHTML = '';
  host.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x14181c, 9, 22);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(0, 3.2, 11);
  camera.lookAt(0, 0, 0);
  scene.add(new THREE.AmbientLight(0xffffff, 0.55));
  const sun = new THREE.DirectionalLight(0xffffff, 1.1);
  sun.position.set(4, 8, 6);
  scene.add(sun);
  const world = new THREE.Group();
  scene.add(world);

  let state = null;
  let raf = 0;
  let drag = null;
  let rotY = 0.4;
  let rotX = 0.12;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const size = () => {
    const w = host.clientWidth || 600;
    const h = Math.max(300, Math.min(460, Math.round(w * 0.62)));
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(size).observe(host);
  size();

  renderer.domElement.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, ry: rotY, rx: rotX }; });
  addEventListener('pointerup', () => { drag = null; });
  addEventListener('pointermove', (e) => {
    if (!drag) return;
    rotY = drag.ry + (e.clientX - drag.x) * 0.008;
    rotX = Math.max(-0.6, Math.min(0.8, drag.rx + (e.clientY - drag.y) * 0.006));
  });

  function clear() {
    while (world.children.length) {
      const o = world.children.pop();
      o.geometry?.dispose?.();
      o.material?.dispose?.();
    }
    labelsHost.innerHTML = '';
  }

  function show(data) {
    clear();
    const nodes = data.graph.nodes;
    const maxHop = Math.max(1, ...nodes.map((n) => n.hops ?? 0));
    const SHELL = 4.2 / maxHop;
    const groups = {};
    for (const n of nodes) {
      const k = n.id === data.issueKey ? 0 : n.hops == null ? maxHop + 1 : n.hops;
      (groups[k] ||= []).push(n);
    }
    const pos = {};
    for (const [k, list] of Object.entries(groups)) {
      list.sort((a, b) => a.type.localeCompare(b.type) || a.id.localeCompare(b.id));
      const pts = Number(k) === 0 ? [new THREE.Vector3()] : shellPoints(list.length, Number(k) * SHELL);
      list.forEach((n, i) => (pos[n.id] = pts[i]));
    }

    const meshes = {};
    for (const n of nodes) {
      const r = n.id === data.issueKey ? 0.26 : HIGH.has(n.type) ? 0.18 : 0.12;
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), new THREE.MeshStandardMaterial({ color: COL.idle, roughness: 0.45, emissive: 0x000000 }));
      m.position.copy(pos[n.id]);
      m.userData = n;
      world.add(m);
      meshes[n.id] = m;
    }
    const edgeObjs = data.graph.edges.map((e) => {
      const g = new THREE.BufferGeometry().setFromPoints([pos[e.from], pos[e.to]]);
      const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x8a96a3, transparent: true, opacity: 0.18 }));
      l.userData = e;
      world.add(l);
      return l;
    });

    const wave = new THREE.Mesh(
      new THREE.SphereGeometry(1, 40, 24),
      new THREE.MeshBasicMaterial({ color: COL.wave, transparent: true, opacity: 0.16, wireframe: true }),
    );
    wave.scale.setScalar(0.01);
    world.add(wave);

    let fence = null;
    const breach = data.breach;
    if (breach) {
      fence = new THREE.Mesh(
        new THREE.SphereGeometry(SHELL * 1.0 + 0.35, 40, 24),
        new THREE.MeshBasicMaterial({ color: COL.fence, transparent: true, opacity: 0.1, depthWrite: false }),
      );
      world.add(fence);
    }

    // labels for the nodes that matter
    const labelled = nodes.filter((n) => n.id === data.issueKey || (n.hops != null && HIGH.has(n.type)) || breach?.path?.includes(n.id));
    const labels = labelled.map((n) => {
      const d = document.createElement('div');
      d.className = 'lbl';
      d.textContent = n.label.length > 34 ? n.label.slice(0, 33) + '…' : n.label;
      labelsHost.appendChild(d);
      return { n, d };
    });

    const stopHop = breach ? Math.max(1, breach.path.length - 1) : Infinity;
    state = { data, meshes, edgeObjs, wave, fence, labels, pos, SHELL, maxHop, stopHop, t0: performance.now(), lit: new Set(), stopped: false };
    if (reduce) {
      for (const n of nodes) light(n);
      finish();
    }
    cancelAnimationFrame(raf);
    loop();
  }

  function light(n) {
    const { meshes, data, lit } = state;
    if (lit.has(n.id)) return;
    lit.add(n.id);
    const m = meshes[n.id];
    const c = n.id === data.issueKey ? COL.ep : HIGH.has(n.type) ? COL.hi : COL.lo;
    m.material.color.setHex(c);
    m.material.emissive.setHex(c);
    m.material.emissiveIntensity = 0.35;
    m.userData.pop = performance.now();
    for (const l of state.edgeObjs) {
      if (lit.has(l.userData.from) && lit.has(l.userData.to)) l.material.opacity = 0.55, l.material.color.setHex(0xe2483d);
    }
  }

  function finish() {
    const { data, fence } = state;
    if (data.breach) {
      state.stopped = true;
      const stamp = document.createElement('div');
      stamp.className = 'stamp';
      stamp.textContent = 'Stopped';
      labelsHost.appendChild(stamp);
      if (fence) fence.material.color.setHex(COL.stop), (fence.material.opacity = 0.2);
      const p = data.breach.path;
      for (let i = 0; i < p.length - 1; i++) {
        const g = new THREE.BufferGeometry().setFromPoints([state.pos[p[i]], state.pos[p[i + 1]]]);
        const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(state.pos[p[i]], state.pos[p[i + 1]]), 1, 0.05, 8), new THREE.MeshBasicMaterial({ color: COL.stop }));
        g.dispose();
        tube.userData.breach = true;
        world.add(tube);
      }
    }
  }

  const v = new THREE.Vector3();
  function loop() {
    raf = requestAnimationFrame(loop);
    if (!drag && !reduce) rotY += 0.0018;
    world.rotation.set(rotX, rotY, 0);
    if (state) {
      const { data, wave, SHELL, maxHop, stopHop } = state;
      const elapsed = (performance.now() - state.t0) / 1000;
      const speed = 1.15; // shells per second
      let front = elapsed * speed;
      if (front >= stopHop + 0.15 && data.breach && !state.stopped) finish();
      if (!reduce) {
        const r = Math.min(front, maxHop + 0.4) * SHELL;
        wave.scale.setScalar(Math.max(0.01, r));
        wave.material.opacity = 0.16 * (1 - Math.min(1, front / (maxHop + 1)) * 0.6);
        for (const n of data.graph.nodes) {
          const hop = n.id === data.issueKey ? 0 : n.hops;
          if (hop != null && hop <= front) light(n);
        }
        if (front > maxHop + 0.4) wave.visible = false;
      }
      const now = performance.now();
      for (const m of Object.values(state.meshes)) {
        const p = m.userData.pop;
        const s = p ? 1 + 0.6 * Math.max(0, 1 - (now - p) / 400) : 1;
        m.scale.setScalar(s);
      }
      if (state.fence && state.stopped) state.fence.material.opacity = 0.14 + 0.08 * Math.sin(now / 180);
      const w = renderer.domElement.clientWidth;
      const h = renderer.domElement.clientHeight;
      for (const { n, d } of state.labels) {
        v.copy(state.pos[n.id]).applyMatrix4(world.matrixWorld).project(camera);
        d.style.transform = `translate(${(v.x * 0.5 + 0.5) * w + 10}px, ${(-v.y * 0.5 + 0.5) * h - 8}px)`;
        d.style.opacity = state.lit.has(n.id) ? (v.z < 1 ? 1 : 0) : 0.25;
      }
    }
    renderer.render(scene, camera);
  }

  return { show, replay: () => state && show(state.data) };
}
