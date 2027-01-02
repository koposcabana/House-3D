import { feet, ceilingProblem } from './core.js?v=47';

const STEPS = ['Find the floor', 'First corner', 'Ceiling height', 'Other corners', 'Check the walls', 'Real size'];
const at = (step, text, main, alts = []) => ({ step, title: `Step ${step} of ${STEPS.length}: ${STEPS[step - 1]}`, text, main, alts });
const button = (action, label, enabled = true) => ({ action, label, enabled });

/** What to do when the phone no longer knows where it is. ms is how long that has lasted. */
export const lostText = ms => ms < 3000 ? 'The phone lost its place. Hold it still for a moment.'
  : 'Still lost. Plain walls and ceilings are hard for it to follow. Step back, point at the floor or furniture until this message goes away, then tilt up slowly.';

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
 * ceiling, ceilingNow, found (when the model sees the corner: 'near', 'tap' once the cross locks on, 'held' while it marks by itself), choices (numbers of the corners to pick from), best (the one Next accepts), chosen (its number when the person picked it), faded (ones set aside), moving, measuring, from, fixing (corner numbers left to redo), slowFloor, scaleSkipped, checkSkipped.
 */
export function prompt(s) { return { ...current(s), wall: activeWall(s), faded: s.moving ? [] : s.faded || [] }; }

/** The wall the current step is about, or -1. */
export function activeWall(s) {
  const r = s.room, i = currentWall(r);
  if (i >= 0 || !r.closed || !r.heightKnown || s.measuring) return i;
  const [first, second] = wallsToMeasure(r);
  return !r.scaleSet && !s.scaleSkipped ? first : r.scaleSet && Number.isNaN(r.checkError) && !s.checkSkipped ? second : -1;
}
/** Which way to turn to face a wall, as a sentence, or nothing when it is already in front. */
function find(s, i, along = 0.5) {
  const p = s.room.wallPoint(i, along, 0.5), turn = turnTo(s.camera, s.dir, p.x, p.z);
  return Math.abs(turn) < 28 ? '' : ` Turn ${turn > 0 ? 'right' : 'left'}${Math.abs(turn) > 120 ? ', nearly all the way around,' : ''} to see it.`;
}

function current(s) {
  const r = s.room, n = r.corners.length, aimed = !!s.target;
  if (Number.isNaN(r.floorY)) {
    return at(1, 'Point the phone at the floor and move it slowly from side to side.', null, s.slowFloor ? [button('useFloor', 'Use this spot as the floor')] : []);
  }
  const spotted = s.found === 'held' ? 'Corner found. Hold still, or tap Next.' : s.found === 'tap' ? 'Locked onto the corner. Tap Next to accept it.' : s.found === 'near' ? 'I see a corner. Move the cross onto the green ring.' : null;
  if (s.moving) {
    const p = s.moving.pivot;
    return { title: 'Lining up the outline', text: s.moving.arc ? `Slide up or down until the lines sit on the real walls.${p === null ? '' : ' It turns around the ringed corner.'}` : `Drag to slide it. Twist two fingers to turn it${p === null ? '' : ', around the ringed corner'}.`, main: null, alts: [] };
  }
  const many = s.chosen ? 1 : s.choices?.length || 0, which = s.chosen ? `Number ${s.chosen} is chosen. Tap Next to accept it, or tap another number.`
    : many > 1 ? `I see ${many} corners. Number ${s.best} looks best. Tap Next to accept it, or tap another number.` : 'There is another corner right here. Tap Next to mark it too.';
  const pick = (step, alts = [], text = which) => ({ ...at(step, text, { ...button('accept', `Next: accept number ${s.best}`), number: s.best }, [button('ignore', 'None of these'), ...alts]), picks: s.choices || [], best: s.best, chosen: s.chosen });
  if (!n && many) return pick(2);
  if (!n) return at(2, spotted || 'Stand well back, facing a corner where two walls meet the floor. Put the cross on it.', button('addCorner', 'Next: accept corner 1', aimed));
  if (!r.heightKnown) {
    const problem = ceilingProblem(s.ceilingNow, s.lowCeiling), type = button('typeHeight', 'Type the ceiling height');
    if (s.blind === 'none') return at(3, 'The phone cannot follow this plain ceiling. Type the height, or point back down at the corner, step back, and try again.', type);
    if (s.blind) return at(3, `The camera lost its place, so I am using the phone’s tilt. Stay on the spot. ${problem || 'Put the cross where the walls meet the ceiling.'}`, button('setHeight', problem ? 'Set ceiling height' : `Set ceiling at ${feet(s.ceilingNow.height)}`, !problem), [type]);
    if (many) return pick(3);
    return at(3, s.found === 'held' && !problem ? 'Ceiling corner found. Hold still.' : s.found === 'tap' && !problem ? 'Locked onto the ceiling corner. Tap to set it.' : s.found === 'near' ? 'I see the ceiling corner. Move the cross onto the green ring.' : problem && s.ceilingNow?.distance < 1.8 ? `${problem} It is easier from farther back, so take a step or two away from the corner.` : problem || 'Follow the blue line up. Stop where the walls meet the ceiling.', button('setHeight', problem ? 'Set ceiling height' : `Set ceiling at ${feet(s.ceilingNow.height)}`, !problem),
      [type, ...(s.lowCeiling ? [] : [button('lowHere', 'The ceiling is low or slanted here')])]);
  }
  if (!r.closed) {
    const alts = [button('toggleCeiling', s.ceiling ? 'Aim at the floor instead' : 'Corner hidden? Use the ceiling')], next = n + 1;
    if (n >= 3) alts.unshift(button('close', 'That was the last corner'));
    if (n >= 3 && s.targetCorner === 0) return at(4, 'You are back at your first corner.', button('close', 'Close the room'), [button('addHere', 'No, this is another corner'), ...alts.slice(1)]);
    if (many) return pick(4, alts);
    if (s.targetCorner >= 0) return at(4, `This corner is already marked. Turn right or left along the wall to the next corner.`, button('addCorner', `Next: accept corner ${next}`, false), alts);
    if (spotted) return at(4, spotted, button('addCorner', `Next: accept corner ${next}`, aimed), alts);
    const where = s.ceiling ? 'where the walls meet the ceiling' : 'where the walls meet the floor';
    return at(4, n === 1 ? `Follow the wall to the next corner. Put the cross ${where}.`
      : `Keep going the same way around. Put the cross ${where}${n >= 3 ? ', or go back to your first corner' : ''}.`, button('addCorner', `Next: accept corner ${next}`, aimed), alts);
  }

  const i = currentWall(r);
  if (i >= 0) {
    const w = r.walls[i], name = `Wall ${i + 1} of ${r.walls.length}`;
    if (s.fixing.length && many) return pick(5, [button('keepCorner', 'This corner is fine')], `${name}: which number belongs at the blue line? Next uses number ${s.best}.${find(s, s.fixing[0], 0)}`);
    if (s.fixing.length) {
      return at(5, `${name}: is the corner at the blue line in the right spot? If not, put the cross where it belongs.${find(s, s.fixing[0], 0)}`, button('fixCorner', 'Move the blue corner here', aimed), [button('keepCorner', 'This corner is fine')]);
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
    return at(5, `${name}, the blue one: do the lines sit on its edges? If they are off, drag to line them up, or hold the round turn button and slide. The 90° button squares it up.`, button('confirmWall', 'Yes, they match'), [button('fixWall', 'No, fix the corners')]);
  }

  if (s.measuring) {
    return at(6, s.from ? 'Now put the cross on the other end, at floor level.' : 'Put the cross on one end of something you can measure, at floor level. A door opening works well.',
      button('markEnd', s.from ? 'Mark the other end' : 'Mark this end', aimed));
  }
  const [first, second] = wallsToMeasure(r);
  if (!r.scaleSet && !s.scaleSkipped) {
    return at(6, `Measure wall ${first + 1}, the blue one, with a tape from corner to corner.${find(s, first)} The scan says ${feet(r.length(first))}.`, button('typeWall', 'Type its real length'),
      [button('measureOther', 'Measure something else'), button('skipScale', 'Skip')]);
  }
  if (r.scaleSet && Number.isNaN(r.checkError) && !s.checkSkipped) {
    return at(6, `One more to check the accuracy: measure wall ${second + 1}, the blue one.${find(s, second)} The scan says ${feet(r.length(second))}.`, button('typeWall', 'Type its real length'),
      [button('measureOther', 'Measure something else'), button('skipCheck', 'Skip')]);
  }
  return at(6, 'Your room is ready. Do you want to add doors, windows, slanted ceilings, half walls or outlets?', button('details', 'Add details'), [button('finish', 'No, see my room')]);
}
