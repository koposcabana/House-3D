export const v = (x, y, z) => ({ x, y, z });
const norm = a => { const n = Math.hypot(a.x, a.y, a.z); return v(a.x / n, a.y / n, a.z / n); };

/** Camera pose, view and portrait projection matrices for an eye looking at a target. */
export function look(eye, target, crosshair = false) {
  if (crosshair) {
    // Turn the camera until the screen center, not the lens axis, lands on the target.
    let at = target;
    for (let i = 0; i < 6; i++) {
      const { pose: m, projection: q } = look(eye, at), cx = q[8] / q[0], cy = q[9] / q[5];
      const d = norm(v(m[0] * cx + m[4] * cy - m[8], m[1] * cx + m[5] * cy - m[9], m[2] * cx + m[6] * cy - m[10]));
      const w = v(target.x - eye.x, target.y - eye.y, target.z - eye.z), n = Math.hypot(w.x, w.y, w.z);
      at = v(at.x + w.x - d.x * n, at.y + w.y - d.y * n, at.z + w.z - d.z * n);
    }
    return look(eye, at);
  }
  const f = norm(v(target.x - eye.x, target.y - eye.y, target.z - eye.z));
  const s = norm(v(-f.z, 0, f.x)), u = v(s.y * f.z - s.z * f.y, s.z * f.x - s.x * f.z, s.x * f.y - s.y * f.x);
  const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
  const pose = new Float32Array([s.x, s.y, s.z, 0, u.x, u.y, u.z, 0, -f.x, -f.y, -f.z, 0, eye.x, eye.y, eye.z, 1]);
  const view = new Float32Array([s.x, u.x, -f.x, 0, s.y, u.y, -f.y, 0, s.z, u.z, -f.z, 0, -dot(s, eye), -dot(u, eye), dot(f, eye), 1]);
  // Slightly off-center, as real phone cameras are.
  const projection = new Float32Array([3, 0, 0, 0, 0, 1.5, 0, 0, 0.02, -0.03, -1.002, -1, 0, 0, -0.2002, 0]);
  return { pose, view, projection };
}
