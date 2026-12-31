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
    if (!sees(...c)) return [];
    const floor = at(c[0], floorY, c[1]), ceiling = at(c[0], floorY + house.height, c[1]);
    if (!floor && !ceiling) return [];
    const y = floor ? floorY : floorY + house.height;
    const along = to => { for (let t = 1; t > 0.04; t -= 0.05) { const q = mix(c, to, t), p = sees(...q) && at(q[0], y, q[1]); if (p) return p; } return null; };
    return [{ id: null, floor, ceiling, edge: floor ? 'floor' : 'ceiling', wall_right: along(poly[(i + 1) % poly.length]), wall_left: along(poly[(i + poly.length - 1) % poly.length]) }];
  });
  const openings = house.openings.filter(d => d.rooms.includes(n)).flatMap(d => {
    const [a, b] = d.at[d.rooms.indexOf(n)], y = d.type === 'window' ? floorY + 1 : floorY, left = at(a[0], y, a[1]), right = at(b[0], y, b[1]);
    return (left || right) && sees(...mix(a, b, 0.5)) ? [{ type: d.type, left, right, leads_to_room: d.type !== 'window' }] : [];
  });
  return { room_name: room.name, corners, openings, wall_color: '#e8e0d0', floor_color: '#8a6040' };
}
