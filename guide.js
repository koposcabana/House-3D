import { feet, ceilingProblem } from './core.js?v=6';

const STEPS = ['Find the floor', 'First corner', 'Ceiling height', 'Other corners', 'Check the walls', 'Real size'];
const at = (step, text, main, alts = []) => ({ step, title: `Step ${step} of ${STEPS.length}: ${STEPS[step - 1]}`, text, main, alts });
const button = (action, label, enabled = true) => ({ action, label, enabled });

/** Degrees to turn from facing (dx, dz) toward a point; positive is right. */
export function turnTo(camera, dir, x, z) {
  const tx = x - camera.x, tz = z - camera.z;
  return Math.atan2(-tx * dir.z + tz * dir.x, tx * dir.x + tz * dir.z) * 180 / Math.PI;
}

/** The wall to deal with now, or -1. */
export const currentWall = room => room.closed && room.heightKnown ? room.walls.findIndex(w => !w.confirmed) : -1;

/** Walls to measure: the longest for scale, then the longest one running another way to check it. */
export function wallsToMeasure(room) {
  const order = room.walls.map((_, i) => i).sort((a, b) => room.rawLength(b) - room.rawLength(a));
  const heading = i => { const [a, b] = room.ends(i); return Math.atan2(b[1] - a[1], b[0] - a[0]); };
  const second = order.find(i => Math.abs(Math.sin(heading(i) - heading(order[0]))) > 0.5) ?? order[1];
  return [order[0], second];
}

/**
 * The single thing to do now. s has room, camera, dir (where the phone faces), target, targetCorner,
 * ceiling, ceilingNow, found (when the model sees the corner: 'near', 'tap' once the cross locks on, 'held' while it marks by itself), choices (numbers of the corners to pick from), moving, measuring, from, fixing (corner numbers left to redo), slowFloor, scaleSkipped, checkSkipped.
 */
export function prompt(s) {
  const r = s.room, n = r.corners.length, aimed = !!s.target;
  if (Number.isNaN(r.floorY)) {
    return at(1, 'Point the phone at the floor and move it slowly from side to side.', null, s.slowFloor ? [button('useFloor', 'Use this spot as the floor')] : []);
  }
  const spotted = s.found === 'held' ? 'Corner found. Hold still.' : s.found === 'tap' ? 'Locked onto the corner. Tap to mark it.' : s.found === 'near' ? 'I see a corner. Move the cross onto the green ring.' : null;
  if (s.moving) {
    const p = s.moving.pivot;
    return { title: 'Lining up the outline', text: `Drag to slide it. Twist two fingers to turn it, or pinch to resize it${p === null ? '' : `, around corner ${p + 1}`}.`, main: null, alts: [] };
  }
  const many = s.choices?.length || 0, which = many > 1 ? `I see ${many} corners. Tap the number of the right one.` : 'There is another corner right here. Tap its number to mark it too.';
  const pick = (step, main, alts) => ({ ...at(step, which, main, alts), picks: s.choices });
  if (!n && many) return pick(2, button('addCorner', 'None of these. Use the cross', aimed));
  if (!n) return at(2, spotted || 'Stand in the middle of the room. Put the cross on any corner where two walls meet the floor.', button('addCorner', 'Mark corner 1', aimed));
  if (!r.heightKnown) {
    const problem = ceilingProblem(s.ceilingNow);
    if (many) return pick(3, button('setHeight', 'None of these. Use the cross', !problem));
    return at(3, s.found === 'held' && !problem ? 'Ceiling corner found. Hold still.' : s.found === 'tap' && !problem ? 'Locked onto the ceiling corner. Tap to set it.' : s.found === 'near' ? 'I see the ceiling corner. Move the cross onto the green ring.' : problem || 'Follow the blue line up. Stop where the walls meet the ceiling.', button('setHeight', problem ? 'Set ceiling height' : `Set ceiling at ${feet(s.ceilingNow.height)}`, !problem));
  }
  if (!r.closed) {
    const alts = [button('toggleCeiling', s.ceiling ? 'Aim at the floor instead' : 'Corner hidden? Use the ceiling')], next = n + 1;
    if (n >= 3) alts.unshift(button('close', 'That was the last corner'));
    if (n >= 3 && s.targetCorner === 0) return at(4, 'You are back at corner 1.', button('close', 'Close the room'), alts.slice(1));
    if (many) return pick(4, button('addCorner', 'None of these. Use the cross', aimed && s.targetCorner < 0), alts);
    if (s.targetCorner >= 0) return at(4, `Corner ${s.targetCorner + 1} is marked. Turn right or left along the wall to the next corner.`, button('addCorner', `Mark corner ${next}`, false), alts);
    if (spotted) return at(4, spotted, button('addCorner', `Mark corner ${next}`, aimed), alts);
    const where = s.ceiling ? 'where the walls meet the ceiling' : 'where the walls meet the floor';
    return at(4, n === 1 ? `Follow the wall to the next corner. Put the cross ${where}.`
      : `Keep going the same way around. Put the cross ${where}${n >= 3 ? ', or go back to corner 1' : ''}.`, button('addCorner', `Mark corner ${next}`, aimed), alts);
  }

  const i = currentWall(r);
  if (i >= 0) {
    const w = r.walls[i], name = `Wall ${i + 1} of ${r.walls.length}`;
    if (s.fixing.length && many) return { ...pick(5, button('fixCorner', 'None of these. Use the cross', aimed), [button('keepCorner', 'This corner is fine')]), text: `${name}: tap the number that belongs at corner ${s.fixing[0] + 1}.` };
    if (s.fixing.length) {
      return at(5, `${name}: put the cross on the right spot for corner ${s.fixing[0] + 1}.`, button('fixCorner', `Move corner ${s.fixing[0] + 1} here`, aimed), [button('keepCorner', 'This corner is fine')]);
    }
    const third = w.weakestThird(), looking = !w.ready() && !w.enough, along = looking ? (third + 0.5) / 3 : 0.5, p = r.wallPoint(i, along, 0.5);
    const turn = turnTo(s.camera, s.dir, p.x, p.z);
    if (Math.abs(turn) > 28) {
      return at(5, `${name}: turn ${turn > 0 ? 'right' : 'left'}${Math.abs(turn) > 120 ? ', nearly all the way around' : ''}.`, null, looking ? [button('enough', 'Skip this part')] : []);
    }
    if (looking) {
      return at(5, `${name}: ${w.mostlyUnseen(third) ? 'tilt slowly up and down until the red is gone.' : 'take a big step sideways, still facing this wall, until the amber is gone.'}`,
        null, [button('enough', 'Skip this part')]);
    }
    if (w.looksTooClose()) return at(5, `${name}: I can see past this outline. Is it a wide opening?`, button('confirmWall', 'Yes, it is an opening'), [button('fixWall', 'No, fix the corners')]);
    return at(5, `${name}: do the lines sit on the edges of this wall? If they are off, drag, twist or pinch to line them up.`, button('confirmWall', 'Yes, they match'), [button('fixWall', 'No, fix the corners')]);
  }

  if (s.measuring) {
    return at(6, s.from ? 'Now put the cross on the other end, at floor level.' : 'Put the cross on one end of something you can measure, at floor level. A door opening works well.',
      button('markEnd', s.from ? 'Mark the other end' : 'Mark this end', aimed));
  }
  const [first, second] = wallsToMeasure(r);
  if (!r.scaleSet && !s.scaleSkipped) {
    return at(6, `Measure wall ${first + 1} with a tape, corner to corner. The scan says ${feet(r.length(first))}.`, button('typeWall', 'Type its real length'),
      [button('measureOther', 'Measure something else'), button('skipScale', 'Skip')]);
  }
  if (r.scaleSet && Number.isNaN(r.checkError) && !s.checkSkipped) {
    return at(6, `One more to check the accuracy: measure wall ${second + 1}. The scan says ${feet(r.length(second))}.`, button('typeWall', 'Type its real length'),
      [button('measureOther', 'Measure something else'), button('skipCheck', 'Skip')]);
  }
  return at(6, 'That is everything. Your room is ready.', button('finish', 'See my room'));
}
