// Runs the wall, floor and ceiling model away from the page, so the camera view stays smooth.
import * as ort from './ai/ort.wasm.min.mjs';
import { findCorners, upright } from './corner.js?v=14';

const N = 512, MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];
const FILES = [['ai/ort-wasm-simd-threaded.wasm', 14848852], ['ai/rooms.onnx', 24140000]];
const CACHE = 'room-scan-ai-1', input = new Float32Array(3 * N * N);
let session;

/** Downloads once, then reads from the phone's own storage. */
async function get(path, onBytes) {
  const url = new URL(path, import.meta.url).href, cache = await caches.open(CACHE).catch(() => null);
  const kept = await cache?.match(url);
  if (kept) return kept.arrayBuffer();
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${path} returned ${res.status}`);
  const parts = [];
  for (const reader = res.body.getReader(); ;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); onBytes(value.length); }
  const blob = new Blob(parts);
  await cache?.put(url, new Response(blob)).catch(() => {});
  return blob.arrayBuffer();
}

async function load() {
  let got = 0;
  const total = FILES.reduce((s, f) => s + f[1], 0), tick = n => { got += n; postMessage({ progress: Math.min(0.99, got / total) }); };
  const [wasm, model] = await Promise.all(FILES.map(([p]) => get(p, tick)));
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = wasm;
  ort.env.wasm.wasmPaths = new URL('ai/', import.meta.url).href;
  session = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'] });
  await run(new Uint8Array(4 * N * N)); // The first run is slower, so it happens before scanning.
  postMessage({ ready: true });
}

async function run(rgba) {
  for (let c = 0; c < 3; c++) {
    const k = 1 / 255 / STD[c], b = MEAN[c] / STD[c], at = c * N * N;
    for (let i = 0; i < N * N; i++) input[at + i] = rgba[i * 4 + c] * k - b;
  }
  const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, N, N]) });
  return out[session.outputNames[0]].data;
}

onmessage = async ({ data: { id, pixels, kind, aspect, up } }) => {
  try {
    const t = performance.now(), map = await run(new Uint8Array(pixels)), find = k => findCorners(map, N, k, aspect);
    postMessage({ id, corners: Array.isArray(kind) ? kind.map(find) : find(kind), upright: upright(map, up), ms: performance.now() - t });
  } catch (e) { postMessage({ id, error: e.message }); }
};
load().catch(e => postMessage({ failed: e.message }));
