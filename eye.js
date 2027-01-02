// Takes small pictures from the AR camera and asks the worker where the corners are.
const N = 512;

/** The part of the view to look at: full width, and a 3 by 4 shape around the cross. Returns its height, 0 to 1. */
export const cropHeight = aspect => Math.min(1, aspect * 4 / 3);

export class Eye {
  constructor(onStatus) {
    this.status = 'loading'; this.ms = 0; this.looks = 0; this.flip = false; this.votes = 0; this.id = 0; this.waiting = null;
    const set = (status, progress) => { this.status = status; onStatus(status, progress); };
    try { this.worker = new Worker(new URL('worker.js?v=51', import.meta.url), { type: 'module' }); } catch { set('failed'); return; }
    this.worker.onerror = () => { this.waiting = null; set('failed'); };
    this.worker.onmessage = ({ data }) => {
      if (data.failed) return set('failed');
      if (data.ready) return set('ready');
      if (data.progress) return set('loading', data.progress);
      const w = this.waiting;
      this.waiting = null;
      if (!w || data.id !== w.id) return;
      if (data.error) return set('failed');
      this.ms = data.ms; this.looks++;
      // The camera picture may arrive upside down. Three votes for that, with none against, settle it.
      if (data.upright) this.votes = data.upright < 0 ? this.votes + 1 : 0;
      if (this.votes >= 3) { this.flip = !this.flip; this.votes = 0; }
      const place = c => ({ x: c.x, y: 0.5 + (c.y - 0.5) * w.crop }), many = Array.isArray(w.kind);
      w.done(data.upright < 0 ? many ? w.kind.map(() => []) : [] : many ? data.corners.map(l => l.map(place)) : data.corners.map(place));
    };
    onStatus('loading', 0);
  }

  /** Prepares drawing for a new AR session. */
  attach(session, gl) {
    this.gl = gl; this.waiting = this.sync = null; this.missed = this.looks = 0;
    try { this.binding = new XRWebGLBinding(session, gl); } catch { this.binding = null; return; }
    const p = this.program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, '#version 300 es\nuniform float crop, flip; out vec2 uv; void main(){ vec2 q=vec2(float(gl_VertexID&1),float(gl_VertexID>>1)); gl_Position=vec4(q*2.0-1.0,0.0,1.0); float v=0.5+(0.5-q.y)*crop; uv=vec2(q.x,flip>0.5?1.0-v:v); }'],
      [gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float; uniform sampler2D camera; in vec2 uv; out vec4 c; void main(){ c=vec4(texture(camera,uv).rgb,1.0); }']]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    this.small = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.small);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, N, N);
    this.fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.small, 0);
    this.pack = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pack);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, N * N * 4, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** True when this phone will not share its camera picture with the page. */
  get blind() { return !this.binding || (!this.looks && this.missed > 5); }

  /** Whether pictures can be taken now. */
  get idle() { return this.status === 'ready' && !!this.binding && !this.waiting; }

  /**
   * Copies the whole camera view, width pixels wide, with the top row first. Call inside an AR frame. Returns null
   * when there is no picture. The caller must bind its own framebuffer again afterwards.
   */
  capture(view, aspect, width = 784) {
    let texture;
    try { texture = view.camera && this.binding?.getCameraImage(view.camera); } catch { texture = null; }
    if (!texture) return null;
    // Claude reads pictures in squares of 28 pixels.
    const gl = this.gl, height = Math.min(2548, Math.round(width / aspect / 28) * 28), big = gl.createTexture(), fbo = gl.createFramebuffer(), pixels = new Uint8Array(width * height * 4);
    gl.bindTexture(gl.TEXTURE_2D, big);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, big, 0);
    this.paint(texture, 1, width, height);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.deleteFramebuffer(fbo); gl.deleteTexture(big);
    return { pixels, width, height };
  }

  /** Draws the camera picture into the bound framebuffer. crop is how much of its height to use. */
  paint(texture, crop, width, height) {
    const gl = this.gl;
    gl.viewport(0, 0, width, height);
    gl.disable(gl.BLEND);
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1f(gl.getUniformLocation(this.program, 'crop'), crop);
    gl.uniform1f(gl.getUniformLocation(this.program, 'flip'), this.flip ? 1 : 0);
    gl.disableVertexAttribArray(0); gl.disableVertexAttribArray(1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  /**
   * Starts one look. Call inside an AR frame. kind may be a list, and then done gets one list for each. done gets each corner's place in the view, { x, y } from 0 to 1
   * from the top left. The caller must bind its own framebuffer again afterwards.
   */
  look(view, aspect, kind, up, done) {
    let texture;
    try { texture = view.camera && this.binding.getCameraImage(view.camera); } catch { this.binding = null; }
    if (!texture) { this.missed++; return; }
    const gl = this.gl, crop = cropHeight(aspect);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    this.paint(texture, crop, N, N);
    // Read without waiting for the graphics chip, which would make the camera view stutter.
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pack);
    gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    this.waiting = { id: ++this.id, done, crop, kind, up, aspect: aspect / crop };
  }

  /** Sends the picture on once the graphics chip has finished with it. Call every frame. */
  poll() {
    const gl = this.gl, w = this.waiting;
    if (!this.sync || gl.getSyncParameter(this.sync, gl.SYNC_STATUS) !== gl.SIGNALED) return;
    gl.deleteSync(this.sync);
    this.sync = null;
    if (!w) return; // That look was called off in the meantime.
    const pixels = new Uint8Array(N * N * 4);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pack);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, pixels);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.worker.postMessage({ id: w.id, pixels: pixels.buffer, kind: w.kind, aspect: w.aspect, up: w.up }, [pixels.buffer]);
  }
}
