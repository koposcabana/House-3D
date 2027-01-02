// A stand-in for Chrome's AR: a 4 x 3 x 2.5 m room, seen through a camera the test aims.
// The tracked world is 4% smaller than the real one, so the scale step has something to fix.
import { look } from './math.js';
export function install(options = {}) {
  const S = 0.96, W = 4 * S, D = 3 * S, FLOOR = -1.4 * S, CEIL = 1.1 * S;
  const state = window.fake = { eye: { x: W / 2, y: 0, z: D / 2 }, at: { x: W / 2, y: FLOOR, z: D - 0.5 }, lost: false, S, W, D, FLOOR, CEIL, sofa: true, frames: 0, took: [], drift: new DOMMatrix() };
  /** Makes the phone wrong about where it is: from now on it reports places turned around the middle of the room and shifted. With known set, it notices and its anchors move along. */
  state.slip = (turn, x, z, known = false) => { const more = new DOMMatrix().translate(W / 2 + x, 0, D / 2 + z).rotateAxisAngle(0, 1, 0, -turn).translate(-W / 2, 0, -D / 2); state.drift = more.multiply(state.drift); if (known) for (const a of anchors) a.anchorSpace.at = more.multiply(a.anchorSpace.at); };
  const inv = m => new Float32Array(new DOMMatrix([...m]).inverse().toFloat32Array());
  window.XRRigidTransform = class { constructor(p, q) { const matrix = !q ? new DOMMatrix().translate(p.x, p.y, p.z).toFloat32Array() : q.w === undefined ? q : new DOMMatrix().translate(p.x, p.y, p.z).rotateAxisAngle(0, 1, 0, 2 * Math.atan2(q.y, q.w) * 180 / Math.PI).toFloat32Array(); this.position = p; this.matrix = matrix; if (matrix) this.inverse = { matrix: inv(matrix) }; } };
  window.XRWebGLLayer = class {
    constructor(s, gl) { this.framebuffer = null; this.gl = gl; const c = gl.canvas; c.style.display = 'block'; c.width = innerWidth; c.height = innerHeight; }
    getViewport() { return { x: 0, y: 0, width: this.gl.canvas.width, height: this.gl.canvas.height }; }
  };
  WebGL2RenderingContext.prototype.makeXRCompatible = async () => {};
  const cast = (o, d) => {
    let best = null;
    const wall = (t, normal, ok) => { if (t > 0.01 && ok({ x: o.x + t * d.x, y: o.y + t * d.y, z: o.z + t * d.z }) && (!best || t < best.t)) best = { t, normal }; };
    const e = 1e-3, inside = p => p.x > -e && p.x < W + e && p.z > -e && p.z < D + e && p.y > FLOOR - e && p.y < CEIL + e;
    wall((FLOOR - o.y) / d.y, 'up', inside); wall((CEIL - o.y) / d.y, 'down', inside);
    wall(-o.x / d.x, 'side', inside); wall((W - o.x) / d.x, 'side', inside); wall(-o.z / d.z, 'side', inside); wall((D - o.z) / d.z, 'side', inside);
    if (state.sofa) wall((0.8 - o.z) / d.z, 'side', p => p.x > 1 && p.x < 2.5 && p.y < FLOOR + 0.8 && p.y > FLOOR); // sofa in front of wall z = 0
    if (state.jog) { // a boxed-in pipe in the corner by the origin
      const j = state.jog, box = p => p.x < j + e && p.z < j + e && p.y > FLOOR - e && p.y < CEIL + e && p.x > -e && p.z > -e;
      wall((j - o.x) / d.x, 'side', box); wall((j - o.z) / d.z, 'side', box);
    }
    return best;
  };
  // A space that can be turned: at is where its origin sits in the real room.
  const space = at => ({ at, getOffsetReferenceSpace: t => space(at.multiply(new DOMMatrix([...t.matrix]))) });
  const within = (s, m) => { const k = s.at.inverse().multiply(m instanceof DOMMatrix ? m : state.drift.multiply(new DOMMatrix([...m]))).toFloat32Array(); return new XRRigidTransform({ x: k[12], y: k[13], z: k[14] }, k); };
  const Session = class extends EventTarget {
    enabledFeatures = ['hit-test', 'dom-overlay', 'local', ...(options.bare ? [] : ['anchors', 'depth-sensing'])];
    depthType = 'raw';
    updateRenderState() {}
    async requestReferenceSpace(t) { return space(new DOMMatrix()); }
    async requestHitTestSource() { return {}; }
    requestAnimationFrame(cb) { if (!this.over) requestAnimationFrame(t => { if (this.over) return; cb(t, frame(t)); const n = window.scanNow?.sent; if (n > 0 && !state.took[n]) state.took[n] = { eye: state.eye, at: state.at }; }); }
    async end() { this.over = true; this.dispatchEvent(new Event('end')); }
  };
  let session = new Session();
  if (options.camera) {
    // The camera picture: each surface in its own shade of red, which test/fake-ort.js reads back.
    session.enabledFeatures.push('camera-access');
    const w = 206, h = 456, pixels = new Uint8Array(w * h * 4);
    let texture;
    window.XRWebGLBinding = class {
      constructor(s, gl) { this.gl = gl; texture = gl.createTexture(); }
      getCameraImage(camera) {
        const gl = this.gl;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const hit = cast(camera.eye, camera.dir((x + 0.5) / w, (y + 0.5) / h)), row = options.camera === 'upside down' ? y : h - 1 - y;
          pixels[(row * w + x) * 4] = hit?.normal === 'up' ? 160 : hit?.normal === 'down' ? 240 : 80;
        }
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
        return texture;
      }
    };
  }
  const anchors = new Set();
  function frame() {
    state.frames++;
    const { pose, projection } = look(state.eye, state.at, true), o = state.eye;
    if (options.tilt) dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, gamma: 0, beta: Math.acos(pose[9]) * 180 / Math.PI + 2 })); // The sensor is 2 degrees off.
    const dir = (x, y) => { const c = { x: (2 * x - 1 + projection[8]) / projection[0], y: (1 - 2 * y + projection[9]) / projection[5] };
      return { x: pose[0] * c.x + pose[4] * c.y - pose[8], y: pose[1] * c.x + pose[5] * c.y - pose[9], z: pose[2] * c.x + pose[6] * c.y - pose[10] }; };
    const f = {
      getViewerPose: s => state.lost ? null : { views: [{ camera: options.camera && { eye: { ...o }, dir }, projectionMatrix: projection, transform: within(s, pose) }] },
      getHitTestResults: () => { const d = dir(0.5, 0.5), h = cast(o, d); if (!h || h.normal !== 'up') return [];
        return [{ getPose: s => ({ transform: within(s, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, o.x + h.t * d.x, o.y + h.t * d.y, o.z + h.t * d.z, 1]) }) }]; },
      getPose: (space, to) => space.at ? { transform: within(to, space.at) } : { transform: { position: space.p } },
    };
    if (!options.bare) {
      f.trackedAnchors = anchors;
      f.createAnchor = async (t, at) => { const a = { anchorSpace: at ? { p: t.position, at: at.at.multiply(new DOMMatrix([...t.matrix])) } : { p: t.position }, delete() { anchors.delete(a); } }; anchors.add(a); return a; };
      // Two of the four walls are blank: no depth at all from them.
      f.getDepthInformation = () => ({ getDepthInMeters: (x, y) => { const d = dir(x, y), h = cast(o, d); if (!h) return 0;
        const px = o.x + h.t * d.x, blank = h.normal === 'side' && (px < 0.01 || px > W - 0.01); return blank && !state.textured ? 0 : h.t; } });
    }
    return f;
  }
  Object.defineProperty(navigator, 'xr', { configurable: true, value: { isSessionSupported: async () => true, requestSession: async (mode, init) => { state.init = init; if (session.over) { const { enabledFeatures } = session; session = Object.assign(new Session(), { enabledFeatures }); } return session; } } });
}
