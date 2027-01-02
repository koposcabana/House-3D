// Draws a model as solid parts in 3D. The walls between the viewer and the room turn to glass, so the inside stays in view.
import { asBuilt, parts, pieces, triangles, THICK } from './parts.js?v=46';
import { FIXTURES, isStairs } from './extras.js?v=46';
import { feet } from './core.js?v=46';

const TREAD = 0.26, RISE = 0.18, STEPS = 6, rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
const WALL = '#e9e6df', FLOOR = '#8d8a83', DOOR = '#b07a45', GLASS = '#8fc7ee', STAIR = '#d9b48c', RAIL = '#7f8b98', EDGE = '#1b2430';

/** Collects flat faces and their edges. Faces are { points, color, ghost }, with points as [x, height, z]. */
class Shape {
  constructor() { this.faces = []; this.edges = []; }
  /** A block over four places on the floor, in order around it. low and high are one height, or one for each place. */
  block(base, low, high, color, ghost = false, alpha = 1) {
    const h = (v, i) => Array.isArray(v) ? v[i] : v, bottom = base.map((p, i) => [p[0], h(low, i), p[1]]), top = base.map((p, i) => [p[0], h(high, i), p[1]]), n = base.length;
    const add = points => this.faces.push({ points, color, ghost, alpha });
    add(top); add(bottom);
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; add([bottom[i], bottom[j], top[j], top[i]]); }
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; this.edges.push([top[i], top[j]], [bottom[i], bottom[j]], [bottom[i], top[i]]); }
  }
}

/** All the blocks of a model. near says for a way out from the room whether that side is toward the viewer. */
export function shape(model, near = () => false) {
  const s = new Shape(), { walls, floors, open } = parts(model), on = (o, t, out = 0) => [o.a[0] + o.ux * t + o.nx * out, o.a[1] + o.uz * t + o.nz * out];
  floors.forEach((f, i) => { const color = rgb(model.fills?.find(k => k.corners.includes(f[0]))?.color || model.fills?.[i]?.color || FLOOR); for (const t of triangles(f)) s.faces.push({ points: t.map(p => [p[0], 0, p[1]]), color, alpha: 1, up: true }); });
  for (const w of walls) {
    const ghost = near(w.nx, w.nz), color = rgb(w.color || WALL), all = pieces(w);
    all.forEach(p => {
      const c = p.to > w.length - 1e-6 ? w.c : on(w, p.to, THICK), d = p.from < 1e-6 ? w.d : on(w, p.from, THICK), before = s.edges.length;
      s.block([on(w, p.from), on(w, p.to), c, d], p.low, [p.high[0], p.high[1], p.high[1], p.high[0]], color, ghost);
      // No line where two pieces of one wall meet.
      const made = s.edges.splice(before), joint = t => t > 1e-6 && t < w.length - 1e-6 && !(p.low === 0 && w.holes.some(h => (Math.abs(h.from - t) < 1e-6 || Math.abs(h.to - t) < 1e-6))), at = (e, t) => e.every(q => Math.abs((q[0] - w.a[0]) * w.ux + (q[2] - w.a[1]) * w.uz - t) < 1e-6);
      s.edges.push(...made.filter(e => ![p.from, p.to].some(t => joint(t) && at(e, t))));
    });
    for (const h of w.holes) {
      if (h.type !== 'door' && h.type !== 'window') continue;
      const mid = THICK / 2, half = h.type === 'door' ? 0.022 : 0.008;
      s.block([on(w, h.from, mid - half), on(w, h.to, mid - half), on(w, h.to, mid + half), on(w, h.from, mid + half)], h.low, h.high, rgb(h.type === 'door' ? DOOR : GLASS), ghost || h.type === 'window', h.type === 'window' ? 3 : 2.5);
    }
  }
  for (const o of open) {
    // The wall above the way through.
    if (o.header) o.top.slice(1).forEach((q, i) => { const p = o.top[i]; if (Math.min(p.h, q.h) > o.header + 0.01) s.block([on(o, p.t), on(o, q.t), on(o, q.t, THICK), on(o, p.t, THICK)], o.header, [p.h, q.h, q.h, p.h], rgb(o.color || WALL), near(o.nx, o.nz)); });
    if (isStairs(o.type)) for (let i = 0; i < STEPS; i++) {
      const base = [on(o, 0, i * TREAD), on(o, o.length, i * TREAD), on(o, o.length, (i + 1) * TREAD), on(o, 0, (i + 1) * TREAD)];
      if (o.type === 'stairs') s.block(base, 0, (i + 1) * RISE, rgb(STAIR)); else s.block(base, -(STEPS + 1) * RISE, -(i + 1) * RISE, rgb(STAIR));
    } else if (o.type === 'railing') {
      const n = Math.max(1, Math.round(o.length / 0.15)), bar = (f, t, r, low, high) => s.block([on(o, f, -r), on(o, t, -r), on(o, t, r), on(o, f, r)], low, high, rgb(RAIL));
      bar(0, o.length, 0.03, 0.9, 0.95); for (let i = 0; i <= n; i++) { const t = Math.min(o.length - 0.01, Math.max(0.01, o.length * i / n)); bar(t - 0.01, t + 0.01, 0.01, 0, 0.9); }
    }
  }
  for (const h of model.halfWalls || []) s.block(h.corners, 0, h.height, rgb(WALL));
  for (const m of model.marks || []) { const r = 0.045; s.block([[-r, -r], [r, -r], [r, r], [-r, r]].map(([x, z]) => [m.at[0] + x, m.at[1] + z]), m.height - 0.06, m.height + 0.06, rgb(FIXTURES[m.type])); }
  return s;
}

const FACE = `#version 300 es
in vec3 p; in vec4 c; uniform vec4 a; uniform vec4 b; uniform vec4 m; out vec4 v;
void main() { vec3 q = p - m.xyz; float x = q.x * a.x - q.z * a.y, d = q.x * a.y + q.z * a.x;
  gl_Position = vec4(x * b.x + b.z, -(d * a.z - q.y * a.w) * b.y + b.w, -(d * a.w + q.y * a.z) / m.w, 1.0); v = c; }`;
const EDGES = `#version 300 es
in vec3 p; in vec3 o; in vec2 s; uniform vec4 a; uniform vec4 b; uniform vec4 m; uniform vec2 w;
vec3 at(vec3 k) { vec3 q = k - m.xyz; float x = q.x * a.x - q.z * a.y, d = q.x * a.y + q.z * a.x; return vec3(x * b.x + b.z, -(d * a.z - q.y * a.w) * b.y + b.w, -(d * a.w + q.y * a.z) / m.w); }
void main() { vec3 P = at(p), Q = at(o); vec2 e = (Q.xy - P.xy) / w; float l = length(e); vec2 n = l > 0.0 ? vec2(-e.y, e.x) / l : vec2(0.0); gl_Position = vec4(P.xy + n * s.x * w, P.z - 0.0015, 1.0); }`;
const PAINT = `#version 300 es
precision mediump float; in vec4 v; out vec4 o; void main() { o = vec4(v.rgb * v.a, v.a); }`;
const INKED = `#version 300 es
precision mediump float; uniform vec4 ink; out vec4 o; void main() { o = vec4(ink.rgb * ink.a, ink.a); }`;

let tool = null;
function start() {
  const canvas = document.createElement('canvas'), gl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true });
  if (!gl) return null;
  const program = (...src) => { const p = gl.createProgram(); src.forEach((t, i) => { const s = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER); gl.shaderSource(s, t); gl.compileShader(s); gl.attachShader(p, s); }); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'The 3D view could not start.'); return p; };
  canvas.addEventListener('webglcontextlost', () => { tool = null; });
  return { canvas, gl, faces: program(FACE, PAINT), edges: program(EDGES, INKED), buffer: gl.createBuffer() };
}

/** Draws the model. Returns false when this browser cannot. */
export function drawSolid(canvas, model, { heading = 0, tilt = 0.6, zoom = 1, panX = 0, panY = 0 } = {}) {
  tool ||= start();
  if (!tool) return false;
  const ratio = devicePixelRatio || 1, W = canvas.clientWidth, H = canvas.clientHeight, g = canvas.getContext('2d'), { gl } = tool, w = Math.round(W * ratio), h = Math.round(H * ratio);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  if (tool.canvas.width !== w || tool.canvas.height !== h) { tool.canvas.width = w; tool.canvas.height = h; }
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h);
  if (!model.corners.length) return true;
  const built = asBuilt(model), cos = Math.cos(-heading), sin = Math.sin(-heading), up = Math.sqrt(1 - tilt * tilt), s = shape(built, (nx, nz) => tilt < 0.97 && nx * sin + nz * cos > 0.05);
  const [ex, ez] = [0, 1].map(i => built.corners.map(c => c[i])), cx = (Math.min(...ex) + Math.max(...ex)) / 2, cz = (Math.min(...ez) + Math.max(...ez)) / 2, wide = Math.max(1, ...built.corners.map(c => Math.hypot(c[0] - cx, c[1] - cz))) + 0.3, mid = model.height / 2;
  const k = zoom * Math.min((W - 30) / (2 * wide), (H - 30) / (2 * Math.hypot(wide, mid))), set = p => { gl.useProgram(p); const u = n => gl.getUniformLocation(p, n); gl.uniform4f(u('a'), cos, sin, tilt, up); gl.uniform4f(u('b'), 2 * k / W, 2 * k / H, 2 * panX / W, -2 * panY / H); gl.uniform4f(u('m'), cx, mid, cz, 4 * (wide + model.height + 3)); return u; };
  const fill = (p, data, sizes) => { gl.bindBuffer(gl.ARRAY_BUFFER, tool.buffer); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STREAM_DRAW); const all = sizes.reduce((s, [, n]) => s + n, 0); let off = 0; for (const [name, n] of sizes) { const i = gl.getAttribLocation(p, name); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, all * 4, off * 4); off += n; } return data.length / all; };
  gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.CULL_FACE);
  // Each face is a bit darker the more it turns away from a light over the viewer's left shoulder.
  const light = f => { const [a, b, c] = f.points, u = b.map((v, i) => v - a[i]), v = c.map((q, i) => q - a[i]), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1; return 0.66 + 0.3 * Math.abs(n[1] / l) + 0.2 * Math.abs((n[0] * 0.8 + n[2] * 0.35) / l); };
  const faces = ghost => s.faces.filter(f => !!f.ghost === ghost).flatMap(f => { const q = light(f), c = [...f.color.map(v => Math.min(1, v * q)), ghost ? 0.13 * f.alpha : 1]; return f.points.slice(2).flatMap((p, i) => [f.points[0], f.points[i + 1], p].flatMap(v => [...v, ...c])); });
  set(tool.faces); gl.drawArrays(gl.TRIANGLES, 0, fill(tool.faces, faces(false), [['p', 3], ['c', 4]]));
  gl.depthMask(false);
  const u = set(tool.edges); gl.uniform2f(u('w'), 1.1 * ratio / w * 1, 1.1 * ratio / h * 1); gl.uniform4f(u('ink'), ...rgb(EDGE), 0.8);
  gl.drawArrays(gl.TRIANGLES, 0, fill(tool.edges, s.edges.flatMap(([p, q]) => [[p, q, 1], [p, q, -1], [q, p, 1], [q, p, 1], [q, p, -1], [p, q, 1]].flatMap(([a, b, v]) => [...a, ...b, v, 0])), [['p', 3], ['o', 3], ['s', 2]]));
  set(tool.faces); gl.drawArrays(gl.TRIANGLES, 0, fill(tool.faces, faces(true), [['p', 3], ['c', 4]]));
  g.drawImage(tool.canvas, 0, 0);
  // Sizes along the floor, where they fit, and the direction of stairs.
  g.setTransform(ratio, 0, 0, ratio, 0, 0); g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.font = '600 13px system-ui, sans-serif'; g.lineWidth = 4; g.strokeStyle = '#11161c'; g.fillStyle = '#fff';
  const at = ([x, z], y = 0) => { const X = x - cx, Z = z - cz; return [W / 2 + panX + k * (X * cos - Z * sin), H / 2 + panY + k * ((X * sin + Z * cos) * tilt - (y - mid) * up)]; }, say = (t, [x, y]) => { g.strokeText(t, x, y); g.fillText(t, x, y); };
  const { walls, open } = parts(built);
  for (const o of [...walls, ...open]) {
    if (!o.label) continue;
    const text = feet(o.length), p = at(o.a), q = at(o.b);
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) > g.measureText(text).width + 6) say(text, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
  }
  for (const o of open) if (isStairs(o.type)) say(o.type === 'stairs' ? 'Up' : 'Down', at([(o.a[0] + o.b[0]) / 2 + o.nx * 0.65, (o.a[1] + o.b[1]) / 2 + o.nz * 0.65], o.type === 'stairs' ? 0.5 : -0.45));
  return true;
}
