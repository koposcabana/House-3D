// Puts a LineMesh on screen over the camera view.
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

/** A level circle around a point in the room. */
export function ring(mesh, c, radius, width, color) {
  const at = i => ({ x: c.x + radius * Math.cos(i * Math.PI / 8), y: c.y, z: c.z + radius * Math.sin(i * Math.PI / 8) });
  for (let i = 0; i < 16; i++) mesh.line(at(i), at(i + 1), width, color);
}
