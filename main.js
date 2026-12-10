import * as THREE from "three";
import * as S from "./scene.js";
import { createDetector, classify, stabilize, OneEuro } from "./hands.js";

const W = 960, H = 540, DWELL = 0.9;
const $ = id => document.getElementById(id);
const video = $("cam"), hud = $("hud").getContext("2d");
const renderer = new THREE.WebGLRenderer({ canvas: $("gl"), antialias: true, alpha: true });
renderer.setSize(W, H, false);
const camera = new THREE.PerspectiveCamera(2 * Math.atan(H / 2 / (0.85 * W)) * 180 / Math.PI, W / H, 0.1, 100);
const ray = new THREE.Raycaster();

let mode = "move", multi = false, detector, lastVideoTime = -1;
let hands = {}, pinchKeys = "", grab, sculpt, two;
let dwell = { target: null }, toast = "", toastUntil = 0;
let yaw, pitch;

function orbit(dyaw, dpitch) {
  yaw += dyaw;
  pitch = THREE.MathUtils.clamp(pitch + dpitch, -1.4, 1.4);
  camera.position.set(Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw)).multiplyScalar(4.6);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
}
const resetCamera = () => { yaw = 0.35; pitch = 0.3; orbit(0, 0); };
const axis = i => new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, i); // 0 kanan, 1 atas, 2 belakang
const forward = () => axis(2).negate();
const depthOf = v => v.clone().sub(camera.position).dot(forward());
const focal = 0.85 * W;
const unproject = (p, depth) => camera.position.clone()
  .addScaledVector(forward(), depth)
  .addScaledVector(axis(0), (p[0] - W / 2) * depth / focal)
  .addScaledVector(axis(1), -(p[1] - H / 2) * depth / focal);

function pick(p) {
  S.items.updateMatrixWorld();
  ray.setFromCamera(new THREE.Vector2(p[0] / W * 2 - 1, 1 - p[1] / H * 2), camera);
  return ray.intersectObjects(S.items.children)[0]?.object;
}

const say = (text, secs = 3) => { toast = text; toastUntil = performance.now() / 1000 + secs; };

const ACTIONS = { move: "MOVE", sculpt: "SCULPT", inflate: "INFLATE", add_cube: "CUBE", add_sphere: "SPHERE",
  add_cylinder: "CYL", add_cone: "CONE", add_torus: "TORUS", multi: "MULTI", merge: "MERGE",
  shrink: "KECIL", undo: "UNDO", redo: "REDO", delete: "DEL", export: "EXPORT" };

function execute(a) {
  if (["move", "sculpt", "inflate"].includes(a)) mode = a;
  else if (a.startsWith("add_")) { S.add(a.slice(4)); mode = "move"; }
  else if (a === "multi") { multi = !multi; say("Seleksi banyak: " + (multi ? "aktif" : "nonaktif")); }
  else if (a === "merge") say(S.merge() ? "Objek digabung" : "Pilih minimal 2 objek dengan MULTI");
  else if (a === "shrink") {
    const o = S.current();
    if (!o) return say("Belum ada objek terpilih");
    S.pushUndo();
    S.current().scale.setScalar(Math.max(0.2, o.scale.x * 0.8));
  }
  else if (a === "undo") say(S.undo() ? "Undo berhasil" : "Tidak ada aksi");
  else if (a === "redo") say(S.redo() ? "Redo berhasil" : "Tidak ada aksi");
  else if (a === "delete") S.remove();
  else if (a === "export") say(S.exportAll() ? "File diunduh" : "Scene kosong");
  grab = sculpt = two = null;
}

for (const [name, label] of Object.entries(ACTIONS)) {
  const b = Object.assign(document.createElement("button"), { textContent: label, onclick: () => execute(name) });
  b.dataset.a = name;
  $("bar").append(b);
}

function point(p, now) {
  const rect = $("stage").getBoundingClientRect();
  const x = rect.left + p[0] / W * rect.width, y = rect.top + p[1] / H * rect.height;
  const button = [...$("bar").children].find(b => {
    const r = b.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  });
  const target = button || pick(p) || null;
  if (target !== dwell.target) dwell = { target, start: now, fired: false };
  if (!target) return;
  dwell.progress = Math.min((now - dwell.start) / DWELL, 1);
  if (dwell.progress < 1 || dwell.fired) return;
  dwell.fired = true;
  if (button) execute(button.dataset.a);
  else S.select(target, multi);
}

function pinch(p, dx, dy) {
  if (mode === "move") {
    if (!grab) {
      const o = pick(p);
      if (!o) return;
      S.select(o);
      S.pushUndo();
      const depth = depthOf(o.position);
      grab = { o, depth, offset: o.position.clone().sub(unproject(p, depth)) };
    } else grab.o.position.copy(unproject(p, grab.depth)).add(grab.offset);
    return;
  }
  if (!sculpt) {
    const o = pick(p);
    if (!o) return;
    S.select(o);
    S.pushUndo();
    const pos = o.geometry.attributes.position, nor = o.geometry.attributes.normal;
    const radius = +$("brush").value, verts = [];
    let sum = 0, total = 0;
    for (let i = 0; i < pos.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      const n = new THREE.Vector3().fromBufferAttribute(nor, i);
      if (camera.position.clone().sub(v).dot(n.clone().applyQuaternion(o.quaternion)) <= 0) continue;
      const s = v.clone().project(camera);
      const d = Math.hypot((s.x + 1) / 2 * W - p[0], (1 - s.y) / 2 * H - p[1]);
      if (d >= radius) continue;
      const w = Math.exp(-2 * (d / radius) ** 2);
      verts.push([i, w]); sum += depthOf(v) * w; total += w;
    }
    sculpt = { o, verts, depth: total ? sum / total : depthOf(o.position) };
    return;
  }
  const { o, verts, depth } = sculpt, k = depth / focal / o.scale.x;
  const pos = o.geometry.attributes.position, nor = o.geometry.attributes.normal;
  const delta = axis(0).multiplyScalar(dx * k).addScaledVector(axis(1), -dy * k)
    .applyQuaternion(o.quaternion.clone().invert());
  for (const [i, w] of verts) {
    const d = mode === "sculpt" ? delta : new THREE.Vector3().fromBufferAttribute(nor, i).multiplyScalar(-dy * k * 1.5);
    pos.setXYZ(i, pos.getX(i) + d.x * w, pos.getY(i) + d.y * w, pos.getZ(i) + d.z * w);
  }
  pos.needsUpdate = true;
  o.geometry.computeVertexNormals();
  o.geometry.computeBoundingSphere();
}

function twoHands(a, b) {
  const o = S.current();
  const dist = Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]), 1), angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
  if (!two) { S.pushUndo(); two = { o: S.current(), dist, angle, scale: o.scale.x, q: o.quaternion.clone() }; return; }
  two.o.scale.setScalar(THREE.MathUtils.clamp(two.scale * dist / two.dist, 0.2, 5));
  const da = Math.atan2(Math.sin(angle - two.angle), Math.cos(angle - two.angle));
  two.o.quaternion.copy(two.q).premultiply(new THREE.Quaternion().setFromAxisAngle(forward(), da));
}

function update(result, now) {
  const next = {}, aspect = video.videoWidth / video.videoHeight;
  const map = (v) => THREE.MathUtils.clamp((v - 0.1) / 0.8, 0, 1);
  result.landmarks.forEach((raw, i) => {
    const lm = raw.map(q => ({ x: 1 - q.x, y: q.y })); // efek cermin
    let key = result.handedness[i][0].categoryName;
    if (next[key]) key += i;
    const old = hands[key];
    const h = old ? { ...old } : { gesture: "none", filter: new OneEuro() };
    const before = h.gesture;
    stabilize(h, classify(lm, aspect, before === "pinch"));
    const [a, b] = h.gesture === "pinch" ? [4, 8] : h.gesture === "point" ? [8, 8] : [0, 9];
    h.p = h.filter.filter([map((lm[a].x + lm[b].x) / 2) * W, map((lm[a].y + lm[b].y) / 2) * H], now);
    const same = old && before === h.gesture;
    h.dx = same ? h.p[0] - old.p[0] : 0;
    h.dy = same ? h.p[1] - old.p[1] : 0;
    h.fresh = !same;
    h.lm = lm.map(q => [map(q.x) * W, map(q.y) * H]);
    next[key] = h;
  });
  hands = next;

  const pinching = Object.keys(hands).filter(k => hands[k].gesture === "pinch").sort();
  if (pinching.join() !== pinchKeys) { grab = sculpt = two = null; pinchKeys = pinching.join(); }
  if (!Object.values(hands).some(h => h.gesture === "point")) dwell = { target: null };

  if (pinching.length === 2 && S.current()) return twoHands(hands[pinching[0]].p, hands[pinching[1]].p);
  for (const [key, h] of Object.entries(hands)) {
    const o = S.current();
    if (h.gesture === "point") point(h.p, now);
    else if (h.gesture === "pinch" && key === pinching[0]) pinch(h.p, h.dx, h.dy);
    else if (h.gesture === "fist" && o) {
      if (h.fresh) S.pushUndo();
      S.current().rotateOnWorldAxis(axis(1), h.dx * 0.012);
      S.current().rotateOnWorldAxis(axis(0), h.dy * 0.012);
    }
    else if (h.gesture === "peace") orbit(-h.dx * 0.008, h.dy * 0.008);
  }
}

function drawHud(now) {
  hud.clearRect(0, 0, W, H);
  hud.lineWidth = 2;
  const circle = (p, r, end = 1) => {
    hud.beginPath();
    hud.arc(p[0], p[1], r, -Math.PI / 2, -Math.PI / 2 + end * 2 * Math.PI);
    hud.stroke();
  };
  for (const h of Object.values(hands)) {
    hud.fillStyle = "#999";
    h.lm.forEach(q => hud.fillRect(q[0] - 2, q[1] - 2, 4, 4));
    hud.strokeStyle = { pinch: "#fd0", point: "#0cf", fist: "#f55", peace: "#f7f" }[h.gesture] || "#ccc";
    circle(h.p, 9);
    if (mode !== "move" && ["pinch", "point"].includes(h.gesture)) circle(h.p, +$("brush").value);
    if (h.gesture === "point" && dwell.target) circle(h.p, 18, dwell.progress);
  }
  for (const b of $("bar").children) {
    b.classList.toggle("on", b.dataset.a === mode || (b.dataset.a === "multi" && multi));
    b.classList.toggle("hot", b === dwell.target);
  }
  $("info").textContent = [`Mode: ${mode}`, `Terpilih: ${S.current()?.name ?? "-"}`,
    ...Object.entries(hands).map(([k, h]) => `Tangan ${k}: ${h.gesture}`), now < toastUntil ? toast : ""].join("\n");
}

function loop() {
  const now = performance.now() / 1000;
  if (detector && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    update(detector.detectForVideo(video, performance.now()), now);
  }
  for (const m of S.items.children) m.material.emissive.setHex(S.selected.includes(m) ? 0x332200 : 0);
  renderer.render(S.world, camera);
  drawHud(now);
  requestAnimationFrame(loop);
}

$("start").onclick = async () => {
  $("start").disabled = true;
  say("Memuat kamera dan model...", 60);
  try {
    video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { width: 960, height: 540 } });
    await video.play();
    detector ??= await createDetector();
    say("Siap. Tunjukkan tanganmu.");
  } catch (e) {
    say("Gagal memulai: " + e.message, 60);
    $("start").disabled = false;
  }
};
$("reset").onclick = resetCamera;
$("color").oninput = e => S.current()?.material.color.set(e.target.value);

resetCamera();
S.add("sphere");
loop();
