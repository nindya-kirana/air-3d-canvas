import * as THREE from "three";
import { mergeVertices, mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { OBJExporter } from "three/addons/exporters/OBJExporter.js";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import { PLYExporter } from "three/addons/exporters/PLYExporter.js";

const PRIMS = {
  cube: () => new THREE.BoxGeometry(1, 1, 1, 8, 8, 8),
  sphere: () => new THREE.IcosahedronGeometry(0.6, 8),
  cylinder: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 32, 8),
  cone: () => new THREE.ConeGeometry(0.55, 1.1, 32, 8),
  torus: () => new THREE.TorusGeometry(0.45, 0.18, 16, 32),
};
const COLORS = [0x44aaff, 0xff8855, 0x66cc77, 0xcc77dd, 0xeecc44];

export const world = new THREE.Scene();
export const items = new THREE.Group();
const grid = new THREE.GridHelper(8, 8, 0x444455, 0x333340);
grid.position.y = -0.9;
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.position.set(-4, 7, 6);
world.add(items, grid, sun, new THREE.AmbientLight(0xffffff, 1));

export let selected = [];
export const current = () => selected[selected.length - 1];
let undoStack = [], redoStack = [];

function makeMesh(geometry, color) {
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color, flatShading: true }));
}
const copy = m => {
  const c = makeMesh(m.geometry.clone(), m.material.color);
  c.position.copy(m.position); c.quaternion.copy(m.quaternion); c.scale.copy(m.scale);
  c.uuid = m.uuid; c.name = m.name;
  return c;
};
const snapshot = () => ({ meshes: items.children.map(copy), ids: selected.map(m => m.uuid) });
function restore(s) {
  items.clear();
  if (s.meshes.length) items.add(...s.meshes);
  selected = s.ids.map(id => s.meshes.find(m => m.uuid === id)).filter(Boolean);
}
export function pushUndo() {
  undoStack.push(snapshot());
  if (undoStack.length > 50) undoStack.shift();
  redoStack = [];
}
const step = (from, to) => {
  if (!from.length) return false;
  to.push(snapshot()); restore(from.pop());
  return true;
};
export const undo = () => step(undoStack, redoStack);
export const redo = () => step(redoStack, undoStack);

export function add(kind) {
  pushUndo();
  let g = PRIMS[kind]();
  g.deleteAttribute("normal"); g.deleteAttribute("uv");
  g = mergeVertices(g); // sambungkan vertex agar mesh tidak robek saat dipahat
  const n = items.children.length;
  const mesh = makeMesh(g, COLORS[n % 5]);
  mesh.position.x = [0, -1, 1, -2, 2][n % 5] * 1.3;
  mesh.name = `${kind}_${mesh.id}`;
  items.add(mesh);
  selected = [mesh];
}

export function select(mesh, multi) {
  if (!multi) selected = [mesh];
  else if (selected.includes(mesh)) selected = selected.filter(m => m !== mesh);
  else selected.push(mesh);
}

export function merge() {
  if (selected.length < 2) return false;
  pushUndo();
  items.updateMatrixWorld();
  const g = mergeGeometries(selected.map(m => m.geometry.clone().applyMatrix4(m.matrixWorld)));
  const color = new THREE.Color(0, 0, 0);
  selected.forEach(m => color.add(m.material.color));
  const mesh = makeMesh(g, color.multiplyScalar(1 / selected.length));
  mesh.name = `merged_${mesh.id}`;
  items.remove(...selected); items.add(mesh);
  selected = [mesh];
  return true;
}

export function remove() {
  if (!selected.length) return;
  pushUndo();
  items.remove(...selected);
  selected = [];
}

export function exportAll() {
  if (!items.children.length) return false;
  items.updateMatrixWorld();
  const save = (data, ext) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([data]));
    a.download = `aircanvas.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  save(new OBJExporter().parse(items), "obj");
  save(new STLExporter().parse(items), "stl");
  new PLYExporter().parse(items, d => save(d, "ply"), { excludeAttributes: ["normal", "uv", "color"] });
  return true;
}
