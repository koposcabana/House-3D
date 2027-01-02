// A simulated house and a stand-in for Claude that reports what a picture would show.
import { transform } from '../core.js';
import { inPicture } from '../survey.js';

/** Corners clockwise from above, so each wall runs to the right seen from inside. Doors are on a shared wall line. */
export const HOUSE = { height: 2.5, rooms: [
  { name: 'living room', poly: [[0, 0], [5, 0], [5, 4], [0, 4]] },
  { name: 'kitchen', poly: [[5.1, 0], [8.5, 0], [8.5, 2], [7, 2], [7, 4], [5.1, 4]] },
], openings: [
  { type: 'door', rooms: [0, 1], at: [[[5, 2.4], [5, 3.3]], [[5.1, 3.3], [5.1, 2.4]]] },
  { type: 'window', rooms: [0], at: [[[1.5, 0], [3, 0]]] },
] };
export const inRoom = (p, poly) => { let odd = false; poly.forEach((a, i) => { const b = poly[(i + 1) % poly.length]; if (a[1] > p.z !== b[1] > p.z && p.x < (b[0] - a[0]) * (p.z - a[1]) / (b[1] - a[1]) + a[0]) odd = !odd; }); return odd; };

/** Does what the survey asks a person to point out, 1 cm off. Returns the next plan. */
export function pointOut(s, plan, camera, house) {
  for (let i = 0; plan.mark && i < 9; i++) {
    if (plan.mark === 'height') s.decide({ markHeight: house.height });
    else {
      const from = plan.mark === 'next' ? s.active.corner(plan.corner) : null, near = (r, p) => Math.min(...r.poly.map(c => Math.hypot(c[0] - p.x, c[1] - p.z)));
      const { poly } = [...house.rooms].sort((a, b) => near(a, from || camera) - near(b, from || camera))[0], n = from ? poly.map((c, k) => [Math.hypot(c[0] - from.x, c[1] - from.z), k]).sort((a, b) => a[0] - b[0])[0][1] + 1 : 0, [x, z] = poly[n % poly.length];
      s.decide({ mark: { x: x + 0.01, z, eye: camera }, from: from?.id ?? null });
    }
    plan = s.plan(camera);
  }
  return plan;
}

export function describe(photo, house, floorY, noise = () => 0) {
  const n = house.rooms.findIndex(r => inRoom(photo.camera, r.poly)), room = house.rooms[n];
  if (!room) return { room_name: '', corners: [], openings: [], wall_color: null, floor_color: null };
  const { poly } = room, o = photo.camera;
  const sees = (x, z) => poly.every((a, i) => {
    const b = poly[(i + 1) % poly.length], rx = x - o.x, rz = z - o.z, sx = b[0] - a[0], sz = b[1] - a[1], det = rx * sz - rz * sx;
    if (Math.abs(det) < 1e-9) return true;
    const t = ((a[0] - o.x) * sz - (a[1] - o.z) * sx) / det, u = ((a[0] - o.x) * rz - (a[1] - o.z) * rx) / det;
    return !(t > 0.001 && t < 0.995 && u >= 0 && u <= 1);
  });
  const at = (x, y, z) => { const q = inPicture(photo, { x, y, z }); return q && q.x > 0.01 && q.x < 0.99 && q.y > 0.01 && q.y < 0.99 ? { x: q.x + noise(), y: q.y + noise() } : null; };
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const corners = poly.flatMap((c, i) => {
    if (!sees(...c) || house.blind && c[0] === house.blind[0] && c[1] === house.blind[1]) return [];
    const floor = house.couches || house.low?.some(k => k[0] === c[0] && k[1] === c[1]) ? null : at(c[0], floorY, c[1]), ceiling = at(c[0], floorY + (house.tops?.[i] ?? house.height), c[1]);
    if (!floor && !ceiling) return [];
    const y = floor ? floorY : floorY + house.height;
    const along = to => { for (let t = 1; t > 0.04; t -= 0.05) { const q = mix(c, to, t), p = sees(...q) && at(q[0], y, q[1]); if (p) return p; } return null; };
    return [{ id: null, right_side: room.sides?.[i] || 'wall', floor, ceiling, edge: floor ? 'floor' : 'ceiling', wall_right: along(poly[(i + 1) % poly.length]), wall_left: along(poly[(i + poly.length - 1) % poly.length]) }];
  });
  // Only when asked for: a piece of the upright line of a corner with its floor and ceiling out of view, and where walls meet the floor and the ceiling.
  const lines = !house.more ? [] : poly.flatMap((c, i) => { if (!sees(...c) || at(c[0], floorY + house.height, c[1]) || at(c[0], floorY, c[1]) && !house.couches && !house.low?.some(k => k[0] === c[0] && k[1] === c[1])) return []; for (let y = 0.5; y < 2.2; y += 0.1) { const line = at(c[0], floorY + y, c[1]); if (line) return [{ line, right_side: room.sides?.[i] || 'wall' }]; } return []; });
  const edges = !house.more ? [] : poly.flatMap((c, i) => ['floor', 'ceiling'].flatMap(on => { if (on === 'floor' && (house.couches || house.rugs)) return []; const list = []; for (let t = 0.05; t < 0.96; t += 0.05) { const q = mix(c, poly[(i + 1) % poly.length], t); if (on === 'floor' && house.low?.some(k => Math.hypot(k[0] - q[0], k[1] - q[1]) < (house.wide ?? 0.9))) continue; const p = sees(...q) && at(q[0], floorY + (on === 'floor' ? 0 : house.height), q[1]); if (p) list.push(p); } return list.length > 3 ? [{ on, start: list[0], end: list.at(-1) }] : []; }));
  const openings = house.openings.filter(d => d.rooms.includes(n)).flatMap(d => {
    const [a, b] = d.at[d.rooms.indexOf(n)], y = d.type === 'window' ? floorY + 1 : floorY, left = at(a[0], y, a[1]), right = at(b[0], y, b[1]);
    return (left || right) && sees(...mix(a, b, 0.5)) ? [{ type: d.type, left, right, top: at(...(m => [m[0], floorY + (d.type === 'window' ? 2.1 : 2), m[1]])(mix(a, b, 0.5))), leads_to_room: d.type !== 'window' }] : [];
  });
  (room.sides || []).forEach((type, i) => { if (type !== 'stairs') return; const a = poly[i], b = poly[(i + 1) % poly.length], left = at(a[0], floorY, a[1]), right = at(b[0], floorY, b[1]); const top = house.header ? at((a[0] + b[0]) / 2, floorY + house.header, (a[1] + b[1]) / 2) : null; if (left || right || top) openings.push({ type, left, right, top, leads_to_room: false }); });
  // Things for a traced room, each as places [x, height, z].
  const place = p => sees(p[0], p[2]) ? at(p[0], floorY + p[1], p[2]) : null;
  const fixtures = (house.fixtures || []).map(f => ({ type: f.type, at: place(f.at) })).filter(f => f.at), ceiling_lines = (house.folds || []).map(f => ({ start: place(f[0]), end: place(f[1]) }));
  const half_walls = (house.halfWalls || []).map(w => ({ left: place([w[0][0], 0, w[0][1]]), right: place([w[1][0], 0, w[1][1]]), top: place([w[0][0], w[2], w[0][1]]) }));
  return { ...(house.more ? { lines, edges } : {}), fixtures, ceiling_lines, half_walls, room_name: room.name, corners, openings, wall_color: '#e8e0d0', floor_color: '#8a6040' };
}
