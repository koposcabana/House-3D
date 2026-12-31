// Puts a LineMesh on screen over the camera view.
import { transform } from './core.js?v=34';

function buildProgram(gl) {
  const p = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, '#version 300 es\nlayout(location=0) in vec4 p; layout(location=1) in vec4 c; out vec4 v; void main(){ v=vec4(c.rgb*c.a,c.a); gl_Position=vec4(p.xy,0.0,p.w); }'],
    [gl.FRAGMENT_SHADER, '#version 300 es\nprecision mediump float; in vec4 v; out vec4 c; void main(){ c=v; }']]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('The overlay could not start on this phone.');
  return p;
}

export class Painter {
  constructor(gl) { this.gl = gl; this.program = buildProgram(gl); this.buffer = gl.createBuffer(); }
  paint(mesh) {
    const gl = this.gl;
    gl.useProgram(this.program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.data.subarray(0, mesh.size), gl.STREAM_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
    gl.drawArrays(gl.TRIANGLES, 0, mesh.vertexCount);
  }
}

/** Writes a wall's name on the part of it nearest the middle of the view. at gives a point on it, from 0 to 1 along. */
export function nameWall(el, m, name, at) {
  const spots = !name ? [] : [0.5, 0.35, 0.65, 0.2, 0.8, 0.08, 0.92].map(a => {
    const p = at(a), q = transform(m, p), w = m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15];
    return { x: (q.x / w + 1) / 2, y: (1 - q.y / w) / 2, w };
  }).filter(p => p.w > 0.05 && p.x > 0.12 && p.x < 0.88).sort((a, b) => Math.abs(a.x - 0.5) - Math.abs(b.x - 0.5));
  el.hidden = !spots.length;
  if (!spots.length) return;
  el.textContent = name;
  el.style.transform = `translate(${spots[0].x * innerWidth}px, ${Math.min(0.5, Math.max(0.27, spots[0].y)) * innerHeight}px) translate(-50%, -50%)`;
}

/** A level circle around a point in the room. */
export function ring(mesh, c, radius, width, color) {
  const at = i => ({ x: c.x + radius * Math.cos(i * Math.PI / 8), y: c.y, z: c.z + radius * Math.sin(i * Math.PI / 8) });
  for (let i = 0; i < 16; i++) mesh.line(at(i), at(i + 1), width, color);
}

/** A filled dot on the floor, about the same size on the screen from near and far. */
export function dot(mesh, at, away, color) {
  const r = Math.min(0.06, Math.max(0.012, away * 0.011)), edge = i => ({ x: at.x + r * Math.cos(i * Math.PI / 6), y: at.y, z: at.z + r * Math.sin(i * Math.PI / 6) });
  for (let i = 0; i < 12; i++) mesh.quad([at, edge(i), edge(i + 1), at], color);
}
