/** Draws the room as a small 3D outline. heading turns it so that up is the way the user faces, and you marks where they stand. */
export function drawModel(canvas, { corners, walls, height, heading = 0, you = null }) {
  const ratio = devicePixelRatio || 1, W = canvas.clientWidth, H = canvas.clientHeight, g = canvas.getContext('2d');
  if (canvas.width !== Math.round(W * ratio)) { canvas.width = Math.round(W * ratio); canvas.height = Math.round(H * ratio); }
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, W, H);
  if (!corners.length) return;
  const cos = Math.cos(-heading), sin = Math.sin(-heading);
  const flat = ([x, z]) => [x * cos - z * sin, (x * sin + z * cos) * 0.6], low = corners.map(flat), me = you && flat(you), high = low.map(([x, y]) => [x, y - height * 0.5]);
  const shown = me ? [...low, me] : low, xs = shown.map(p => p[0]), ys = [...shown, ...high].map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const k = Math.min((W - 60) / Math.max(0.5, x1 - x0), (H - 40) / Math.max(0.5, y1 - y0));
  const at = ([x, y]) => [W / 2 + k * (x - (x0 + x1) / 2), H / 2 + k * (y - (y0 + y1) / 2)];
  const line = (a, b, w) => { g.lineWidth = w; g.beginPath(); g.moveTo(...at(a)); g.lineTo(...at(b)); g.stroke(); };
  g.lineCap = 'round'; g.textAlign = 'center'; g.font = '12px system-ui, sans-serif';
  walls.forEach((w, i) => {
    const j = (i + 1) % low.length;
    g.strokeStyle = w.state === 2 ? '#40e673' : w.state === 1 ? '#fff' : '#ffbf33';
    line(low[i], low[j], 2.5); line(high[i], high[j], 1); line(low[i], high[i], 1); line(low[j], high[j], 1);
  });
  g.fillStyle = '#fff';
  low.forEach(p => { g.beginPath(); g.arc(...at(p), 3, 0, 7); g.fill(); });
  if (me) {
    const [x, y] = at(me);
    g.fillStyle = g.strokeStyle = '#59b3ff'; g.lineWidth = 3;
    g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill();
    g.beginPath(); g.moveTo(x - 6, y - 9); g.lineTo(x, y - 15); g.lineTo(x + 6, y - 9); g.stroke();
    g.fillStyle = '#fff';
  }
  g.lineWidth = 5; g.strokeStyle = '#11161c';
  walls.forEach((w, i) => {
    const a = at(low[i]), b = at(low[(i + 1) % low.length]), x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2 - 4;
    g.strokeText(w.label, x, y); g.fillText(w.label, x, y);
  });
}
