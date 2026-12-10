import { FilesetResolver, HandLandmarker } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

export async function createDetector() {
  const files = await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm");
  return HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: "assets/hand_landmarker.task" },
    runningMode: "VIDEO", numHands: 2, minHandDetectionConfidence: 0.6,
  });
}

export function classify(lm, aspect, wasPinching) {
  const d = (a, b) => Math.hypot((lm[a].x - lm[b].x) * aspect, lm[a].y - lm[b].y);
  if (d(4, 8) / Math.max(d(0, 9), 1e-6) < (wasPinching ? 0.5 : 0.3)) return "pinch";
  const [i, m, r, p] = [[8, 6], [12, 10], [16, 14], [20, 18]].map(([t, j]) => d(t, 0) > 1.15 * d(j, 0));
  if (i && m && r && p) return "open";
  if (i && m && !r && !p) return "peace";
  if (i && !m && !r && !p) return "point";
  return !i && !m && !r && !p ? "fist" : "none";
}

// Gestur baru dipakai setelah konsisten 2 frame.
export function stabilize(state, raw) {
  if (raw === state.gesture) { state.cand = raw; state.count = 0; return; }
  state.count = raw === state.cand ? state.count + 1 : 1;
  state.cand = raw;
  if (state.count >= 2) { state.gesture = raw; state.count = 0; }
}

// Filter 1-Euro untuk titik 2D.
export class OneEuro {
  filter(p, t) {
    if (!this.x) { this.x = [...p]; this.dx = [0, 0]; this.t = t; return [...p]; }
    const dt = Math.max(t - this.t, 0.001); this.t = t;
    const alpha = c => 1 / (1 + 1 / (2 * Math.PI * c * dt));
    const ad = alpha(1);
    this.dx = this.dx.map((v, i) => ad * (p[i] - this.x[i]) / dt + (1 - ad) * v);
    const a = alpha(1.5 + 0.04 * Math.hypot(...this.dx));
    this.x = this.x.map((v, i) => a * p[i] + (1 - a) * v);
    return [...this.x];
  }
}
