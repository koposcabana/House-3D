// Photo mode: one picture at a time. Claude finds the corners, and a light shows where to take the next picture.
import * as C from './core.js?v=53';
import { Survey, markNext } from './survey.js?v=53';
import { triangles } from './parts.js?v=53';
import { crossing, cornerAhead } from './seam.js?v=53';
import { FIXTURES, SIDES, isStairs, isOpen, typeName, steps, topEdge, topAt, say, lookAt, halfWallEnd, counts, footprint, thickness, usualThickness } from './extras.js?v=53';
import { Painter, ring, dot, nameWall } from './draw.js?v=53';
import { turnTo, lostText } from './guide.js?v=53';
import { FLOOR, CEILING } from './corner.js?v=53';

/** For how long the drawing shows over the camera view, in milliseconds. */
const FADE = 500;
/** How far the floor can be moved at once, in meters. */
const DEEP = 1;
const GREEN = [0.25, 0.9, 0.45, 1], AMBER = [1, 0.75, 0.2, 1], WHITE = [1, 1, 1, 0.95], FAINT = [1, 1, 1, 0.3], BLUE = [0.35, 0.7, 1, 1], LIGHT = [1, 0.9, 0.45, 1];
const OPENING = { door: [1, 0.64, 0.3, 1], window: [0.56, 0.83, 1, 1], 'wide opening': [0.85, 0.76, 1, 1], stairs: [1, 0.54, 0.82, 1], 'stairs down': [1, 0.54, 0.82, 1], railing: [0.5, 0.88, 0.82, 1] }, TINT = [0.35, 0.7, 1, 0.16], PINK = [1, 0.54, 0.82, 1];
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
/** What can be marked by hand, by group. */
const GROUPS = { opening: ['Door, window or stairs', ['door', 'window', 'wide opening', 'stairs', 'stairs down']], shape: ['Ceiling or half wall', ['knee wall', 'ceiling at a corner', 'ceiling ridge or fold', 'half wall']], fixture: ['Outlet or switch', Object.keys(FIXTURES)] };
const HOW = {
  'knee wall': ['Put the cross on the top edge of the low wall, where it meets the slanted ceiling. To type the height, point anywhere on the wall.'],
  'ceiling at a corner': ['Put the cross where the walls meet the ceiling at any corner that is higher or lower.'],
  'ceiling ridge or fold': ['Put the cross where one end of the ridge or fold meets a wall.', 'Now put the cross where its other end meets a wall.'],
  'half wall': ['Put the cross where one end of the half wall meets the floor.', 'Now put the cross where its other end meets the floor.', 'Now put the cross on its top edge, straight above that end.', 'Now put the cross on the far edge of its top, to mark how thick it is.'],
};
const LINE = 0.0035, NEAR = 0.6, ON_TARGET = 12;
const button = (action, label, enabled = true) => ({ action, label, enabled });
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** The one instruction to show. s has survey, plan, camera, dir, busy (seconds waiting), problem, shots, slowFloor. */
export function photoPrompt(s) {
  const n = s.shots + 1, title = `Picture ${n}${s.survey?.active.name ? `: ${s.survey.active.name}` : ''}`;
  if (!s.survey) return { title: 'Find the floor', text: 'Point the phone at the floor and move it slowly from side to side.', main: null, alts: s.slowFloor ? [button('useFloor', 'Use this spot as the floor')] : [] };
  if (s.tracing) {
    const { group, type, points } = s.tracing, n = points.length, end = n ? 'right' : 'left', cancel = [button('untrace', s.tracing.done ? 'Done with these' : 'Cancel')], name = t => typeName(t)[0].toUpperCase() + typeName(t).slice(1);
    if (!group) return { title: 'Mark one myself', text: 'What do you want to mark?', main: null, alts: [...Object.entries(GROUPS).map(([g, [label]]) => button(`group:${g}`, label)), ...cancel] };
    if (!type) return { title: GROUPS[group][0], text: 'Which one?', main: null, alts: [...GROUPS[group][1].map(t => button(`trace:${t}`, name(t))), ...cancel] };
    if (group === 'fixture') return { title: `Mark each ${type}`, text: `Put the cross on the middle of the ${type}.${s.tracing.done ? ` Marked: ${s.tracing.done}. Go on to the next one, or finish.` : ''}`, main: button('point', `Next: mark this ${type}`, s.aimed), alts: cancel };
    if (HOW[type]) return { title: name(type), text: HOW[type][n], main: button('point', n + 1 < HOW[type].length ? 'Next' : 'Next: finish it', s.aimed), alts: [...(n < 3 && !(type === 'half wall' && n < 2) ? [button('typeTop', 'Type its height instead', s.aimed)] : []), ...(n === 3 ? [button('usualThick', 'Use the standard 4.5 inches')] : []), ...cancel] };
    return { title: `Mark the ${typeName(type)}`, text: type === 'stairs down' ? `Put the cross on the ${end} end of the floor's edge, where the stairs begin.` : type === 'stairs' ? `Put the cross on the ${end} end of the lowest step, at the floor.` : n ? `Now put the cross on its top right corner.` : `Put the cross on the bottom left corner of the ${type}.`, main: button('point', n ? 'Next: finish it' : 'Next', s.aimed), alts: cancel };
  }
  if (s.sizing) return { title: `Resizing: ${(s.sizing.by * 100).toFixed(1)}%`, text: s.sizing.corner ? 'Spread your fingers for bigger, pinch for smaller. The marked corner stays where it is.' : 'Spread your fingers for bigger, pinch for smaller.', main: null, alts: [] };
  if (s.moving) return { title: 'Turning the room', text: `Slide up or down until the lines sit on the real walls.${s.moving.corner ? ' It turns around the ringed corner.' : ''}`, main: null, alts: [] };
  if (s.flooring) {
    const { by, off, mode, phone, seen } = s.flooring, inches = m => { const n = Math.round(Math.abs(m) * 39.37 * 4) / 4; return `${n} inch${n === 1 ? '' : 'es'}`; }, near = off !== null && Math.abs(off) < 0.015, top = mode === 'ceiling', name = { all: 'Floor and ceiling', floor: 'Only the floor', ceiling: 'Only the ceiling' }, hand = 'You can also drag up or down, or use the arrows.', where = m => Math.abs(m) < 0.015 ? 'right at the blue grid' : `${inches(m)} ${m < 0 ? 'lower' : 'higher'} than the blue grid`, two = seen !== null && phone && Math.abs(seen - off) > 0.05;
    return { title: `${name[mode]}${Math.abs(by) < 0.003 ? '' : `: ${inches(by)} ${by < 0 ? 'lower' : 'higher'}`}`,
      text: top ? `Put the cross where a wall meets the ceiling, and tap Move it to the cross. ${hand}` : off === null ? `Put the cross on bare floor and hold still, so the phone can measure it. ${hand}` : !phone ? `My pictures put the floor ${where(seen)}. Put the cross on bare floor and hold still, so the phone can measure it too. ${hand}` : two ? `The phone measures the floor ${where(off)}. My pictures put it ${where(seen)}. Go by what you see: the grid should lie on the real floor.` : near ? 'The phone measures the real floor right at the blue grid. So the floor is right. Where lines float above the floor and hang below the ceiling, that wall is really closer: tap Done, then Pause, and drag its line to the wall.' : `The phone measures the real floor here ${inches(off)} ${off < 0 ? 'lower' : 'higher'} than the blue grid.`,
      main: button('floorDone', top ? 'Done: the ceiling is right' : 'Done: the grid lies on the floor'), alts: [button('floorHere', top ? 'Move it to the cross' : phone || off === null ? 'Move to the measured floor' : 'Move to the floor in my pictures', off !== null && !near), button('floorCancel', 'Put it back'), ...Object.keys(name).filter(k => k !== mode).map(k => button(`floor:${k}`, k === 'all' ? 'Move floor and ceiling' : `Move o${name[k].slice(1)}`))] };
  }
  if (s.lining) {
    const { pivot, lit } = s.lining, title = 'Line up the room', other = s.survey.active.corners.length > 1 ? [button('lineNext', 'Select the next corner')] : [], cross = button('lineCross', 'Bring the yellow corner to the cross', !!s.onFloor);
    if (s.lining.again) {
      if (!pivot) return { title: 'Back to your scan: first corner', text: 'The small map shows one corner in yellow. Look at that corner in the real room, then tap it where the walls meet the floor.', main: button('lineCross', 'The cross is on that corner', !!s.onFloor), alts: [button('linePick', 'Use another corner')] };
      if (pivot === lit) return { title: 'Back to your scan: first corner', text: 'Tap again or use the arrows if the yellow corner is not quite right.', main: button('lineFar', 'Next: a second corner'), alts: [] };
      return { title: 'Back to your scan: second corner', text: 'Now tap the corner that is yellow on the small map, or put the cross on it. The room turns around the blue one.', main: s.lining.turned ? button('lineDone', 'Done: the lines fit the room') : button('lineCross', 'The cross is on that corner', !!s.onFloor), alts: [button('linePick', 'Use another corner'), ...(s.lining.turned ? [button('lineCross', 'Bring the yellow corner to the cross', !!s.onFloor)] : [])] };
    }
    if (!pivot) return { title, text: 'Tap where the yellow corner really is, and the room jumps there. To use another corner, tap its dot first. You can also drag anywhere.', main: null, alts: [...other, cross, button('lineCancel', 'Cancel')] };
    return { title, text: pivot === lit ? `Tap again or use the arrows to adjust it. Pinch if the room is too big or small.${other.length ? ' If the room is turned wrong, tap another dot, then tap where that corner really is.' : ''}` : 'Tap where the yellow corner really is. The room turns around the blue one. Pinch if it is too big or small.', main: button('lineDone', 'Done: the room lines up'), alts: [...other, button('lineCancel', 'Put it back')] };
  }
  if (s.picked) return { title: 'Move this corner', text: `Drag anywhere on the screen, or use the arrows for small steps.${s.picked.square ? ' Its right angle stays, so the walls beside it move along.' : ''}`, main: button('pickDone', 'Done: the corner is right'), alts: [button('pickBack', 'Put it back')] };
  if (s.aligning) return { title: 'Line up two walls', text: 'The blue wall stays where it is. Tap each wall that should move onto the same line.', main: button('alignOff', 'Done lining up'), alts: [] };
  if (s.choosing && !s.choosing.corner && s.hand) return { title: 'What do you want to draw?', text: 'A door or window goes into the wall you are drawing. The others take the place of a wall.', main: null, alts: [button('side:wall', 'Wall'), button('put:door', 'Door'), button('put:window', 'Window'), button('side:stairs', 'Stairs up'), button('side:stairs down', 'Stairs down'), button('side:wide opening', 'Opening'), button('side:railing', 'Railing'), button('keepSide', 'Cancel')] };
  if (s.choosing) return { title: 'What is this side?', text: `What runs along the ${s.choosing.corner ? 'blue' : 'green'} line on the floor?`, main: null, alts: [...Object.entries(SIDES).map(([k, v]) => button(`side:${k}`, v.label)), ...(s.hand && s.choosing.corner ? [button('typeSide', 'Type its real length')] : []), ...(s.choosing.corner ? [button('align', 'Line up other walls with it')] : []), button('keepSide', 'Cancel')] };
  if (s.steadying) return { title, text: 'Hold still.', main: null, alts: [] };
  if (s.busy !== null) return { title, text: `Claude is looking at the picture. ${s.busy} s`, main: null, alts: [button('stop', 'Cancel this picture')] };
  if (s.walk?.spin && !s.problem) {
    const { done, of, last } = s.walk.spin, title = `Spin to resync: ${done} of ${of}`;
    return { title, text: last ? 'Hold still. Claude is matching what you saw with the lines.' : done ? 'Keep turning slowly the same way, with the corners in view. Pictures are taken on their own.' : 'Stand in the middle of the room. Turn all the way around slowly, with the corners in view: at the floor, or at the ceiling where furniture hides the floor.', main: last ? null : button('spinDone', 'That is all I can see'), alts: [button('spinCancel', 'Cancel')] };
  }
  if (s.walk?.query) {
    const { count, by, inches } = s.walk.query, what = count > 1 ? `The ${count} windows or doors here are` : 'The window or door here is';
    return { title: 'How much is off?', text: `${what} really ${inches} inch${inches === 1 ? '' : 'es'} further to the ${by > 0 ? 'right' : 'left'}. Are the walls and corners off by as much too?`, main: button('moveAll', 'Yes, move everything'), alts: [button('moveThese', count > 1 ? 'No, only these' : 'No, only this one'), button('offClose', 'Change nothing')] };
  }
  if (s.walk?.off) return { title: 'Something is off', text: s.walk.off === 'same' ? 'In that picture, everything is where I drew it. If it still looks wrong, line up the room by hand, or pause and drag the line that is off.' : 'Point at what is wrong, such as a window, and tap the blue button. I take a new picture and set right what does not match.', main: button('offCheck', s.walk.off === 'same' ? 'Check another view' : 'Check what I am looking at'), alts: [button('offLine', 'Line up the room by hand'), s.walk.turnable ? button('offTurn', 'Turn my drawing') : s.walk.bare ? button('drawRoom', 'Draw this room') : button('offSpin', 'Spin to resync'), button('corner', 'Place a corner myself'), button('offClose', 'Nothing is wrong')] };
  if (s.walk && !s.plan?.mark) {
    const w = s.walk, count = `${w.sent} picture${w.sent === 1 ? '' : 's'}, about $${w.dollars.toFixed(2)}`, name = s.survey.active.name, title = `Walkthrough${name ? `: ${name}` : ''} (${count})`;
    const end = button('end', w.ending ? 'Stop now without them' : 'Done: see my house'), corner = button('corner', 'Place a corner myself'), room = button('newRoom', 'I am in a new room'), spin = button('spin', 'Spin to resync'), off = button('off', 'Something is off'), right = w.dashed ? button('accept', 'The dashed lines are right') : corner;
    if (s.problem) return { title, text: s.problem.message, main: s.problem.fix === 'camera' ? null : s.problem.fix === 'key' ? button('newKey', 'Enter another key') : button('go', 'Carry on'), alts: [end] };
    if (w.stuck) return { title, text: 'I cannot tell where I am. If the lines sit on the real walls, tap the blue button. If not, spin around in the middle of a room you already have, or line it up by hand.', main: button('fits', 'The lines fit: carry on'), alts: [corner, button('lineUp', 'Line up the room'), spin, end] };
    if (w.ending) return { title, text: `Finishing. Claude is still looking at ${w.reading} picture${w.reading === 1 ? '' : 's'}.`, main: null, alts: [end] };
    if (w.full) return { title, text: `That is ${count}. Take up to 40 more?`, main: button('go', 'Yes, keep going'), alts: [corner, end] };
    if (w.paused && !w.probing) return { title, text: 'Paused. No pictures are taken. You can drag corners and walls, or tap a wall to say what it is or to line up others with it.', main: button('go', 'Carry on'), alts: [right, button('drawRoom', s.survey.active.drawing ? 'Change my drawing' : 'Draw this room'), off, end] };
    return { title, text: w.probing ? 'Keep what is wrong in view and hold still. Claude is comparing it with the lines.' : w.unsure ? `${w.unsure} Look at a corner you already have, with the floor in view, or tap Something is off.` : w.behind ? 'Hold on a moment, Claude is catching up.' : !w.sent ? 'Walk slowly and look around. Point at corners: at the floor, or at the ceiling where furniture hides the floor. Pictures are taken on their own.' : w.hint, main: button('pause', 'Pause'), alts: [right, room, off, end] };
  }
  if (s.problem) return { title, text: s.problem.message, main: s.problem.fix === 'resend' ? button('resend', 'Send it again') : ['key', 'camera'].includes(s.problem.fix) ? button('finish', 'Finish') : button('take', 'Take picture'), alts: [...(s.problem.fix === 'retake' ? [] : [button('take', 'Take a new picture')]), ...(s.details ? [button('trace', 'Mark one myself')] : []), ...(s.details && s.problem.fix === 'key' ? [button('newKey', 'Enter another key')] : [])] };
  const p = s.plan, take = button('take', 'Take picture');
  if (s.hint) {
    const { x, z } = lookAt(s.survey.active, s.hint.item), turn = turnTo(s.camera, s.dir, x, z), left = s.survey.waiting.length;
    return { title: `Check what Claude found: ${left} left`, text: `Claude sees ${say(s.survey.active, s.hint.item)}.${Math.abs(turn) > 25 ? ` Turn ${turn > 0 ? 'right' : 'left'} to see it.` : ' Is it in the right place?'}`,
      main: button('hintYes', 'Yes, add it'), alts: [button('hintNo', 'No, leave it out'), ...(left > 1 ? [button('hintAll', `Yes to all ${left}`)] : []), button('later', 'Take more pictures first')] };
  }
  if (s.details) {
    const left = s.survey.waiting.length, part = {};
    for (const o of s.survey.active.openings) if (!o.mid) part[o.type] = (part[o.type] || 0) + 1;
    const cut = Object.entries(part).map(([t, k]) => `${k} ${typeName(t)}`).join(', ');
    return { title: 'Add features', text: [!s.shots && !s.reading ? 'Take pictures of anything you want to add, from anywhere: doors, windows, stairs, outlets.' : `Added so far: ${s.found}.`, cut && `Only partly in view: ${cut}.`, s.reading && `Claude is looking at ${s.reading} picture${s.reading > 1 ? 's' : ''}. You can keep going.`].filter(Boolean).join(' '),
      main: take, alts: [...(left ? [button('check', `Check what Claude found: ${left}`)] : []), button('trace', 'Mark one myself'), button('finish', 'Done: see my room')] };
  }
  if (s.hand && p.kind === 'done') return { title: 'Outline done', text: `${s.hand} Drag a dot or a line to move it, or pinch to resize the room. Tap a side to say what it is or to type its real length.`, main: button('finish', 'See my room'), alts: [button('details', 'Add doors, windows and more'), button('realSide', 'Type the real length of a side')] };
  if (p.kind === 'check') { const n = s.survey.active.corners.filter(c => c.est).length; return { title: `From your drawing: ${n} corner${n > 1 ? 's' : ''} to check`, text: 'These corners are where the walls you already placed meet. Drag one if it is not on the real corner.', main: button('accept', 'Next: they are all right'), alts: [] }; }
  if (p.kind === 'done') return { title: 'All done', text: p.text, main: button('finish', 'See my house'), alts: [button('take', 'Take another picture')] };
  if (p.mark === 'height') {
    const title = s.hand ? 'Trace: the ceiling' : 'Mark the ceiling', type = button('typeHeight', 'Type the ceiling height'), alts = [type, button('skipHeight', 'Skip the ceiling height'), ...(s.hand ? [] : [button('take', 'Take a picture instead')])];
    if (s.blind) return { title, text: s.blind === 'tilt' ? 'The phone lost its place, but it can still measure. Stay where you are, and put the cross where the walls meet the ceiling.' : 'The phone lost its place. Type the height, or point at the floor for a moment.', main: button('mark', 'Next: the cross is on the ceiling', s.blind === 'tilt'), alts };
    const there = s.ceilingShows || p.text; // A height that came from pictures can be accepted without looking.
    return { title, text: `${p.text} ${!s.ceilingShows ? 'Follow the yellow line up until you see the green line at the ceiling.' : s.free ? 'Point the cross where the walls meet the ceiling. The green line follows it. You can also drag up or down.' : 'Drag up or down until the green line sits where the walls meet the ceiling.'}`.trim(), main: button('mark', there ? 'Next: the green line is at the ceiling' : 'Tilt up to the ceiling first', !!there), alts: [...(s.free ? [] : [s.hand ? button('aim', 'Aim with the phone') : button('toCross', 'Move the line to the cross')]), ...alts] };
  }
  if (p.begin) return { title: 'Your drawing: first corner', text: s.marker ? `Drag the green circle onto the corner that is green in your drawing. ${markerTurn(s)}`.trim() : s.seam ? 'Take two steps to the side. Then put the cross on the same line again. The blue line is only my guess of how far away it is.' : s.online ? 'The cross is on a corner line that is there already. Your drawing snaps to it.' : s.hidden ? 'Put the cross on the line where the two walls meet, at any height.' : 'Put the cross on the corner that is green in your drawing. Aim where it meets the floor, or anywhere on the line where the walls meet.', main: button('mark', s.marker ? 'Next: the green circle is right' : s.seam ? 'Next: the cross is on the same line' : 'Next: the cross is on the corner', s.aimed || s.upright || s.online),
    alts: [button('noBegin', 'I cannot see that corner'), button('drawRoom', 'Change my drawing'), ...(s.marker || s.seam ? [] : [button('floorHidden', s.hidden ? 'I can see the floor there' : 'Furniture hides the floor there')])] };
  if (p.mark && s.views) {
    // One corner at a time, from as many places as the person likes.
    const v = s.views, first = p.mark === 'first', fill = [...(s.hand && s.drawing && !s.survey.active.drawing && s.survey.active.corners.length > 1 && !s.marker?.closes ? [button('fill', 'Fill in the rest from my drawing')] : [])], close = p.join && !s.marker?.closes ? [button('join', 'Close the room from here')] : [], more = button('take', 'Take another angle'), title = first ? 'Corners: first corner' : 'Corners: next corner, clockwise';
    const kind = first ? [] : [button('chooseSide', s.side === 'wall' ? 'This side is not a wall' : `This side is not ${{ stairs: 'stairs', 'stairs down': 'stairs', railing: 'a railing' }[s.side] || 'an opening'}`)], busy = v.pending ? ` Claude is still looking at ${v.pending} picture${v.pending > 1 ? 's' : ''}.` : '';
    if (s.marker) return { title, text: `${s.marker.closes ? 'This is where you started.' : v.text} ${s.markerAt ? 'Check the green circle, and drag it if it is off.' : markerTurn(s)}${busy}`, main: button('mark', s.marker.closes ? 'Next: close the room' : 'Next: the green circle is right'), alts: [more, ...kind, ...close, ...fill] };
    if (v.count || v.pending) return { title, text: v.pending ? `Claude is looking for the corner. You can take another angle now.` : v.text, main: more, alts: [button('byCircle', 'Place it by hand instead'), ...kind, ...close, ...fill] };
    return { title, text: first ? s.drawing ? 'Start at the corner that is green in your drawing. Put the cross on it, with the floor in view, and take a picture.' : 'Go to where you see one corner of the room best, with the floor in view. Put the cross on the corner and take a picture.' : `Find where ${SIDES[s.side].the} to the right of the yellow line ends. Go to where you see that corner best, put the cross on it and take a picture.`, main: take, alts: [button('byCircle', 'Place it by hand instead'), ...kind, ...close, ...fill] };
  }
  if (s.putting && s.marker) {
    const { type, a } = s.putting;
    return { title: `Draw: ${type}`, text: `Put the green circle at the floor ${type === 'window' ? 'under' : 'at'} the ${a ? 'other' : 'first'} edge of the ${type}. ${markerTurn(s)}`.trim(), main: button('putHere', a ? `Next: the ${type} ends here` : `Next: the ${type} starts here`), alts: [button('putOff', 'Cancel'), ...(s.marker.free ? [] : [button('aim', 'Aim with the phone')])] };
  }
  if (p.mark) {
    const back = s.hand ? [] : [s.walk ? button('noCorner', 'Go on without it') : button('take', 'Take a picture instead')];
    return { title: s.hand ? p.mark === 'first' ? 'Trace: first corner' : 'Trace: next corner' : 'Mark the corner yourself', text: [p.mark === 'next' ? markNext(s.side) : s.hand && s.drawing ? 'Start at the corner that is green in your drawing, where the walls meet the floor. Then go clockwise.' : p.text, s.marker ? s.marker.closes ? 'The green circle is back where you started.' : s.marker.free ? 'Point the phone until the green circle sits there. You can also drag anywhere, or use the arrows.' : s.hand ? 'Drag anywhere to move the green circle. The arrows move it in small steps.' : s.dragging ? 'Let go when the circle is on the corner.' : s.marker.touched ? `Drag the green circle until it sits ${isStairs(s.side) ? 'on the end of that step, at the floor' : 'where the two sides meet at the floor'}.` : 'The green circle is my guess. Drag it onto the corner if it is off.' : 'Put the cross there, right at the floor, or tap the spot.', s.marker ? markerTurn(s) : ''].filter(Boolean).join(' '), main: button('mark', s.marker?.closes ? 'Next: close the room' : s.marker ? 'Next: the green circle is right' : 'Next: the corner is at the cross', s.aimed),
      alts: [...(p.mark === 'next' ? [button('chooseSide', s.hand ? `Drawing: ${s.side === 'wide opening' ? 'opening' : typeName(s.side)}. Change` : s.side === 'wall' ? 'This side is not a wall' : `This side is not ${{ stairs: 'stairs', 'stairs down': 'stairs', railing: 'a railing' }[s.side] || 'an opening'}`)] : []), ...(p.join && !s.marker?.closes ? [button('join', s.hand ? 'Close the room from here' : 'It is one I already have: close the room')] : []), ...(s.marker && !s.marker.free ? [s.hand ? button('aim', 'Aim with the phone') : button('toCross', 'Move the circle to the cross')] : []), ...(s.hand && s.drawing && !s.survey.active.drawing && s.survey.active.corners.length > 1 && !s.marker?.closes ? [button('fill', 'Fill in the rest from my drawing')] : []), ...back] };
  }
  const alts = [];
  if (p.kind === 'corner' || p.kind === 'start') alts.push(button('byHand', p.corner ? 'Mark the next corner myself' : 'Mark a corner myself'));
  if (p.join) alts.push(button('join', 'Those two corners share one wall'));
  if (p.guess) alts.push(button('accept', 'The dashed lines are right'));
  if (p.kind === 'corner' && s.shots > 3 && !s.survey.active.drawing && alts.length < 3) alts.push(button('drawRoom', 'Draw this room'));
  if (p.kind === 'wall') alts.push(button('skipWall', 'Skip this wall'));
  if (p.kind === 'ceiling') alts.push(button('skipHeight', 'Skip the ceiling height'));
  if (p.kind === 'door' || p.kind === 'opening') alts.push(button('skipDoor', p.kind === 'door' ? 'Do not map that room' : 'Skip this'));
  return { title, text: [p.text, where(s, p)].filter(Boolean).join(' '), main: take, alts };
}

/** Which way to turn when the green circle is out of view. */
function markerTurn(s) { if (s.markerAt) return ''; const t = turnTo(s.camera, s.dir, s.marker.x, s.marker.z); return Math.abs(t) > 22 ? `Turn ${t > 0 ? 'right' : 'left'} to see it.` : 'Tilt the phone to see it.'; }
/** How to get to the light and point at the ring. */
function where(s, p) {
  let how = '';
  if (p.stand) {
    const away = flat(s.camera, p.stand), turn = turnTo(s.camera, s.dir, p.stand.x, p.stand.z), look = turnTo(s.camera, s.dir, p.aim.x, p.aim.z);
    const off = C.angleTo({ origin: s.camera, dir: s.dir }, p.aim), side = t => t > 0 ? 'right' : 'left';
    if (away > NEAR) how = Math.abs(turn) > 35 ? `The light is ${C.feet(away).replace(/ .*/, '')} away. Turn ${side(turn)} to find it.` : `Walk to the light, ${C.feet(away).replace(/ .*/, '')} ahead.`;
    else if (off > ON_TARGET) how = Math.abs(look) > ON_TARGET ? `Turn ${side(look)} until the cross is in the yellow ring.` : `Tilt ${p.aim.y - s.camera.y > s.dir.y / Math.hypot(s.dir.x, s.dir.z) * flat(s.camera, p.aim) ? 'up' : 'down'} until the cross is in the yellow ring.`;
    else how = 'Good. Take the picture.';
  }
  return how;
}

export class PhotoScan {
  /** tools has eye, claude, toast, show(prompt), map(model), wallTag, askKey, save and version. To add doors
   * and windows to a finished trace, it also has survey and trace, the scan it came from. */
  constructor(session, gl, tools) {
    Object.assign(this, tools, { session, gl }); this.aligning = null;
    this.floor = new C.FloorFinder(); this.mesh = new C.LineMesh(); this.painter = new Painter(gl);
    this.survey ||= null; this.plan = null; this.tracing = null; this.moves = []; this.moving = null; this.history = []; this.redone = []; this.sizing = null; this.circles = []; this.reading = []; this.answers = []; this.unsent = []; this.checking = false; this.leaving = false; this.marker = null; this.grab = null; this.side = 'wall'; this.seam = null; this.hidden = false; this.deep = []; this.sidePicked = null; this.choosing = null; this.lining = null; this.picked = null; this.putting = null; this.tall = C.DEFAULT_HEIGHT; this.tallSet = true; this.actions = []; this.frames = 0; this.lastLook = 0; this.started = performance.now();
    this.camera = { x: 0, y: 0, z: 0 }; this.ray = null; this.lens = null; this.sent = 0; this.waiting = null; this.problem = null; this.last = null; this.steady = null;
    this.eye.attach(session, gl);
  }
  /** Shows the result. The camera stays on behind it where the page can do that, so the person can come back. */
  finished() { if (this.review && this.survey && this.hasResult && !this.leaving) { this.reviewing = true; this.review(this); } else this.session.end(); }
  /** Hands the running camera over to a new scan of the same kind, which begins on the same floor with nothing in it but the drawing. */
  handOver(next) {
    this.over = true; this.waiting?.stop.abort(); this.reading.forEach(k => k.stop.abort());
    Object.assign(next, { layer: this.layer, space: this.space, hits: this.hits, camera: this.camera, ray: this.ray, lens: this.lens, seen: this.seen });
    next.begun(this.survey.floorY); next.resume(next);
  }
  /** Back from the result to the live view, with everything as it was. */
  reopen() { this.reviewing = false; if (this.walk) { this.paused = true; if (this.moved) { const why = this.moved; this.moved = null; this.doubt(why); } } this.replanAfterMove(); this.publish(); }
  /** Goes on with a saved scan. The phone counts places from where it was switched on, so the person shows where two corners are. */
  restart(y) {
    const s = this.survey = Survey.replay(this.again.log), { ai = {} } = this.again;
    this.space = this.space.getOffsetReferenceSpace(new XRRigidTransform({ x: 0, y: y - s.floorY, z: 0 })); this.camera = { ...this.camera, y: this.camera.y - y + s.floorY };
    this.sent = ai.sent || 0; this.claude.cost = ai.dollars || 0; this.history = s.log.map(() => ({ log: true }));
    if (this.walk) { this.path = Math.max(0, ...s.log.map(e => e.path || 0)) + 1; this.settled(); this.limit = this.sent + 40; this.paused = true; }
    this.replan(); this.startLining();
    if (this.lining) this.lining.again = true;
  }
  get hasResult() { return !!this.trace || !!this.survey?.photos.length; }
  /** Carries on in the session, space and layer of a trace. */
  resume({ layer, space, hits, camera, ray }) {
    Object.assign(this, { layer, space, hits, camera, ray });
    this.replan();
    this.session.requestAnimationFrame((t, f) => this.frame(t, f));
    this.claude.load().catch(() => {});
  }

  async begin() {
    this.layer = new XRWebGLLayer(this.session, this.gl);
    this.session.updateRenderState({ baseLayer: this.layer });
    this.space = await this.session.requestReferenceSpace('local');
    this.space.addEventListener?.('reset', () => { if (this.hasResult) this.toast('The phone lost its place, so the outline may have shifted. The next pictures should line it up again.'); });
    this.hits = await this.session.requestHitTestSource({ space: await this.session.requestReferenceSpace('viewer') });
    this.session.requestAnimationFrame((t, f) => this.frame(t, f));
    if (!this.hand || this.one) this.claude.load().catch(() => {});
  }

  frame(time, f) {
    if (this.over) return; // Adding details has taken over.
    this.session.requestAnimationFrame((t, g) => this.frame(t, g));
    this.frames++;
    this.applyTurn();
    const gl = this.gl, pose = f.getViewerPose(this.space);
    this.eye.poll();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.layer.framebuffer);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!pose || pose.emulatedPosition) {
      if (this.plan?.mark === 'height' && this.lens && !this.lining) return this.withoutPosition(pose, time);
      this.ray = null; this.actions.length = 0; this.steady = null;
      this.lostAt ??= time; this.wallTag.hidden = true;
      if (this.frames % 6 === 0) this.show({ title: '', text: lostText(time - this.lostAt), main: null, alts: [] });
      return;
    }
    this.lostAt = this.blind = null;
    const view = pose.views[0], cam = view.transform.matrix, port = this.layer.getViewport(view), aspect = port.width / port.height, before = this.ray;
    this.camera = { x: cam[12], y: cam[13], z: cam[14] };
    this.ray = C.centerRay(view.projectionMatrix, cam);
    this.port = port; this.tilt?.learn(Math.asin(this.ray.dir.y), performance.now());
    this.lens = { matrix: cam, projection: view.projectionMatrix };
    this.readFloor(f); this.readCorner(f, view, time);
    for (const run of this.actions.splice(0)) run();
    if (this.over) return;
    this.takeAnswers();
    if (this.survey) this.guess(view, aspect, time);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.layer.framebuffer);
    if (this.steady) this.settle(time, view, aspect, before);
    // A few looks before the first picture show whether the camera picture arrives upside down.
    else if (this.eye.idle && !this.waiting && time - this.lastLook > 600 && (this.eye.looks < 4 || this.eye.votes)) { this.lastLook = time; this.eye.look(view, aspect, FLOOR, this.ray.dir.y, () => {}); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.layer.framebuffer);
    gl.viewport(port.x, port.y, port.width, port.height);
    this.draw(C.multiply(view.projectionMatrix, view.transform.inverse.matrix), aspect);
    if (this.frames % 6 === 0) this.publish();
  }

  /**
   * The ceiling step while AR has lost its place, which happens a lot on plain ceilings. The person only tilts the
   * phone here, so where they stood last and the angle of the phone are enough to measure the height.
   */
  withoutPosition(pose, time) {
    const c = this.survey.active.corner(this.plan.corner), view = pose?.views[0], { gl, mesh, port } = this;
    this.lostAt ??= time; this.wallTag.hidden = true; this.steady = this.grab = null; this.moves.length = 0;
    const ray = view ? { origin: { ...this.camera }, dir: C.centerRay(view.projectionMatrix, view.transform.matrix).dir } : this.tilt?.ray(this.camera, c.x, c.z, performance.now());
    this.blind = ray ? 'tilt' : 'none';
    this.ray = ray || { origin: { ...this.camera }, dir: { x: c.x - this.camera.x, y: 0, z: c.z - this.camera.z } };
    for (const run of this.actions.splice(0)) run();
    if (this.plan.mark !== 'height') { this.blind = this.ray = null; return; }
    gl.viewport(port.x, port.y, port.width, port.height);
    mesh.begin([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], port.width / port.height);
    if (ray) this.cross();
    this.painter.paint(mesh);
    if (this.frames % 6 === 0) this.publish();
  }
  cross() { for (const [w, c] of [[0.0045, [0, 0, 0, 0.6]], [0.002, WHITE]]) { this.mesh.screenLine(-0.035, 0, 0.035, 0, w, c); this.mesh.screenLine(0, -0.035, 0, 0.035, w, c); } }

  /**
   * Lining up moves the whole room over the real one. The first corner that is dragged carries the room with it. After
   * that, dragging another corner turns the room around the first. Corners keep their positions, and the space they are
   * measured in moves, so nothing about the room changes.
   */
  startLining() {
    const near = this.nearest(this.ray);
    if (!near) return;
    this.commitPick();
    this.choosing = this.tracing = this.grab = null;
    this.lining = { pivot: null, lit: (this.survey.active.corner(this.plan?.corner) || near.c).id, from: this.space, steps: this.survey.log.length };
  }
  /**
   * The person moves the floor, in one of three ways. all: the phone's idea of height slid while walking, so the whole house moves and keeps its sizes. floor:
   * something else was taken for the floor at the start, so everything that was measured with it is worked out again. ceiling: only the height of this room.
   */
  startFloor(mode = Math.abs(this.early || 0) > 0.04 || this.askew !== null ? 'floor' : 'all') {
    if (!this.ray || !this.survey || this.trace || this.blind || this.waiting || this.steady || this.lining || this.tracing || this.moving) return;
    this.commitPick(); this.choosing = this.aligning = this.grab = null;
    const seen = this.survey.floorCheck(); this.flooring = { mode, seen: seen && this.survey.floorY + seen.off, error: seen?.error, was: this.survey.footing, space: this.space, tall: this.survey.tall(this.survey.active), by: 0, set: 0, time: 0 };
  }
  moveFloor(by) {
    const k = this.flooring; if (k.mode === 'ceiling') { k.by = Math.min(6 - k.tall, Math.max(1.2 - k.tall, by)); return; }
    const deep = this.camera.y + this.slid - k.was.floorY; k.by = Math.min(DEEP, deep - 0.4, Math.max(-DEEP, by));
  }
  /** How much of the move is in the space of the phone right now. */
  get slid() { const k = this.flooring; return k?.mode === 'all' ? k.set : 0; }
  /** Shows where things are now. Working the house out again happens only a few times a second. */
  settleFloor(time = Infinity) {
    const k = this.flooring, s = this.survey; if (k.set === k.by || k.mode === 'floor' && time - k.time < 100) return; k.time = time === Infinity ? 0 : time; k.set = k.by;
    if (k.mode === 'all') this.space = k.space.getOffsetReferenceSpace(new XRRigidTransform({ x: 0, y: k.by, z: 0 }));
    else if (k.mode === 'floor') s.refloor(k.was.floorY + k.by, k.was);
    else { const r = s.active; r.heights = [k.tall + k.by]; r.heightSet = true; }
  }
  endFloor(keep) {
    const { flooring: k, survey: s } = this, { mode } = k; if (!keep || Math.abs(k.by) < 0.002) { keep = false; k.by = 0; } this.settleFloor(); this.flooring = this.grab = null; this.under = [];
    if (!keep) { this.space = k.space; if (k.time || mode === 'ceiling') s.refloor(k.was.floorY, k.was); this.replanAfterMove(); return; }
    const fresh = () => { this.lately = []; this.glimpses = []; this.under = []; }, moved = `${(Math.abs(k.by) * 39.37).toFixed(1)} inches ${k.by < 0 ? 'lower' : 'higher'} now.`;
    if (mode === 'all') { const to = this.space, go = p => { this.space = p; fresh(); }; this.note({ undo: () => go(k.space), redo: () => go(to) }); }
    else if (mode === 'floor') { const to = s.footing, go = f => { s.refloor(f.floorY, f); fresh(); }; this.note({ undo: () => go(k.was), redo: () => go(to) }); }
    else { s.refloor(k.was.floorY, k.was); s.decide({ markHeight: k.tall + k.by }); }
    if (mode !== 'ceiling') this.warned = true; fresh(); this.toast({ all: `Everything is ${moved} Sizes stayed the same.`, floor: `The floor is ${moved} Corners and sizes changed with it.`, ceiling: `The ceiling is ${moved}` }[mode]); this.replan(); this.save(this.result());
  }
  /** How much higher the floor is in the pictures than where the phone put it, when that is clearly not the same, or null. */
  get askew() { const f = this.trace || this.hand ? null : this.survey?.floorCheck(); return f && Math.abs(f.off) > Math.max(0.05, 1.3 * f.error) ? f.off : null; }
  /** What the phone or the cross says about how far to go, from where it started, or null. */
  get floorGoal() {
    const k = this.flooring; if (k.mode !== 'ceiling') return this.measured !== null ? this.measured - k.was.floorY : k.mode === 'floor' && k.seen !== null ? k.seen - k.was.floorY : null;
    const w = this.ray.dir.y > 0 && this.survey.onWall(this.survey.active, this.camera, this.ray.dir), h = w && w.y - this.survey.floorY; return h > 1.2 && h < 6 ? h - k.tall : null;
  }
  /** How high the real floor is under the cross, as the phone measured it in the last second, or null. */
  get measured() { const l = (this.under || []).map(k => k.y).sort((a, b) => a - b); return l.length > 5 && l.at(-1) - l[0] < 0.04 ? l[l.length >> 1] : null; }
  /** The corner closest to a line of sight, with how far off it is in degrees. */
  nearest(ray, limit = 181) { return this.survey.active.corners.map(c => ({ c, off: C.angleTo(ray, { x: c.x, y: this.survey.floorY, z: c.z }) })).filter(k => k.off < limit).sort((a, b) => a.off - b.off)[0]; }
  /** Moves the space so that the real place at shows up as the place c. With a pivot, it only turns around that. */
  moveRoom(c, at, pivot = null) {
    if (!pivot) { this.space = this.space.getOffsetReferenceSpace(new XRRigidTransform({ x: at.x - c.x, y: 0, z: at.z - c.z }, { x: 0, y: 0, z: 0, w: 1 })); return; }
    if (flat(at, pivot) < 0.2) return;
    const a = Math.atan2(at.x - pivot.x, at.z - pivot.z) - Math.atan2(c.x - pivot.x, c.z - pivot.z), cos = Math.cos(a), sin = Math.sin(a);
    this.space = this.space.getOffsetReferenceSpace(new XRRigidTransform({ x: pivot.x - cos * pivot.x - sin * pivot.z, y: 0, z: pivot.z + sin * pivot.x - cos * pivot.z }, { x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) }));
  }
  /** Where a place on the floor is on the screen, from 0 to 1, or null when it is out of view. */
  project({ x, z }, h = 0) {
    const m = this.seen, p = { x, y: this.survey.floorY + h, z };
    if (!m) return null;
    const q = C.transform(m, p), w = m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15], at = [(q.x / w + 1) / 2, (1 - q.y / w) / 2];
    return w > 0.05 && at.every(k => k > 0.02 && k < 0.98) ? at : null;
  }
  /** Lets a finger anywhere on the screen move something: it moves as far as the finger does. Out of view, it starts in the middle. */
  offset(p, from) { const at = this.project(p, p.h) || [0.5, 0.5]; return to => [at[0] + to[0] - from[0], at[1] + to[1] - from[1]]; }
  /** Moves what is being placed one small step, as seen on the screen. */
  nudge(right, up) {
    if (!this.ray || !this.survey) return;
    const l = Math.hypot(this.ray.dir.x, this.ray.dir.z) || 1, fx = this.ray.dir.x / l, fz = this.ray.dir.z / l, step = p => ({ x: p.x + (fx * up - fz * right) * 0.01, z: p.z + (fz * up + fx * right) * 0.01 });
    if (this.flooring) this.moveFloor(this.flooring.by + up * 0.005);
    else if (this.lining) { this.bring(step(this.survey.active.corner(this.lining.lit))); this.lining.pivot ||= this.lining.lit; }
    else if (this.picked) this.movePicked(step(this.survey.active.corner(this.picked.id)));
    else if (this.plan?.mark === 'height') { this.tallSet = true; this.tall = Math.min(7, Math.max(0.4, this.tall + up * 0.01)); }
    else if (this.marking && this.marker) {
      if (!(performance.now() - this.nudged < 1500)) this.keepCircle();
      this.nudged = performance.now();
      this.setMarker(step(this.marker.free && this.touch?.marker || this.marker), true);
    }
  }
  /** Which arrows to show. */
  get arrows() { return this.blind || this.waiting || this.steady || this.choosing || this.moving || this.tracing ? null : this.flooring ? 'up' : this.lining || this.picked || this.marking && this.marker ? 'all' : this.plan?.mark === 'height' ? 'up' : null; }

  lineDrag(from, to) {
    const l = this.lining;
    if (!this.grab) {
      // A drag moves the yellow corner, or one right under the finger.
      const ray = { origin: this.camera, dir: C.direction(this.lens.matrix, this.lens.projection, ...from) }, lit = this.survey.active.corner(l.lit);
      const { c } = this.nearest(ray, 5) || { c: lit };
      l.lit = c.id;
      this.grab = { c, off: this.offset(c, from) };
    }
    const p = this.floorAt(this.grab.off(to));
    if (p) this.bring(p);
  }
  /** Moves the room so that the yellow corner is at a place: by sliding it, or by turning it once another corner is set. */
  bring(at) {
    const l = this.lining, r = this.survey.active;
    this.moveRoom(r.corner(l.lit), at, l.pivot && l.pivot !== l.lit ? r.corner(l.pivot) : null);
    if (l.pivot && l.pivot !== l.lit) l.turned = true;
  }
  /** A tap on a dot selects that corner. A tap anywhere else brings the selected corner there. */
  lineTap(at) {
    const l = this.lining, near = this.dotAt(at);
    if (near?.d < 26 && near.c.id !== l.lit) l.lit = near.c.id;
    else { const p = this.floorAt(at); if (!p) { this.toast('Tap a place on the floor.'); return; } this.bring(p); l.pivot ||= l.lit; }
    navigator.vibrate?.(20);
  }
  /** The placed corner nearest a place on the screen, with how many pixels away it is. */
  dotAt(at) { return this.survey.active.corners.map(c => ({ c, q: this.project(c) })).filter(k => k.q).map(k => ({ c: k.c, d: Math.hypot((k.q[0] - at[0]) * innerWidth, (k.q[1] - at[1]) * innerHeight) })).sort((a, b) => a.d - b.d)[0]; }

  /** A picture that is still being looked at belongs to the place the room had when it was taken. */
  busyReading() { if (this.reading.length) this.toast('Wait until Claude is done with your pictures, then move the room.'); return this.reading.length > 0; }
  startTurn() {
    if (!this.ray || !this.survey || this.busyReading()) return;
    let pivot = this.camera, least = 25;
    for (const c of this.survey.active.corners) { const a = C.angleTo(this.ray, { x: c.x, y: this.survey.floorY, z: c.z }); if (a < least) { least = a; pivot = c; } }
    if (this.lining?.pivot) pivot = this.survey.active.corner(this.lining.pivot);
    this.moving = { x: pivot.x, z: pivot.z, corner: pivot !== this.camera, from: this.space };
  }
  /** Where a place on the screen, from 0 to 1, meets the floor. */
  floorAt([x, y]) { return this.lens && this.ray && this.survey ? C.hitHorizontal({ origin: this.camera, dir: C.direction(this.lens.matrix, this.lens.projection, x, y) }, this.survey.floorY, 9) : null; }
  /** How high a line of sight passes over the corner where the ceiling is being marked, or null. */
  heightAt(dir, origin = this.camera) { const c = this.survey.active.corner(this.plan.corner); return C.heightAtVertical({ origin, dir }, c.x, c.z, this.survey.floorY)?.height ?? null; }
  /** Remembers where the circle is before it moves, so that Undo can put it back. A free circle has no place yet. */
  keepCircle() {
    if (this.circles.plan !== this.plan) { this.circles = []; this.circles.plan = this.plan; }
    this.circles.push(this.marker?.free || !this.marker ? null : { ...this.marker });
  }
  setMarker(at) { this.marker = { x: at.x, z: at.z, touched: true }; }
  /** How many pixels a place on the screen is from a line in the room, or Infinity when the line is out of view. */
  offLine(a, b, at) {
    const m = this.seen, clip = p => [0, 1, 3].map(i => m[i] * p.x + m[4 + i] * p.y + m[8 + i] * p.z + m[12 + i]);
    let p = clip(a), q = clip(b);
    if (p[2] < 0.05 && q[2] < 0.05) return Infinity;
    // The part behind the phone is cut off.
    const cut = (u, v) => { const t = (0.05 - u[2]) / (v[2] - u[2]); return u.map((k, i) => k + t * (v[i] - k)); };
    if (p[2] < 0.05) p = cut(p, q); else if (q[2] < 0.05) q = cut(q, p);
    const [[px, py], [qx, qy]] = [p, q].map(k => [(k[0] / k[2] + 1) / 2 * innerWidth, (1 - k[1] / k[2]) / 2 * innerHeight]), x = at[0] * innerWidth, y = at[1] * innerHeight, dx = qx - px, dy = qy - py;
    const t = Math.max(0, Math.min(1, ((x - px) * dx + (y - py) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(px + t * dx - x, py + t * dy - y);
  }
  /** The line of the active room under a finger: { wall } on the floor, { c } straight up from a corner, or { top } at the ceiling. */
  lineUnder(at) {
    if (!this.seen) return null;
    const r = this.survey.active, y = this.survey.floorY, high = y + (Number.isNaN(r.height) ? C.DEFAULT_HEIGHT : r.height), up = (c, h) => ({ x: c.x, y: h, z: c.z }), all = [];
    for (const [a, b] of r.walls()) {
      all.push({ wall: a, d: this.offLine(up(a, y), up(b, y), at) });
      if (!this.marking && !Number.isNaN(r.height) && !isOpen(a.side)) all.push({ top: a, d: this.offLine(up(a, high), up(b, high), at) });
    }
    if (!this.marking) for (const c of r.corners) all.push({ c, x: c.x, z: c.z, d: this.offLine(up(c, y), up(c, high), at) + 4 });
    // While a circle is being placed, a drag from anywhere moves it, so a line has to be touched more exactly.
    const best = all.sort((a, b) => a.d - b.d)[0];
    return best?.d < (this.marking && this.marker ? 14 : 26) ? best : null;
  }
  /** Drags the green circle, or a corner or line that is already placed. A traced room keeps its shape. */
  drag({ from, to }) {
    if (this.grab?.outline || !this.grab && this.turnView?.open && this.laid?.spots) { this.dragOutline(from, to); return; }
    if (this.flooring) {
      // The grid follows the finger about as far as it looks from here.
      if (!this.grab) { const at = C.hitHorizontal(this.ray, this.survey.floorY, 5); this.grab = { y: this.flooring.by, from: from[1], far: 2 * (at ? C.distance(this.camera, at) : 3) / this.lens.projection[5] }; }
      this.moveFloor(this.grab.y + (this.grab.from - to[1]) * this.grab.far); return;
    }
    if (this.picked) {
      this.grab ||= { picked: true, to: this.offset(this.survey.active.corner(this.picked.id), from) };
      const at = this.floorAt(this.grab.to(to));
      if (at) this.movePicked(at);
      return;
    }
    if (this.plan?.mark === 'height' && !this.waiting && !this.steady && !this.moving) {
      this.grab ||= { to: this.offset({ ...this.survey.active.corner(this.plan.corner), h: this.tall }, from) };
      const h = this.heightAt(C.direction(this.lens.matrix, this.lens.projection, ...this.grab.to(to)));
      if (h !== null) { this.tallSet = true; this.tall = Math.min(7, Math.max(0.4, h)); }
      return;
    }
    if (this.aligning || this.trace || this.moving || this.waiting || this.steady || this.choosing || this.tracing || !this.survey) return;
    if (!this.grab) {
      const eye = this.ray && { matrix: this.lens.matrix, projection: this.lens.projection }, start = eye;
      if (!start) return;
      // How far the finger is from each one, as an angle, so near and far ones are equally easy to grab.
      const dir = { origin: this.camera, dir: C.direction(eye.matrix, eye.projection, from[0], from[1]) }, y = this.survey.floorY;
      const near = [...(this.marker ? [{ marker: true, x: this.marker.x, z: this.marker.z, extra: -3 }] : []), ...this.survey.active.corners.map(c => ({ c, x: c.x, z: c.z, extra: 0 }))]
        .map(k => ({ ...k, off: C.angleTo(dir, { x: k.x, y, z: k.z }) + k.extra })).sort((a, b) => a.off - b.off)[0];
      // The circle moves from anywhere. A corner that is already placed has to be touched.
      const pick = near?.off <= (near?.marker ? 6 : 4) ? near : this.lineUnder(from) || this.marker && { marker: true, x: this.marker.x, z: this.marker.z };
      if (!pick) return;
      if (pick.wall || pick.top) {
        const a = pick.wall || pick.top, b = this.survey.active.corner(a.next), l = flat(a, b), start = pick.wall && this.floorAt(from);
        if (pick.wall && !start) return;
        this.grab = { ...pick, start, nx: (b.z - a.z) / l, nz: (a.x - b.x) / l, by: 0, a: { x: a.x, z: a.z }, before: this.places(), high: this.survey.active.height, heights: this.survey.active.heights };
      } else { if (pick.marker) this.keepCircle(); this.grab = { ...pick, to: this.offset(pick, from), before: this.places() }; }
    }
    if (this.grab.wall || this.grab.top) { this.dragLine(this.grab, from, to); return; }
    const g = this.grab, at = this.floorAt(g.to(to));
    if (!at) return;
    if (g.marker) this.setMarker(at); else { this.putBack(g.before); this.survey.slide(this.survey.active, g.c, at); this.survey.placeOpenings(this.survey.active); }
  }
  /**
   * Two fingers make the room bigger or smaller, because the phone's sense of size can drift. The corner that is already
   * lined up stays in place, or else the one nearest the fingers.
   */
  pinch({ ratio, middle }) {
    if (this.turnView?.open && this.laid?.scale) { this.stretched = { drawing: this.turnView.drawing, scale: this.laid.scale.map(v => Math.min(20, Math.max(0.3, v * ratio))) }; return; }
    const s = this.survey;
    if (!this.sizing) {
      if (!s?.active.corners.length || !this.ray || this.waiting || this.steady || this.choosing || this.tracing || this.moving) return;
      if (this.trace) { this.toast('The size is fixed while you add details. Tap Finish early, or start again, to change it.'); return; }
      // A first finger that landed early may have started a drag.
      if (this.grab?.before) { this.putBack(this.grab.before); if (this.grab.heights) s.active.heights = this.grab.heights; }
      this.grab = null; this.commitPick();
      const l = this.lining, dot = this.dotAt(middle), corner = l ? s.active.corner(l.pivot || l.lit) : dot?.c || this.nearest(this.ray).c;
      this.sizing = { by: 1, x: corner.x, z: corner.z, corner: corner.id, before: s.rooms.flatMap(r => r.corners.map(c => ({ c, x: c.x, z: c.z }))), heights: s.rooms.map(r => r.heights) };
    }
    const g = this.sizing;
    g.by = Math.min(2, Math.max(0.5, g.by * (1 + (ratio - 1) / 3))); // A third of what the fingers do, for control.
    this.unsize();
    for (const { c, x, z } of g.before) Object.assign(c, { x: g.x + (x - g.x) * g.by, z: g.z + (z - g.z) * g.by });
    s.rooms.forEach((r, i) => { r.heights = g.heights[i].map(h => h * g.by); s.placeOpenings(r); });
  }
  unsize() { const g = this.sizing; this.putBack(g.before); this.survey.rooms.forEach((r, i) => { r.heights = g.heights[i]; }); }
  sized() {
    const { by, x, z } = this.sizing;
    this.unsize(); this.sizing = null;
    if (Math.abs(by - 1) < 0.001) { this.survey.rooms.forEach(r => this.survey.placeOpenings(r)); return; }
    if (this.lining) this.lining.pivot ||= this.lining.lit;
    this.did({ resize: { by, x, z } }, `The room is ${Math.abs((by - 1) * 100).toFixed(1)}% ${by > 1 ? 'bigger' : 'smaller'}.`);
  }
  /** Moves a wall sideways, or the ceiling up and down, along with the finger. */
  dragLine(g, from, to) {
    const s = this.survey, r = s.active;
    if (g.wall) {
      const at = this.floorAt(to), by = at && (at.x - g.start.x) * g.nx + (at.z - g.start.z) * g.nz;
      if (!at) return;
      this.putBack(g.before);
      if (s.slideWall(r, g.wall, by)) g.by = by; else s.slideWall(r, g.wall, g.by); // It stays at the last place where it fit.
      s.placeOpenings(r);
      return;
    }
    // How high the finger points on the upright plane through this wall.
    const high = at => { const dir = C.direction(this.lens.matrix, this.lens.projection, ...at), t = ((g.a.x - this.camera.x) * g.nx + (g.a.z - this.camera.z) * g.nz) / (dir.x * g.nx + dir.z * g.nz); return t > 0 && t < 50 ? this.camera.y + t * dir.y - s.floorY : null; }, h = high(to);
    g.start ??= high(from);
    if (h === null || g.start === null) return;
    r.heights = [Math.min(7, Math.max(0.4, g.high + h - g.start))];
  }
  /** Lets go of what was dragged. */
  drop() {
    const { c, before, wall, top, by, heights, outline, was } = this.grab;
    this.grab = null;
    if (outline) {
      const size = was === this.stretched ? null : [was, this.stretched];
      if (this.dial && Math.abs(this.dial.to - this.dial.from) > 0.002) { this.resized = size; this.press('dialed'); } else { this.dial = null; if (size) this.note({ undo: () => { this.stretched = size[0]; }, redo: () => { this.stretched = size[1]; } }); }
      return;
    }
    if (wall) {
      this.putBack(before);
      if (Math.abs(by) > 0.001) this.did({ moveWall: { id: wall.id, by } }, 'Moved the wall.');
      return;
    }
    if (top) {
      const r = this.survey.active, h = r.height;
      r.heights = heights;
      if (Math.abs(h - r.height) > 0.001) this.did({ markHeight: h }, `The ceiling is now ${C.feet(h * this.scaleFactor)} high.`);
      return;
    }
    if (!c) return;
    const to = { id: c.id, x: c.x, z: c.z };
    this.putBack(before); // The survey moves it, so that Undo and a saved record know about it.
    this.moveCorner(to);
  }
  /** Tapping a spot on the floor puts the green circle there. */
  tapped(at) {
    if (this.choosing || this.blind || this.flooring) return;
    if (this.aligning) { this.alignTo(at); return; }
    if (this.lining) { if (this.ray && !this.moving) this.lineTap(at); return; }
    // A dot is easy to miss with a finger, so anything within about 9 mm of it counts.
    const near = !this.trace && !this.waiting && !this.steady && !this.moving && !this.tracing && this.survey && this.ray ? this.dotAt(at) : null;
    const circle = near && this.markerAt, own = circle && !this.picked ? Math.hypot((circle[0] - at[0]) * innerWidth, (circle[1] - at[1]) * innerHeight) : Infinity;
    if (near?.d < 34 && !(own < near.d)) { if (near.c.id !== this.picked?.id) this.pick(near.c); navigator.vibrate?.(20); return; }
    if (this.picked) return;
    if (!this.marking && this.pointOut?.(at)) return;
    const p = this.marking && this.floorAt(at);
    if (this.marking && this.marker?.touched) return; // It only moves by dragging and arrows once it has been placed, so a stray tap does nothing.
    if (p) { this.keepCircle(); this.setMarker(p); }
    else if (this.plan?.mark === 'height' && !this.lineUnder(at)?.wall) return; // Here only a tap right on the line of a side counts.
    else if (!this.marking && !this.trace && this.ray && this.survey && !this.waiting && !this.steady && !this.moving) {
      // Tapping a side that is already there asks what it is.
      const hit = this.survey.onWall(this.survey.active, this.camera, C.direction(this.lens.matrix, this.lens.projection, ...at));
      if (!hit || hit.y < this.survey.floorY - 0.3 || hit.y > this.survey.floorY + 3) return;
      this.choosing = { corner: hit.from.id };
    } else return;
    navigator.vibrate?.(20);
  }
  /** Another wall was tapped: it moves onto the line of the first one. */
  alignTo(at) {
    const s = this.survey, r = s.active, a = r.corner(this.aligning), low = this.lineUnder(at)?.wall, hit = low || this.ray && s.onWall(r, this.camera, C.direction(this.lens.matrix, this.lens.projection, ...at))?.from;
    if (!a) { this.aligning = null; return; }
    if (!hit) { this.toast('Tap on a wall, or on its line at the floor.'); return; }
    if (hit === a) { this.toast('That is the blue wall itself. Tap the other one.'); return; }
    const by = s.offLine(r, hit.id, a.id);
    if (by === null) { this.toast('Those two walls are not parallel, so they cannot be on one line.'); return; }
    this.did({ align: { id: hit.id, to: a.id } }, () => Math.abs(s.active.corner(a.id) && s.active.corner(hit.id) ? s.offLine(s.active, hit.id, a.id) ?? 0 : 0) > 0.01 ? 'There is no room to move that wall. Undo takes it back.' : `Lined up. The wall moved ${C.feet(Math.abs(by) * this.scaleFactor)}.`);
    navigator.vibrate?.(30);
  }
  /** Says what a side of the room is: the one being marked, or one that is already there. */
  chooseSide(type) {
    const { corner } = this.choosing;
    this.choosing = null;
    if (corner) { this.survey.decide({ kind: { id: corner, type } }); this.replan(); this.save(this.result()); return; }
    this.side = type; this.sidePicked = this.plan;
    if (!this.hand && !this.marker?.touched && !this.marker?.sure) this.marker = this.survey.guessNext(this.plan.corner, null, type);
  }
  /** What to record for the side being marked, or null to leave it open. */
  get chosenSide() { return this.marking && this.plan.mark === 'next' && (this.sidePicked === this.plan || this.side !== 'wall') ? this.side : null; }
  /** Where the green circle is on the screen, from 0 to 1, or null when it is out of view. */
  get markerAt() {
    if (this.picked) return this.project(this.survey.active.corner(this.picked.id));
    const high = this.plan?.mark === 'height', g = high ? this.survey.active.corner(this.plan.corner) : this.marking && this.marker;
    return g ? this.project(g, high ? this.tall : 0) : null;
  }
  /** Whether any of the ceiling line that is being set is on the screen. */
  get ceilingShows() {
    if (this.plan?.mark !== 'height') return false;
    if (this.markerAt) return true;
    for (const [a, b] of this.survey.active.walls()) if (!isOpen(a.side)) for (let k = 0; k <= 12; k++) if (this.project({ x: a.x + (b.x - a.x) * k / 12, z: a.z + (b.z - a.z) * k / 12 }, this.tall)) return true;
    return false;
  }
  get marking() { return !this.tracing && !this.waiting && !this.steady && ['next', 'first'].includes(this.plan?.mark); }

  /** Keeps a guess of where the next corner is. What the on-phone model sees near the cross beats working it out. */
  guess(view, aspect, time) {
    if (!this.marking) { if (!this.grab && !this.steady) this.marker = null; return; }
    const p = this.plan, s = this.survey;
    if (p.begin) { if (this.guessed !== p) { this.guessed = p; this.marker = null; this.side = 'wall'; } return; } // The person aims.
    if (this.guessed !== p) {
      this.guessed = p; this.marker = null; this.hopes = []; this.side = s.sideOf(p.corner);
      const g = p.mark === 'next' && s.guessNext(p.corner, this.hand ? null : p.join?.[1], this.side);
      if (g) this.marker = { ...g, sure: !this.hand && !!p.join };
    }
    if (this.marker?.touched || this.marker?.sure || this.grab || this.side !== 'wall' || !this.eye.idle || time - this.lastLook < 400) return; // The on-phone model only knows walls.
    this.lastLook = time;
    const lens = { matrix: view.transform.matrix.slice(), projection: view.projectionMatrix.slice() }, camera = { ...this.camera }, ray = this.ray, from = s.active.corner(p.corner);
    this.eye.look(view, aspect, FLOOR, this.ray.dir.y, spots => {
      if (this.plan !== p || this.side !== 'wall' || this.marker?.touched || this.grab || !this.marking) return;
      const here = spots.map(q => C.hitHorizontal({ origin: camera, dir: C.direction(lens.matrix, lens.projection, q.x, q.y) }, s.floorY, 7))
        .filter(q => q && !s.active.corners.some(c => flat(c, q) < 0.15) && this.fits(from, q, camera)).map(q => ({ x: q.x, z: q.z, off: C.angleTo(ray, q) })).sort((a, b) => a.off - b.off);
      // Only a corner that two looks agree on moves the circle, so it does not jump about.
      const best = here.find(q => this.hopes.some(h => flat(h, q) < 0.15));
      this.hopes = here;
      const seen = this.marker?.seen && C.angleTo(ray, { x: this.marker.x, y: s.floorY, z: this.marker.z }) < 25;
      if (best && (!seen || flat(best, this.marker) < 0.15)) this.marker = { x: best.x, z: best.z, seen: true };
    });
  }
  /** Whether a corner could be the right end of the wall that starts at from: in the right direction, when that is known, and facing the phone. */
  fits(from, q, camera) {
    if (!from) return true;
    const way = Math.atan2(q.x - from.x, from.z - q.z), off = from.rightWay === null ? 0 : Math.abs(Math.atan2(Math.sin(way - from.rightWay), Math.cos(way - from.rightWay)));
    return off < 0.5 && (q.x - from.x) * (camera.z - from.z) - (q.z - from.z) * (camera.x - from.x) > 0;
  }

  /** Turns the outline to fit the real room. The outline and every picture keep their positions, and the space they are measured in turns. */
  applyTurn() {
    let pull = null;
    for (const k of this.moves.splice(0)) {
      if (k.ratio) { this.pinch(k); continue; }
      if (k.end && this.sizing) { this.sized(); continue; }
      if (this.lining && k.from) { pull = { from: pull?.from || k.from, to: k.to }; continue; }
      if (this.lining && k.end && this.grab) { this.lining.pivot ||= this.grab.c.id; this.grab = null; continue; }
      if (k.end) { if (this.grab) this.drop(); if (this.moving) { const { from } = this.moving; this.moving = null; if (!this.lining) this.noteTurn(from); if (this.survey) this.replan(); } }
      else if (k.from) this.drag(k);
      else if (this.moving) {
        const { x, z } = this.moving, c = Math.cos(k.angle), s = Math.sin(k.angle);
        this.space = this.space.getOffsetReferenceSpace(new XRRigidTransform({ x: x - c * x + s * z, y: 0, z: z - s * x - c * z }, { x: 0, y: -Math.sin(k.angle / 2), z: 0, w: Math.cos(k.angle / 2) }));
      }
    }
    // What the last frame saw only fits the space of that frame, so the room moves once per frame.
    if (pull && this.lining && this.ray) this.lineDrag(pull.from, pull.to);
  }

  /** At the first corner of a drawing: the phone's depth around the cross may tell how far away the line is where the walls meet. */
  readCorner(f, view, time) {
    if (!this.plan?.begin) { this.deep = []; this.seam = null; this.hidden = false; return; }
    this.deep = this.deep.filter(k => time - k.time < 1500); this.ahead = null;
    if (this.noDepth || !f.getDepthInformation) return;
    let depth; try { depth = f.getDepthInformation(view); } catch { this.noDepth = true; return; }
    if (!depth) return;
    const spot = (x, y) => { const d = depth.getDepthInMeters(x, y); return d > 0.3 && d < 8 ? C.transform(view.transform.matrix, C.unproject(view.projectionMatrix, x, y, d)) : null; };
    this.ahead = spot(0.5, 0.5);
    if (time - (this.deep.at(-1)?.time ?? 0) < 120) return;
    const side = list => list.flatMap(x => [0.25, 0.35, 0.45, 0.55].map(y => spot(x, y))).filter(p => p && p.y > this.survey.floorY + 0.15), look = { eye: { ...this.camera }, way: Math.atan2(this.ray.dir.x, -this.ray.dir.z) }, { corners, start = 0 } = this.survey.active.drawing, n = corners.length, [p, c, q] = [n - 1, 0, 1].map(k => corners[(start + k) % n]);
    const at = cornerAhead(side([0.08, 0.16, 0.24, 0.32, 0.4]), side([0.6, 0.68, 0.76, 0.84, 0.92]), look, (c[0] - p[0]) * (q[1] - c[1]) - (c[1] - p[1]) * (q[0] - c[0]) < 0);
    this.deep.push({ time, at });
  }
  /** Where the phone's depth puts the corner ahead and how its walls run, when it has said the same for a while, or null. */
  cornerDeep() {
    const deep = this.deep || [], seen = deep.map(k => k.at).filter(Boolean), mid = seen[seen.length >> 1]; if (seen.length < 4 || seen.length <= 0.6 * deep.length || !seen.every(k => flat(k, mid) < 0.15)) return null;
    return { x: seen.reduce((s, k) => s + k.x, 0) / seen.length, z: seen.reduce((s, k) => s + k.z, 0) / seen.length, leftWay: mid.leftWay, rightWay: mid.rightWay };
  }
  /** At the first corner of a drawing: the corner that was placed before and has the cross on its line, or null. */
  get onLine() { return this.plan?.begin && !this.marker && !this.seam && this.survey?.active.corners.length ? this.lineAt(36) : null; }
  /** Whether the cross is on the line where two walls meet instead of on the floor: too high for the floor, or on something in front of it. */
  get upright() {
    if (!this.plan?.begin || this.marker || !this.survey || !this.ray) return false;
    if (this.seam || this.hidden) return true;
    const y = this.survey.floorY, floor = C.hitHorizontal(this.ray, y, 7);
    return !floor || this.hit != null && this.hit > y + 0.25 || !!this.ahead && this.ahead.y > y + 0.25;
  }
  /** Places the first corner from where its walls meet. Returns what is wrong, '' when another look is needed, or null. */
  markUpright(ray, eye) {
    if (Math.hypot(ray.dir.x, ray.dir.z) < 0.3) return 'Put the cross on the line where the two walls meet.';
    const look = { eye: { ...eye }, way: Math.atan2(ray.dir.x, -ray.dir.z) }, deep = this.seam ? null : this.cornerDeep(); let at = deep;
    const by = at ? 'depth' : 'sights';
    if (!at && this.seam) { at = crossing(this.seam, look); if (at.why === 'close') return 'That is too close to where you stood before. Take one or two more steps to the side, then aim at the same line.'; }
    if (!at || at.why) {
      const again = !!at; this.seam = { ...look, away: this.ahead && flat(this.ahead, eye) > 0.6 ? flat(this.ahead, eye) : 2.5 };
      this.toast(again ? 'Those two looks do not meet, so I start again from this one. Step to the side and aim at the same line.' : 'Got the first look. Now take two steps to the side and aim at the same line.'); return '';
    }
    this.survey.decide({ mark: { ...at, eye: { ...eye } }, from: null, begin: true, rough: true }); this.seam = null; this.hidden = false; this.beganBy = by;
    return null;
  }

  readFloor(f) {
    const m = f.getHitTestResults(this.hits)[0]?.getPose(this.space)?.transform.matrix;
    this.hit = m ? m[13] : null;
    const now = performance.now(); this.under = (this.under || []).filter(k => now - k.time < 900); if (m && m[5] > 0.95 && m[13] < this.camera.y - 0.8) this.under.push({ time: now, y: m[13] + this.slid });
    if (this.survey?.photos.length < 3 && !this.flooring && this.measured !== null) this.early = this.measured - this.survey.floorY;
    // Nothing in a room is under its floor. When the phone keeps measuring it lower, in different places, the floor was taken from something else.
    const y0 = this.survey?.floorY, deep = m && !this.trace && !this.warned && !this.flooring && this.measured; if (deep && deep < y0 - 0.06 && deep > y0 - DEEP) { const at = { x: m[12], z: m[14] }, l = this.lower ||= []; if (l.every(k => flat(k, at) > 0.6)) l.push(at); if (l.length > 2) { this.warned = true; this.toast(`The real floor looks about ${Math.round((y0 - deep) * 39.37)} inches lower than my lines. Tap the floor button at the right to move it.`); } }
    if (this.survey || !m) return;
    if (m[5] > 0.95 && m[13] < this.camera.y - 1) this.floor.add(m[13]);
    const y = this.floor.get();
    if (!Number.isNaN(y)) this.opened(y);
  }
  /** Opens the drawing page in the middle of a scan. */
  drawRoom() {
    const r = this.survey.active;
    this.openSketch({ drawing: r.drawing || this.drawing, done: d => this.actions.push(() => { this.survey.decide({ sketch: d }); this.replan(); this.save(this.result()); this.toast(r.outline() ? 'The room is closed from your drawing. Dashed corners are a guess: look at them, or drag them.' : 'Got it. Now show me its green corner.'); }) });
  }
  opened(y) { if (this.again) this.restart(y); else this.begun(y); }
  begun(y) { this.survey = new Survey(y); this.survey.square = this.survey.squareStart = this.saved.square; if (this.drawing) this.survey.decide({ sketch: this.drawing }); this.replan(); }
  get square() { return this.survey?.square ?? this.saved.square; }
  /** Turns right angles on or off. */
  toggleSquare() {
    const on = this.saved.square = !this.square, s = this.survey;
    if (!s) return;
    const list = s.rooms.flatMap(r => r.corners.map(c => ({ r, c }))), before = list.map(({ r, c }) => ({ r: r.id, c: c.id, x: c.x, z: c.z })), corner = b => s.rooms.find(r => r.id === b.r)?.corner(b.c);
    s.decide({ square: on });
    if (!on) this.toast('Right angles are off. Corners move freely.');
    else if (list.length < 3) this.toast('Right angles are on. Corners snap to them.');
    else if (!list.some(({ r, c }) => s.isSquare(r, c))) this.toast('Right angles are on, but no corner here is close enough to one, so nothing changed.');
    else {
      const to = Math.max(...before.map(b => flat(b, corner(b) || b))), odd = s.fitSquare()?.odd || 0;
      this.toast(`Right angles are on and marked with a small square. No corner moved more than ${(to * this.scaleFactor * 39.37).toFixed(1)} inches.${odd ? ` ${odd} wall${odd > 1 ? 's run' : ' runs'} diagonally across the floor plan and stay${odd > 1 ? '' : 's'} that way. A corner may be missing there.` : ''}`);
    }
    if (!this.marking) this.replan();
    this.save(this.result());
  }

  /** Picks a corner that is already placed, to move it. */
  pick(c) { this.commitPick(); this.picked = { id: c.id, before: this.places() }; }
  places() { return this.survey.active.corners.map(c => ({ c, x: c.x, z: c.z })); }
  /** Puts corners where they were. */
  putBack(before) { for (const { c, x, z } of before) Object.assign(c, { x, z }); }
  movePicked(at) { const c = this.survey.active.corner(this.picked.id); this.putBack(this.picked.before); this.survey.slide(this.survey.active, c, at); this.survey.placeOpenings(this.survey.active); }
  /** Records where the picked corner ended up, as one step that Undo can take back. */
  commitPick() {
    if (!this.picked) return;
    const { id, before } = this.picked, { x, z } = this.survey.active.corner(id), was = before.find(k => k.c.id === id);
    this.picked = this.grab = null;
    if (flat(was, { x, z }) < 0.001) return;
    this.putBack(before);
    this.moveCorner({ id, x, z, eye: { ...this.camera } });
  }
  moveCorner(to) {
    const n = this.survey.active.corners.length;
    this.did({ move: to }, () => this.survey.active.corners.length < n ? 'Joined those two corners into one.' : 'Moved the corner.');
  }
  /** Records a change made by dragging. */
  did(what, say) { this.survey.decide(what); this.toast(typeof say === 'function' ? say() : say); this.replan(); this.save(this.result()); }

  /*
   * Undo and Redo. What happened is a list of steps, oldest first. A step is a photo or decision that the survey holds,
   * or something else with its own undo and redo. The survey adds to its log by itself, so sync catches up with it.
   */
  sync() {
    let n = this.history.filter(h => h.log).length;
    for (; n < (this.survey?.log.length || 0); n++) { this.history.push({ log: true }); this.redone = []; }
  }
  note(step) { this.sync(); this.history.push(step); this.redone = []; }
  noteTurn(from) { const to = this.space; if (from !== to) this.note({ undo: () => { this.space = from; }, redo: () => { this.space = to; } }); }
  undoStep() {
    this.sync();
    const h = this.history.pop();
    if (!h) return;
    // A step that says false, such as a picture Claude had not answered yet, cannot come back.
    if (h.size) this.stretched = h.size[0];
    if (h.log) h.entry = this.survey.undo(); else if (h.undo() === false) return;
    this.redone.push(h);
    this.stepped(h);
  }
  redoStep() {
    this.sync();
    const h = !this.unfinished && this.redone.pop();
    if (!h) return;
    if (h.size) this.stretched = h.size[1];
    if (h.log) this.survey.apply(h.entry); else h.redo();
    this.history.push(h);
    this.stepped(h);
  }
  stepped(h) { if (h.log) this.replan(); else this.replanAfterMove(); if (this.survey) this.save(this.result()); }
  /** Whether something is open that Undo would close first. */
  get unfinished() { return !!(this.flooring || this.seam || this.hidden || this.aligning || this.off || this.query || this.lining || this.picked || this.putting || this.choosing || this.tracing || this.waiting || this.problem || this.steady || this.moving || this.sizing || this.reading.length); }
  replan() {
    this.plan = this.survey.plan(this.camera, this.lens);
    // The phone and the pictures each say how high the floor is. When they clearly differ, the person decides.
    if (!this.warned && !this.flooring && this.survey.photos.length > 5 && this.askew !== null) { const off = this.askew; this.warned = true; this.toast(`My pictures put the floor about ${Math.round(Math.abs(off) * 39.37)} inches ${off < 0 ? 'lower' : 'higher'} than my lines. Tap the button with the two arrows to compare.`); }
  }
  /** Remembers the aim from when a finger landed, because tapping nudges the phone. */
  touched() { this.touch = this.ray && { ray: this.ray, camera: { ...this.camera }, marker: this.marker && { ...this.marker }, tall: this.tall, line: this.onLine }; }
  /** Marks the corner or ceiling under the cross. Returns what is wrong, or null. */
  mark() {
    const s = this.survey, p = this.plan, { ray, camera } = this.touch || { ray: this.ray, camera: { ...this.camera } }, c = s.active.corner(p.corner);
    // On a corner line that is there already, the drawing begins at that corner.
    const line = this.touch ? this.touch.line : this.onLine; if (line) { const { x, z } = line; s.decide({ anchor: { x, z } }); this.seam = null; this.hidden = false; this.beganBy = 'line'; return null; }
    if (this.upright) return this.markUpright(ray, camera);
    if (p.mark === 'height') {
      const h = this.blind ? this.heightAt(ray.dir, camera) : !this.tallSet && this.touch ? this.touch.tall : this.tall;
      if (!(h > 0.4 && h < 8)) return 'Tilt further up, to where the walls meet the ceiling.';
      s.decide({ markHeight: h });
      this.heightFrom = this.blind ? 'tilt' : 'circle';
      return null;
    }
    const at = this.marker?.free && this.touch?.marker || this.marker || C.hitHorizontal(ray, s.floorY, 12);
    if (!at) return 'Point at the floor, right at the corner.';
    if (c && flat(at, c) < 0.03) return 'That is the yellow corner. Mark the one after it.';
    const deep = p.begin && this.cornerDeep?.(); s.decide({ mark: { x: at.x, z: at.z, eye: camera, ...(deep && flat(deep, at) < 0.4 ? { leftWay: deep.leftWay, rightWay: deep.rightWay } : {}) }, ...(p.begin ? { begin: true } : {}), from: p.mark === 'next' ? p.corner : null, side: this.chosenSide, picked: this.sidePicked === p, ...this.learned?.(at) });
    return null;
  }

  /** Waits until the phone is still, so that the picture is sharp, but no longer than two seconds. */
  settle(time, view, aspect, before) {
    const s = this.steady, moved = before ? C.angleTo(this.ray, C.along({ origin: this.ray.origin, dir: before.dir }, 1)) : 9;
    s.since ||= time;
    s.still = moved < 0.4 ? s.still + 1 : 0;
    if ((s.still < 6 && time - s.since < 2000) || (this.eye.status === 'ready' && !this.eye.idle && time - s.since < 3000)) return;
    this.steady = null;
    const shot = this.eye.capture(view, aspect);
    if (!shot) { this.problem = { message: this.trace ? 'This phone is not sharing its camera picture. You can still mark doors and windows yourself.' : 'This phone is not sharing its camera picture, so Photos cannot work. Finish, then choose Trace.', fix: 'camera' }; return; }
    const photo = { camera: { ...this.camera }, matrix: view.transform.matrix.slice(), projection: view.projectionMatrix.slice(), view: view.transform.inverse.matrix.slice() };
    const spots = new Promise(done => {
      if (!this.eye.idle) return done({});
      this.eye.look(view, aspect, [FLOOR, CEILING], this.ray.dir.y, ([floor, ceiling]) => done({ floor, ceiling }));
      setTimeout(() => done({}), 5000);
    });
    navigator.vibrate?.(40);
    this.last = { ...shot, photo, spots, flip: this.eye.flip };
    if (this.trace) this.sendAlong(this.last); else this.send();
  }

  /** Asks Claude about a picture, and once more when it turns out to be upside down. */
  async ask(shot, what, stop) {
    const ask = async () => this.claude.describe({ image: await jpeg(shot), width: shot.width, height: shot.height, ...what }, stop.signal);
    let seen = await ask();
    if (seen.upside_down && !stop.signal.aborted) {
      // The camera picture arrived the wrong way up. Turn this one over, and all later ones.
      this.eye.flip = !shot.flip; shot.spots = {};
      turnOver(shot);
      seen = await ask();
    }
    return { seen, spots: await shot.spots };
  }
  /** Sends a picture of a traced room and carries on, so the next one can be taken right away. */
  async sendAlong(shot) {
    const item = { shot, stop: new AbortController() };
    this.last = null; this.problem = null; this.leaving = false; this.sent++; this.reading.push(item);
    try {
      const answer = await this.ask(shot, { known: this.survey.known(shot.photo), details: true }, item.stop);
      if (!item.stop.signal.aborted) this.answers.push({ item, ...answer });
    } catch (e) {
      if (item.stop.signal.aborted) return;
      this.reading = this.reading.filter(k => k !== item);
      this.unsent.push(shot); this.problem = { message: e.message, fix: e.fix || 'resend' };
    }
  }
  /** Adds what came back to the room, but not in the middle of marking or moving something. */
  takeAnswers() {
    if (this.tracing || this.moving) return;
    for (const { item, seen, spots } of this.answers.splice(0)) {
      if (item.stop.signal.aborted) continue;
      this.reading = this.reading.filter(k => k !== item);
      const s = this.survey, whole = () => s.active.openings.filter(o => o.mid), before = whole().map(o => o.id), asked = s.waiting.length;
      s.addPhoto(item.shot.photo, seen, spots);
      const fresh = s.waiting.length - asked, more = whole().filter(o => !before.includes(o.id)).map(o => typeName(o.type));
      this.toast([more.length && `Added: ${more.join(', ')}.`, fresh > 0 && `${fresh} more to check.`].filter(Boolean).join(' ') || 'Nothing new in that picture.');
      navigator.vibrate?.([40, 60, 40]);
      this.replan(); this.save(this.result());
    }
  }
  async send() {
    const shot = this.last, stop = new AbortController();
    this.waiting = { since: performance.now(), stop }; this.problem = null; this.sent++;
    try {
      const { seen, spots } = await this.ask(shot, { known: this.survey.known(shot.photo) }, stop);
      if (stop.signal.aborted) return;
      const corners = count(this.survey);
      this.survey.addPhoto(shot.photo, seen, spots);
      this.last = null;
      const more = count(this.survey) - corners;
      this.toast(more > 0 ? `Added ${more} corner${more > 1 ? 's' : ''}.` : seen.corners.length ? 'No new corner in that one. It still helps.' : seen.lines?.length ? 'I see the corner, but not its floor.' : 'Claude saw no corner in that picture.');
      navigator.vibrate?.([40, 60, 40]);
      this.replan();
      this.save(this.result());
    } catch (e) {
      if (!stop.signal.aborted) this.problem = { message: e.message, fix: e.fix || 'resend' };
    } finally { if (this.waiting?.stop === stop) this.waiting = null; }
  }

  /** Where the cross meets what is being marked, or null. Ceiling corners come with the corner's id. */
  spot({ ray, camera } = this) {
    const s = this.survey, r = s.active, { type, points } = this.tracing;
    if (isStairs(type)) return C.hitHorizontal(ray, s.floorY, 9);
    if (type === 'half wall' && points.length < 2) { const p = C.hitHorizontal(ray, s.floorY, 9); return p && { ...halfWallEnd(r, p, points[0]), h: 0 }; }
    if (type === 'half wall' && points.length === 3) { const p = C.hitHorizontal(ray, s.floorY + points[2].h, 6); return p && { x: p.x, z: p.z, h: points[2].h }; }
    if (type === 'half wall' || type === 'ceiling at a corner') {
      const all = type === 'half wall' ? [points[1]] : r.corners;
      return all.map(c => ({ ...C.heightAtVertical(ray, c.x, c.z, s.floorY), x: c.x, z: c.z, corner: c.id })).filter(h => Math.abs(h.side) < Math.max(0.3, h.distance * 0.15)).map(h => ({ ...h, h: h.height })).sort((a, b) => Math.abs(a.side) / a.distance - Math.abs(b.side) / b.distance)[0] || null;
    }
    const p = s.onWall(r, camera, ray.dir);
    return p && { ...p, h: p.y - s.floorY, corner: p.from.id };
  }
  /** Marks one point of what is being marked by hand, and adds it once it is complete. Returns what is wrong, or null. */
  point(p = this.spot(this.touch || this)) {
    const s = this.survey, r = s.active, t = this.tracing, { type, group, points: [first, second, top] } = t;
    if (!p) return isStairs(type) ? 'Point at the floor, where the stairs begin.' : type === 'ceiling at a corner' ? 'Point straight above one of the corners you traced.' : type === 'half wall' ? top ? 'The top is out of view from here. Hold the phone higher, or use the standard thickness.' : second ? 'Point straight above the end you just marked.' : 'Point at the floor, at the end of the half wall.' : 'Point at one of the walls.';
    const place = q => ({ x: q.x, z: q.z, h: q.h, corner: q.corner }), more = () => { t.points.push(p); return null; };
    if (group === 'fixture') {
      if (p.h < 0.03 || p.h > 3.5) return 'That is not on the wall. Point at the middle of it.';
      s.decide({ add: { kind: 'fixture', type, at: place(p) } });
      t.done = (t.done || 0) + 1;
      this.problem = null; this.replan(); this.save(this.result());
      return null;
    }
    if (type === 'knee wall' || type === 'ceiling at a corner') {
      if (!(p.h > 0.3 && p.h < 8)) return p.h < 1 ? 'That is too low. Point at where the wall meets the ceiling.' : 'That is too high. Point at where the wall meets the ceiling.';
      s.decide({ add: { kind: 'ceiling', tops: Object.fromEntries((type === 'knee wall' ? [p.corner, r.corner(p.corner).next] : [p.corner]).map(id => [id, p.h])) } });
    } else if (type === 'ceiling ridge or fold') {
      if (!(p.h > 1 && p.h < 8)) return 'Point higher, at where the ridge or fold meets the wall.';
      if (!first) return more();
      if (flat(first, p) < 0.5) return 'That is the same end. Point at the other one.';
      s.decide({ add: { kind: 'fold', a: place(first), b: place(p) } });
    } else if (type === 'half wall') {
      if (!first) return more();
      if (!second) return flat(first, p) < 0.3 ? 'That is less than a foot long. Point at the other end.' : more();
      if (top) {
        const thick = thickness({ a: first, b: second }, p);
        if (Math.abs(thick) < 0.04) return 'That is the same edge. Point at the far edge of the top.';
        if (Math.abs(thick) > 0.7) return 'That is more than 2 feet thick. Point at the far edge of the top.';
        return this.addHalfWall(thick, true);
      }
      if (!(p.h > 0.3 && p.h < 2.4)) return p.h < 1 ? 'That is too low. Point at its top edge.' : 'That is too high for a half wall. Point at its top edge.';
      return more();
    } else {
      const stairs = isStairs(type);
      if (!first) return more();
      if (flat(first, p) < 0.3) return 'That is less than a foot wide. Point at the other side.';
      if (!stairs && first.from !== p.from) return 'Both points must be on the same wall.';
      const [low, high] = this.span(first, p);
      if (!stairs && high - low < 0.3) return 'That is less than a foot tall. Point at the top corner.';
      s.decide({ opening: { type, a: { x: first.x, z: first.z }, b: { x: p.x, z: p.z }, low, high } });
    }
    return this.added();
  }
  added() {
    this.toast(`Added the ${typeName(this.tracing.type)}.`);
    this.tracing = null; this.problem = null;
    this.replan(); this.save(this.result());
    return null;
  }
  addHalfWall(thick, marked) {
    const [a, b, top] = this.tracing.points, at = p => ({ x: p.x, z: p.z });
    this.survey.decide({ add: { kind: 'half wall', a: at(a), b: at(b), high: top.h, thick, marked } });
    return this.added();
  }
  /** How high above the floor a door or window starts and ends, from two of its corners. */
  span(p, q) { const y = this.survey.floorY; return [this.tracing.type === 'window' ? Math.min(p.y, q.y) - y : 0, Math.max(p.y, q.y) - y]; }

  get scaleFactor() { return this.trace?.result().scaleFactor ?? 1; }
  /** A circle that is being placed stays where it was put. Otherwise the plan depends on where the person stands. */
  replanAfterMove() { if (!this.marking) this.replan(); }
  /** Turns the outline of the drawing around its first corner. by is the angle since the finger came down. */
  turnDial(by) {
    const r = this.survey?.active; if (!r || !this.turnView?.open && !this.dial) return null;
    if (this.dial?.room !== r.id) this.dial = { room: r.id, from: this.survey.lies(r, null, r.corner(this.turnShown?.lead)).turn, to: 0 };
    this.dial.to = this.dial.from + by; const f = this.survey.lies(r, this.dial.to, r.corner(this.turnShown?.lead)); if (f.line && !this.dial.line) navigator.vibrate?.(15); this.dial.line = f.line;
    return { degrees: (f.turn - this.dial.from) * 180 / Math.PI, line: f.line };
  }
  /**
   * A corner of the outline goes where the finger takes it, as an aid for lining it up. The corners next to the green one turn the outline and set how long their wall looks. The others
   * stretch its two directions. Nothing of this size goes into the model.
   */
  dragOutline(from, to) {
    const k = this.turnView, { spots } = this.laid, { corners, start = 0 } = k.drawing, n = corners.length;
    if (!this.grab) {
      const near = spots.map((p, i) => ({ i, p, at: this.project(p, 0) })).filter(q => q.at && !(k.first && q.i === start)).map(q => ({ ...q, d: Math.hypot((q.at[0] - from[0]) * innerWidth, (q.at[1] - from[1]) * innerHeight) })).sort((a, b) => a.d - b.d)[0], under = this.floorAt(from);
      // Close to a corner, that corner follows. From anywhere else the finger only turns the outline.
      this.grab = near?.d < 70 ? { outline: true, was: this.stretched, i: near.i, to: this.offset(near.p, from) } : { outline: true, was: this.stretched, last: under && Math.atan2(under.z - k.pin.z, under.x - k.pin.x), by: 0 };
    }
    if (!this.grab.to) {
      const at = this.floorAt(to), g = this.grab; if (!at || Math.hypot(at.x - k.pin.x, at.z - k.pin.z) < 0.15) return;
      const way = Math.atan2(at.z - k.pin.z, at.x - k.pin.x), by = way - (g.last ?? way); g.last = way; g.by += Math.atan2(Math.sin(by), Math.cos(by)); this.turnDial(g.by); return;
    }
    const at = this.floorAt(this.grab.to(to)), { i } = this.grab, c = corners[i], base = this.laid.from, d = [c[0] - base[0], c[1] - base[1]], keep = v => Math.min(20, Math.max(0.3, v)); if (!at) return;
    const size = [...this.laid.scale], dx = at.x - k.pin.x, dz = at.z - k.pin.z, flatTo = [0, 1].findIndex(a => Math.abs(d[1 - a]) < 0.02 && Math.abs(d[a]) > 0.02);
    if (k.first && flatTo >= 0 && [(start + 1) % n, (start + n - 1) % n].includes(i)) {
      const r = this.survey.active; if (Math.hypot(dx, dz) < 0.2) return;
      this.dial ||= { room: r.id, from: k.turn, to: k.turn }; this.turnDial(Math.atan2(dz, dx) - Math.atan2(d[1], d[0]) - this.dial.from);
      size[flatTo] = keep(Math.hypot(dx, dz) / Math.abs(d[flatTo]));
    } else { const cos = Math.cos(k.turn), sin = Math.sin(k.turn), own = [dx * cos + dz * sin, dz * cos - dx * sin]; for (const a of [0, 1]) if (Math.abs(d[a]) > 0.02) size[a] = keep(own[a] / d[a]); }
    this.stretched = { drawing: k.drawing, scale: size };
  }
  /** Runs a button in the next frame. */
  press(action) {
    this.actions.push(() => {
      const now = this.now;
      if (!['back', 'redo', 'lineUp', 'square', 'turnDrawing', 'turnFine', 'dialed', 'turnReset', 'floor'].includes(action) && ![now?.main, ...(now?.alts || [])].some(b => b?.action === action)) return;
      const p = this.plan;
      if ((action === 'take' || action === 'resend') && !this.claude.key) this.askKey();
      else if (action === 'take') { this.problem = this.last = null; this.unsent = []; this.checking = false; this.steady = { still: 0, since: 0 }; }
      else if (action === 'resend') { if (this.trace) for (const shot of this.unsent.splice(0)) this.sendAlong(shot); else this.send(); }
      else if (action === 'check') this.checking = true;
      else if (action === 'later') this.checking = false;
      else if (action === 'finish' && this.trace && !this.leaving && !this.problem && (this.reading.length || this.survey.waiting.length)) {
        if (this.reading.length) { this.leaving = true; this.toast('Claude is still looking at your last pictures. Wait a moment, or tap Done again to leave without them.'); }
        else { this.checking = true; this.toast('Check these first. Finish early leaves them out.'); }
      }
      else if (action === 'stop') { this.waiting?.stop.abort(); this.waiting = null; this.last = null; }
      else if (action === 'finish') this.finished();
      else if (action === 'useFloor') { if (this.hit === null) this.toast('Nothing found there yet. Move slowly and try again.'); else this.opened(this.hit); }
      else if (action === 'byHand') this.plan = { ...p, mark: p.corner ? 'next' : 'first', stand: null, aim: null, text: p.corner ? '' : 'Where is a corner of this room?' };
      else if (action === 'mark') {
        const problem = this.mark();
        if (problem) this.toast(problem); else if (problem === null) { this.replan(); this.save(this.result()); }
      }
      else if (action === 'chooseSide') this.choosing = { corner: null };
      else if (action === 'keepSide') this.choosing = null;
      else if (action === 'align') { this.aligning = this.choosing.corner; this.choosing = null; }
      else if (action === 'alignOff') this.aligning = null;
      else if (action.startsWith('side:')) this.chooseSide(action.slice(5));
      else if (action === 'floor') { if (this.flooring) this.back(); else this.startFloor(); }
      else if (action === 'floorDone' || action === 'floorCancel') this.endFloor(action === 'floorDone');
      else if (action.startsWith('floor:')) { const to = action.slice(6), { mode, by } = this.flooring; if (mode === 'ceiling' || to === 'ceiling') { this.endFloor(true); this.startFloor(to); } else { this.endFloor(false); this.startFloor(to); if (this.flooring) this.moveFloor(by); } }
      else if (action === 'floorHere') { if (this.floorGoal !== null) this.moveFloor(this.floorGoal); else this.toast('Put the cross on bare floor and hold still for a second.'); }
      else if (action === 'lineUp') { if (this.lining) this.back(); else if (this.ray && !this.blind && this.survey?.active.corners.length && !this.waiting && !this.steady && !this.busyReading()) this.startLining(); }
      else if (action === 'square') this.toggleSquare?.();
      else if (action === 'pickDone') this.commitPick();
      else if (action === 'pickBack') this.back();
      else if (action === 'lineCross') { const q = C.hitHorizontal(this.ray, this.survey.floorY, 9); if (q) { this.bring(q); this.lining.pivot ||= this.lining.lit; } }
      else if (action === 'lineNext') { const l = this.lining, all = this.survey.active.corners, i = all.findIndex(c => c.id === l.lit); l.lit = all[(i + 1) % all.length].id; }
      else if (action === 'linePick') { const l = this.lining, all = this.survey.active.corners.filter(c => c.id !== l.pivot), i = all.findIndex(c => c.id === l.lit); l.lit = all[(i + 1) % all.length].id; l.turned = false; }
      else if (action === 'lineFar') { const l = this.lining, r = this.survey.active, p = r.corner(l.pivot); l.lit = r.corners.reduce((a, b) => (b.est ? 0 : 1) * flat(b, p) > (a.est ? 0 : 1) * flat(a, p) ? b : a).id; if (l.lit === l.pivot) this.press('lineDone'); }
      else if (action === 'lineCancel') this.back();
      else if (action === 'lineDone') { const { from, again } = this.lining; this.lining = null; if (again) { if (this.walk) { this.was = null; this.track = []; this.settled(); } this.toast('Your earlier lines are back. Tap Carry on to add more.'); } else this.noteTurn(from); this.replanAfterMove(); }
      else if (action === 'typeHeight') this.askLength('Ceiling height, from floor to ceiling', real => {
        if (!(real > 0.4 && real < 8)) return 'That does not look like a ceiling height.';
        this.survey.decide({ markHeight: real / this.scaleFactor, real }); this.heightFrom = 'typed';
        this.replan(); this.save(this.result());
      });
      else if (action === 'toCross' && p.mark === 'height') { const h = this.heightAt(this.ray.dir); if (h > 0.4 && h < 7) { this.tall = h; this.tallSet = true; } else this.toast('Point at the ceiling, straight above the yellow line.'); }
      else if (this.more?.(action)) { /* Handled there. */ }
      else if (action === 'drawRoom') { this.off = null; this.drawRoom(); }
      else if (action === 'fill') { this.survey.decide({ sketch: this.drawing }); if (this.survey.active.outline()) this.replan(); else { const { fitted, hunch } = this.survey.active; this.undoStep(); this.toast(fitted ? `I need ${hunch.length > 2 ? 'more corners' : 'one more corner'} first. Your drawing tells me which way the walls go, but not how long they are.` : 'Your drawing does not fit these corners. Check that you began at its green corner and go clockwise.'); } this.save(this.result()); }
      // Agreeing with a guess settles it.
      else if (action === 'turnFine') { const f = this.survey.lies(undefined, null, this.survey.active.corner(this.turnShown?.lead)); if (f && (!f.sure || this.snapped.anchor)) { this.survey.decide({ ...this.snapped, turned: f.turn, exact: f.hand && !!this.survey.active.exact }); this.replan(); this.save(this.result()); } if (this.turnShown) Object.assign(this.turnShown, { open: false, asked: false, left: performance.now() }); }
      else if (action === 'dialed') { const d = this.dial, f = d && this.survey.lies(undefined, d.to, this.survey.active.corner(this.turnShown?.lead)); this.dial = null; if (f && d.room === this.survey.active.id && Math.abs(d.to - d.from) > 0.002) { this.survey.decide({ ...this.snapped, turned: Math.atan2(Math.sin(f.turn), Math.cos(f.turn)), exact: true }); this.sync(); if (this.resized && this.history.at(-1)) this.history.at(-1).size = this.resized; this.resized = null; if (this.turnShown) this.turnShown.open = true; this.replan(); this.save(this.result()); } }
      else if (action === 'turnReset') { this.dial = null; this.survey.decide({ rebegin: true }); this.replan(); this.save(this.result()); this.toast('Your drawing is kept. Put the cross on its green corner again. Undo brings back how it was.'); }
      else if (action === 'turnDrawing') { const f = this.survey.lies(undefined, null, this.survey.active.corner(this.turnShown?.lead)), a = f.turn + Math.PI / 2; this.survey.decide({ ...this.snapped, turned: Math.atan2(Math.sin(a), Math.cos(a)), exact: f.hand && !!this.survey.active.exact }); if (this.turnShown) this.turnShown.open = true; this.replan(); this.save(this.result()); }
      else if (action === 'floorHidden') this.hidden = !this.hidden;
      else if (action === 'noBegin') { this.survey.decide({ begin: false, looking: Math.atan2(this.ray.dir.x, -this.ray.dir.z), stood: { x: this.camera.x, z: this.camera.z } }); this.replan(); }
      else if (action === 'accept') { this.survey.decide({ accept: true }); this.replan(); this.save(this.result()); if (this.walk) this.toast('The room is closed along those lines. Undo takes it back.'); }
      else if (action === 'toCross') { const q = C.hitHorizontal(this.ray, this.survey.floorY, 9); if (q) this.setMarker(q); else this.toast('Point at the floor first.'); }
      else if (action === 'trace') this.tracing = { group: null, type: null, points: [] };
      else if (action.startsWith('group:')) this.tracing.group = action.slice(6);
      else if (action === 'hintYes' || action === 'hintNo' || action === 'hintAll') {
        const ids = this.survey.waiting.map(h => h.id);
        this.survey.decide({ hints: action === 'hintAll' ? ids : ids.slice(0, 1), yes: action !== 'hintNo' });
        if (!this.survey.waiting.length) this.checking = false;
        this.replan(); this.save(this.result());
      }
      else if (action === 'newKey') { this.problem = null; this.askKey(); }
      else if (action === 'typeTop') {
        // The cross picks the corner, wall or end. Only the height is typed, so there is no need to point at the ceiling.
        const p = this.spot(this.touch || this);
        if (p) this.askLength('Height from the floor', real => this.point({ ...p, h: real / this.trace.result().scaleFactor }));
      }
      else if (action === 'usualThick') { const [a, b] = this.tracing.points; this.addHalfWall(usualThickness({ a, b }, this.camera), false); }
      else if (action === 'untrace') this.tracing = null;
      else if (action.startsWith('trace:')) this.tracing.type = action.slice(6);
      else if (action === 'point') { const problem = this.point(); if (problem) this.toast(problem); }
      else if (action === 'back') this.back();
      else if (action === 'redo') this.redoStep();
      else {
        this.survey.decide(action === 'join' ? { join: p.join, side: this.chosenSide, picked: this.sidePicked === p } : action === 'skipWall' ? { skipWall: p.corner } : action === 'skipHeight' ? { skipHeight: true } : { skipDoor: p.door });
        this.replan(); this.save(this.result());
      }
      navigator.vibrate?.(30);
      this.publish();
    });
  }
  /** Undo: closes what is open, or takes back the last step. */
  back() {
    if (this.moving || this.sizing) return;
    this.steady = null;
    if (this.flooring) { this.endFloor(false); return; }
    if (this.seam || this.hidden) { if (this.seam) this.seam = null; else this.hidden = false; return; }
    if (this.picked) { this.putBack(this.picked.before); this.picked = this.grab = null; this.survey.placeOpenings(this.survey.active); return; }
    if (this.lining) {
      const { from, steps, again } = this.lining;
      if (again) { const l = this.lining; if (l.pivot) { l.lit = l.pivot; l.pivot = null; l.turned = false; } return; }
      this.space = from; this.lining = this.grab = null;
      while (this.survey.log.length > steps) this.undoStep(); // A pinch while lining up goes too.
      return;
    }
    if (this.aligning) { this.aligning = null; return; }
    if (this.choosing) { this.choosing = null; return; }
    if (this.tracing) { const t = this.tracing; if (t.points.length) t.points.pop(); else if (t.done) { t.done--; this.undoStep(); } else if (t.type) t.type = null; else if (t.group) t.group = null; else this.tracing = null; return; }
    if (this.putting) { if (this.putting.a) this.putting.a = null; else this.putting = null; this.marker = null; return; }
    if (this.waiting || this.problem) { this.waiting?.stop.abort(); this.waiting = this.problem = this.last = null; this.unsent = []; return; }
    if (this.reading.length) { this.reading.pop().stop.abort(); this.toast('Left that picture out.'); return; }
    if (this.marking && this.circles.plan === this.plan && this.circles.length) { this.marker = this.circles.pop(); return; }
    if (this.plan?.mark && !this.survey.plan(this.camera, this.lens).mark) { this.replan(); return; } // Only leaves marking by hand.
    this.undoStep();
  }

  result() {
    const ms = [...this.claude.ms].sort((a, b) => a - b);
    if (this.trace) {
      const r = this.trace.result(), a = this.survey.active;
      return { ...r, ...(r.sides ? { sides: r.sides.map((k, i) => a.corners.find(c => c.wall === i)?.side || k) } : {}), ...this.survey.extras(r), name: a.name || null, wallColor: a.wallColor, floorColor: a.floorColor, openings: this.survey.details(r), photos: this.survey.photos.length,
        claude: { model: this.claude.model, sent: this.sent, typicalMs: ms[ms.length >> 1] ?? null, dollars: +this.claude.cost.toFixed(3) }, log: this.survey.record() };
    }
    return this.survey.toResult({ version: this.version, mode: 'photo', date: new Date().toISOString(), finished: this.plan.kind === 'done',
      ai: { model: this.claude.model, sent: this.sent, typicalMs: ms[ms.length >> 1] ?? null, marked: this.survey.log.filter(e => e.mark || e.markHeight).length, dollars: +this.claude.cost.toFixed(3), phoneModel: this.eye.status, flipped: this.eye.flip }, log: this.survey.record() });
  }

  publish() {
    if (!this.ray) return;
    const s = this.survey, now = this.now = photoPrompt({ survey: s, drawing: this.drawing, plan: this.plan, camera: this.camera, dir: this.ray.dir, shots: s?.photos.length || 0, steadying: !!this.steady,
      busy: this.waiting ? Math.floor((performance.now() - this.waiting.since) / 1000) : null, problem: this.problem, tracing: this.tracing, moving: this.moving, sizing: this.sizing, lining: this.lining, flooring: this.flooring && { mode: this.flooring.mode, by: this.flooring.by, off: this.floorGoal === null ? null : this.floorGoal - this.flooring.by, phone: this.measured !== null, seen: this.flooring.seen === null || this.flooring.mode !== 'floor' ? null : this.flooring.seen - this.flooring.was.floorY - this.flooring.by }, aligning: this.aligning, putting: this.putting, walk: this.walk, picked: this.picked && { square: s.isSquare(s.active, s.active.corner(this.picked.id)) }, blind: this.blind, hand: this.hand ? this.about() : null, views: this.views, free: !this.tallSet, onFloor: !!(s && C.hitHorizontal(this.ray, s.floorY, 9)), choosing: this.choosing, side: this.side, markerAt: this.markerAt, ceilingShows: this.ceilingShows, details: !!this.trace, found: summary(s),
      hint: this.checking && s?.waiting[0], reading: this.reading.length, marker: this.marking ? this.marker : null, upright: this.upright, online: !!this.onLine, seam: !!this.seam, hidden: !!this.hidden, dragging: !!this.grab, aimed: this.marking && this.marker ? true : this.tracing ? !this.tracing.type || !!this.spot() : this.plan?.mark === 'height' || !!(s && C.hitHorizontal(this.ray, s.floorY, 12)), slowFloor: performance.now() - this.started > 10000 });
    this.sync(); this.turnView = this.turnedDrawing(); this.clear = this.orient?.(!!this.turnView?.open) || this.clear;
    // The question waits while there is something more urgent to say.
    if (this.turnView?.open && !['unsure', 'stuck', 'probing', 'half', 'ending', 'full', 'behind'].some(k => this.walk?.[k])) now.text = this.laid?.key === this.turnShown && !this.laid.whole ? this.turnView.first ? 'Point the camera at your green corner, a bit down at the floor, to see all of your drawing.' : 'Look down at the floor to see your drawing there.' : `Does this outline match your room? Drag a white corner onto the real one, or drag anywhere else to turn it. Its size is only for lining up, never a measurement.${!this.survey.active.corners.some(c => c.anchor) && this.survey.active.corners.filter(c => !c.est).length > 1 ? ' Put the cross on another corner line to move it there.' : ''}`;
    this.show(now, this.unfinished || this.history.length > 0 || this.marking && this.circles.plan === this.plan && this.circles.length > 0, { redo: !this.unfinished && this.redone.length > 0, turn: s?.active.corners.length > 1, floor: !!s && !this.trace && !this.blind, lineUp: s?.active.corners.length > 0 && !this.blind, square: this.trace ? null : this.square, arrows: this.arrows });
    const p = !this.waiting && !this.tracing && this.plan?.stand ? this.plan : null;
    const model = houseModel(s, this.scaleFactor), wall = p?.kind === 'wall' && p.wall !== undefined ? `Wall ${p.wall + 1}` : null;
    this.map({ ...model, active: wall ? model.walls.findIndex(w => w.name === wall) : -1, heading: Math.atan2(this.ray.dir.x, -this.ray.dir.z), you: [this.camera.x, this.camera.z], drawing: (this.plan?.begin || this.hand && this.plan?.mark === 'first') && (s?.active.drawing || this.drawing), spots: this.pointed().map(k => ({ at: [k.x, k.z], color: k.color })), clear: this.markerAt, light: p && { at: [p.stand.x, p.stand.z], aim: [p.aim.x, p.aim.z] } });
  }

  /**
   * Once its first corner is placed, the outline of the drawing lies on the real floor until the person says that it looks right or the room is closed. At
   * first it may be a guess. Returns what to show, or null.
   */
  turnedDrawing() {
    const s = this.survey, r = s?.active, f = r?.drawing && s.lies(r, this.dial?.room === r.id ? this.dial.to : null, this.snapTo(r)), now = performance.now(); if (!f || this.plan?.begin || r.outline() && r.corners.every(c => !c.est)) { this.turnShown = null; return null; }
    // Undo brings the same drawing back as another copy, and then the question stays as it was.
    const k = this.turnShown, fresh = k?.room !== r.id || k.drawing !== r.drawing, same = fresh && k?.room === r.id && sameShape(k.drawing, r.drawing);
    if (same) k.drawing = r.drawing; else if (fresh) { this.turnShown = { room: r.id, drawing: r.drawing, open: !f.hand, lead: f.corner?.id }; navigator.vibrate?.(30); }
    // Once the drawing fits the corners that were seen, it only shows when the person asks for it.
    if (r.outline() && !this.turnShown.asked) this.turnShown.open = false;
    const { open, left } = this.turnShown, ahead = r.stood && { x: r.stood.x + 2.2 * Math.sin(r.looked || 0), z: r.stood.z - 2.2 * Math.cos(r.looked || 0) }, pin = f.corner || ahead; if (!pin || !open && !(now - left < FADE)) return null;
    if (open && (this.flooring || this.lining || this.picked || this.problem || this.tracing || this.marking || this.waiting || this.walk?.off || this.walk?.paused || this.walk?.query || this.walk?.spin)) return null;
    return { drawing: r.drawing, turn: f.turn, line: !!this.dial && f.line, pin, first: !!f.corner, open, fade: open ? 1 : 1 - (now - left) / FADE };
  }
  /** How far the cross is from the upright line at a corner, in pixels, or Infinity when part of it is behind the phone. */
  fromLine(c) {
    const m = this.seen, y = this.survey.floorY, [p, q] = [0, 2.4].map(h => { const v = [0, 1, 3].map(i => m[i] * c.x + m[4 + i] * (y + h) + m[8 + i] * c.z + m[12 + i]); return v[2] > 0.05 ? [v[0] / v[2] * innerWidth / 2, v[1] / v[2] * innerHeight / 2] : null; }); if (!p || !q) return Infinity;
    const d = [q[0] - p[0], q[1] - p[1]], t = Math.max(0, Math.min(1, -(p[0] * d[0] + p[1] * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1)));
    return Math.hypot(p[0] + d[0] * t, p[1] + d[1] * t);
  }
  /** The corner line under the cross. */
  lineAt(within) { const list = this.ray && this.seen ? this.survey.active.corners.filter(c => !c.est).map(c => ({ c, d: this.fromLine(c) })).filter(k => k.d < within).sort((a, b) => a.d - b.d) : []; return list[0]?.c || null; }
  /** Without its first corner, the drawing snaps to a corner line that is there: the one under the cross, and until then the one nearest to it. */
  snapTo(r) {
    if (r.corners.some(c => c.anchor) || this.plan?.begin) return null;
    const k = this.turnShown?.room === r.id ? this.turnShown : null, had = k && r.corner(k.lead), aimed = !this.dial && k?.open !== false && this.lineAt(had && !had.est ? 40 : Infinity), c = aimed || (had && !had.est ? had : r.corners.find(c => !c.est)) || null;
    if (k && c && k.lead !== c.id) { k.lead = c.id; navigator.vibrate?.(15); }
    return c;
  }
  /** What to keep when the person turns the drawing or agrees with it: the corner it snapped to is its first one from then on. */
  get snapped() { const c = this.survey.active.corners.some(c => c.anchor) ? null : this.survey.active.corner(this.turnShown?.lead); return c ? { anchor: { x: c.x, z: c.z } } : {}; }
  /**
   * The outline of the drawing on the real floor, from its first corner, or ahead of where the person stood when they went on without it. Only its direction
   * counts, so it is drawn as small as it takes to have all of it in the clear part of the screen, until the person gives it a size.
   */
  layDrawing(y) {
    const k = this.turnView; if (!k) return;
    const { corners, start = 0 } = k.drawing, { pin, fade } = k, cos = Math.cos(k.turn), sin = Math.sin(k.turn), from = k.first ? corners[start] : [0, 1].map(i => Math.max(...corners.map(c => c[i])) / 2), at = (size, tall = size) => corners.map(([p, q]) => { const u = (p - from[0]) * size, v = (q - from[1]) * tall; return { x: pin.x + u * cos - v * sin, y, z: pin.z + u * sin + v * cos }; });
    const known = k.first ? this.survey.active.corners.filter(c => !c.est && c !== pin && c.drawn != null && c.drawn !== start && corners[c.drawn]).map(c => ({ real: flat(c, pin), drawn: Math.hypot(corners[c.drawn][0] - from[0], corners[c.drawn][1] - from[1]) })).sort((a, b) => b.real - a.real)[0] : null, most = known ? known.real / known.drawn : 4.5;
    const { mesh } = this, clear = this.clear || { top: 0.55, bottom: -0.4, side: 1 }, fits = (size, part = 1) => at(size).every(p => { const q = mesh.clip(p), mid = (clear.top + clear.bottom) / 2, v = q[1] / q[3]; return q[3] > 0.1 && q[0] / q[3] > -0.94 * part && q[0] / q[3] < (v > clear.side ? 0.64 : 0.94) * part && Math.abs(v - mid) < (clear.top - clear.bottom) / 2 * part; });
    if (this.laid?.key !== this.turnShown) this.laid = { key: this.turnShown, size: null, want: null, time: 0 };
    const l = this.laid, now = performance.now(), own = sameShape(this.stretched?.drawing, k.drawing) ? this.stretched.scale : null; let best = null; if (!own) for (let s = most; s > 0.3 && best === null; s *= 0.94) if (fits(s, 0.92)) best = s;
    l.whole = !!own || best !== null; if (best !== null && (l.want === null || best > l.want * 1.3 || l.want > most || !fits(l.want))) l.want = best;
    l.size = l.size === null ? l.want : l.size + ((l.want ?? l.size) - l.size) * Math.min(1, (now - l.time) / 150); l.time = now;
    l.scale = own || [l.size ?? 1.5, l.size ?? 1.5]; l.from = from; const list = l.spots = at(...l.scale), tint = ([r, g, b], a) => [r, g, b, a * fade];
    for (const t of triangles(list.map(p => [p.x, p.z]))) { const [a, b, c] = t.map(([x, z]) => ({ x, y, z })); mesh.quad([a, b, c, a], tint(BLUE, 0.2)); }
    list.forEach((a, i) => mesh.line(a, list[(i + 1) % list.length], LINE * 2.5, tint(BLUE, 1)));
    if (k.open) list.forEach((p, i) => { if (i !== start || !k.first) dot(mesh, p, C.distance(this.camera, p) * (this.grab?.outline && this.grab.i === i ? 2.4 : 1.7), tint(WHITE, 1)); });
    if (k.first) mesh.dashed(list[start], { ...list[start], y: y + this.survey.tall(this.survey.active) }, LINE * 2.5, tint(GREEN, 1));
    dot(mesh, list[start], C.distance(this.camera, list[start]) * 2, tint(GREEN, 1));
  }
  /** What the instructions talk about: the yellow corner, and the green circle. */
  pointed() {
    if (this.picked) { const c = this.survey.active.corner(this.picked.id); return [{ x: c.x, z: c.z, color: '#ffe673' }]; }
    if (this.lining) { const { lit, pivot } = this.lining, spot = (id, color) => { const { x, z } = this.survey.active.corner(id); return { x, z, color }; }; return [spot(lit, '#ffe673'), ...(pivot && pivot !== lit ? [spot(pivot, '#59b3ff')] : [])]; }
    const p = this.plan, c = !this.tracing && !this.waiting && ['corner', 'ceiling'].includes(p?.kind) && this.survey?.active.corner(p.corner);
    return [...(c ? [{ x: c.x, z: c.z, color: '#ffe673' }] : []), ...(this.marking && this.marker ? [{ x: this.marker.x, z: this.marker.z, color: '#40e673' }] : [])];
  }

  draw(m, aspect) {
    this.seen = m;
    const { mesh, survey: s } = this, p = this.plan;
    mesh.begin(m, aspect);
    if (s) {
      if (this.flooring) this.settleFloor(performance.now());
      const y = s.floorY;
      if (this.flooring && this.flooring.mode !== 'ceiling') {
        // A grid shows where the floor is, also where nothing was measured yet.
        const at = C.hitHorizontal(this.ray, y, 4) || { x: this.camera.x + this.ray.dir.x * 2, z: this.camera.z + this.ray.dir.z * 2 }, n = 5, d = 0.3, x0 = Math.round(at.x / d) * d, z0 = Math.round(at.z / d) * d;
        for (let i = -n; i <= n; i++) { mesh.line({ x: x0 + i * d, y, z: z0 - n * d }, { x: x0 + i * d, y, z: z0 + n * d }, LINE, BLUE); mesh.line({ x: x0 - n * d, y, z: z0 + i * d }, { x: x0 + n * d, y, z: z0 + i * d }, LINE, BLUE); }
      }
      for (const r of s.rooms) {
        const top = y + (!Number.isNaN(r.height) ? r.height : r === s.active && p?.mark === 'height' ? this.tall : C.DEFAULT_HEIGHT), mine = r === s.active, color = mine ? this.unsure ? AMBER : r.outline() ? GREEN : WHITE : FAINT, k = mine ? LINE * 1.4 : LINE;
        for (const [a, b] of r.walls()) {
          const open = a.side && a.side !== 'wall';
          const guess = a.est === 'guess' || b.est === 'guess' || r.bridged && r.dashed?.has(a.id);
          mesh[guess ? 'dashed' : 'line']({ x: a.x, y, z: a.z }, { x: b.x, y, z: b.z }, k, open ? OPENING[a.side] : guess ? AMBER : color);
          if (mine && this.grab?.wall === a) mesh.line({ x: a.x, y, z: a.z }, { x: b.x, y, z: b.z }, LINE * 4, LIGHT);
          if ((this.choosing?.corner || this.aligning) === a.id) mesh.line({ x: a.x, y, z: a.z }, { x: b.x, y, z: b.z }, LINE * 4, BLUE);
          if (isOpen(a.side) && !r.openings.some(o => o.header && o.id === `S${a.id}`)) continue; // Nothing above them.
          const edge = topEdge(r, a, b).map(q => ({ x: q.x, y: q.h ? y + q.h : top, z: q.z }));
          const held = mine && this.grab?.top, setting = mine && p?.mark === 'height' && !this.lining;
          const assumed = mine && Number.isNaN(r.height) && !held && !setting; // Nobody has seen this ceiling yet.
          edge.slice(1).forEach((q, i) => mesh[assumed ? 'dashed' : 'line'](edge[i], q, held || setting ? LINE * 4 : k, held ? LIGHT : setting ? GREEN : assumed ? AMBER : color));
        }
        // What would close an open room shows too, so the person can say that it is right.
        if (mine && this.walk) for (const [a, b] of s.idea(r) || []) { mesh.dashed({ x: a.x, y, z: a.z }, { x: b.x, y, z: b.z }, k, AMBER); mesh.dashed({ x: a.x, y: top, z: a.z }, { x: b.x, y: top, z: b.z }, k, AMBER); if (b.est) mesh.dashed({ x: b.x, y, z: b.z }, { x: b.x, y: top, z: b.z }, k, AMBER); }
        // A wall of which the far corner was not found yet: only which way it goes is known.
        if (mine) for (const e of r.ends) { const c = r.corner(e.id), to = d => ({ x: c.x + Math.sin(e.way) * d, y, z: c.z - Math.cos(e.way) * d }); if (c) { mesh.dashed(to(0), to(STUB), k, AMBER); dot(mesh, to(STUB + 0.12), C.distance(this.camera, to(STUB)) * 0.5, AMBER); dot(mesh, to(STUB + 0.27), C.distance(this.camera, to(STUB)) * 0.35, AMBER); } }
        for (const c of r.corners) {
          const loose = mine && (!!c.est || !c.next || !r.prev(c));
          mesh[loose ? 'dashed' : 'line']({ x: c.x, y, z: c.z }, { x: c.x, y: y + topAt(r, c.id) || top, z: c.z }, k, loose ? AMBER : color);
          const at = { x: c.x, y, z: c.z };
          if (mine) { const held = this.grab?.c === c && !this.lining; dot(mesh, at, C.distance(this.camera, at) * (held ? 1.4 : 1), held ? LIGHT : loose ? AMBER : color); }
          const square = s.isSquare(r, c) && rightAngle(r, c, 0.14).map(q => ({ ...q, y }));
          if (square) { mesh.line(square[0], square[1], k, WHITE); mesh.line(square[1], square[2], k, WHITE); }
        }
        for (const o of r.openings) if (o.mid) this.opening(o, y);
        for (const e of r.extras) this.item(r, e, y);
      }
      const [c] = this.pointed().filter(k => k.color === '#ffe673'), g = this.marking && !this.lining && !this.picked && this.marker;
      if (c && p?.mark === 'height' && !this.lining && !this.picked) { const at = { x: c.x, y: y + this.tall, z: c.z }; mesh.line({ ...at, y }, at, LINE * 3, LIGHT); dot(mesh, at, C.distance(this.camera, at) * 1.6, GREEN); }
      else if (c) { mesh.line({ x: c.x, y, z: c.z }, { x: c.x, y: y + 2.4, z: c.z }, LINE * 3, LIGHT); const at = { x: c.x, y, z: c.z }; dot(mesh, at, C.distance(this.camera, at) * 1.4, LIGHT); }
      if (this.marking && !this.lining && !this.picked) {
        // The dashes show the wall that Next would add.
        const at = g ? { x: g.x, y, z: g.z } : C.hitHorizontal(this.ray, y, 12), color = g ? GREEN : BLUE;
        if (at && c) mesh.dashed({ x: c.x, y, z: c.z }, at, LINE * 1.5, color);
        if (at) for (const k of g ? [0.05, 0.13] : [0.05]) ring(mesh, at, k, LINE * (g ? 2 : 1), color);
        if (g) mesh.line(at, { ...at, y: y + 2.4 }, LINE * 2, GREEN);
        // The next corner decides whether the yellow one is a right angle.
        const from = g && s.square && p.mark === 'next' && s.active.corner(p.corner), before = from && s.active.prev(from);
        if (before && flat(from, g) > 0.02) {
          const [ax, az, bx, bz] = [before.x - from.x, before.z - from.z, g.x - from.x, g.z - from.z];
          if (Math.abs(ax * bx + az * bz) < 0.03 * Math.hypot(ax, az) * Math.hypot(bx, bz)) { const q = rightAngle({ prev: () => before, corner: () => g }, from, 0.14).map(k => ({ ...k, y })); mesh.line(q[0], q[1], LINE * 1.4, WHITE); mesh.line(q[1], q[2], LINE * 1.4, WHITE); }
        }
        const { type: put, a: edge } = this.putting || {};
        if (g && edge && flat(edge, g) > 0.1) this.opening({ type: put, a: edge, b: g, low: put === 'window' ? 0.9 : 0, high: put === 'window' ? 2 : 2.03 }, y);
        else if (edge) dot(mesh, { x: edge.x, y, z: edge.z }, C.distance(this.camera, { x: edge.x, y, z: edge.z }) * 1.4, OPENING[put]);
        if (!put && g && c && this.side !== 'wall' && flat(c, g) > 0.3) this.opening({ type: this.side, a: c, b: g, low: 0, high: this.side === 'railing' ? 0.95 : 2.4 }, y);
      }
      // A corner the person tapped, and an upright line about where it is until it was tapped from another spot.
      if (this.tip) dot(mesh, this.tip.at, C.distance(this.camera, this.tip.at) * 2, BLUE);
      const half = this.seam || (this.walk ? this.half : !this.waiting && p?.side);
      if (half) { const at = { x: half.eye.x + Math.sin(half.way) * half.away, z: half.eye.z - Math.cos(half.way) * half.away }; mesh.dashed({ ...at, y }, { ...at, y: y + s.tall(s.active) }, LINE * 2, BLUE); }
      if (this.onLine) { const { x, z } = this.onLine; mesh.dashed({ x, y, z }, { x, y: y + s.tall(s.active), z }, LINE * 3, GREEN); dot(mesh, { x, y, z }, C.distance(this.camera, { x, y, z }) * 2, GREEN); }
      this.layDrawing(y);
      this.wall(m, p, y);
      this.wallTag.style.background = g ? '#40e673' : '';
      if (g) nameWall(this.wallTag, m, this.putting ? `Edge of the ${this.putting.type}?` : this.hand && !g.closes ? '' : g.closes ? 'Back at the start?' : { wall: 'Next corner?', stairs: 'End of the step?', 'stairs down': 'End of the stairs?', railing: 'End of the railing?' }[this.side] || 'End of the opening?', () => ({ x: g.x, y: y + 0.6, z: g.z }));
      for (const k of this.lining ? this.pointed().slice(1) : []) { const at = { x: k.x, y, z: k.z }; dot(mesh, at, C.distance(this.camera, at) * 1.4, BLUE); mesh.line(at, { ...at, y: y + 2.4 }, LINE * 2, BLUE); }
      if (this.sizing) { const { x, z } = this.sizing; ring(mesh, { x, y, z }, 0.12, LINE * 1.5, BLUE); }
      if (this.moving?.corner) ring(mesh, { x: this.moving.x, y, z: this.moving.z }, 0.12, LINE, AMBER);
      const t = this.tracing, hint = !t && !this.waiting && this.checking && s.waiting[0];
      if (hint) {
        this.item(s.active, hint.item, y, LINE * 2.5);
        const { x, z, h } = lookAt(s.active, hint.item);
        ring(mesh, { x, y: y + h, z }, 0.15, LINE * 1.6, LIGHT);
      }
      if (t?.type) this.preview(t, y);
      if (p?.stand && !t && !this.waiting && !this.steady) this.light(p, y);
    }
    this.cross();
    this.painter.paint(mesh);
  }

  /** What the marks so far and the cross would make. */
  preview(t, y) {
    const { mesh } = this, r = this.survey.active, p = this.spot(), [first, second, top] = t.points, up = (q, h) => ({ x: q.x, y: y + h, z: q.z });
    if (top) { const e = { a: first, b: second, high: top.h }; this.halfWall({ ...e, thick: p ? Math.max(-0.7, Math.min(0.7, thickness(e, p))) : 0 }, y); return; }
    if (first && t.type === 'half wall') mesh.line(up(first, 0), up(second || p || first, 0), LINE * 1.5, BLUE);
    if (!p) return;
    if (t.type === 'knee wall') { const a = r.corner(p.corner), b = r.corner(a.next); mesh.line(up(a, p.h), up(b, p.h), LINE * 1.5, BLUE); }
    else if (t.type === 'ceiling at a corner') { mesh.line(up(p, 0), up(p, p.h), LINE * 1.5, BLUE); ring(mesh, up(p, p.h), 0.08, LINE, BLUE); }
    else if (t.type === 'ceiling ridge or fold') { if (first) mesh.line(up(first, first.h), up(p, p.h), LINE * 1.5, PINK); }
    else if (t.type === 'half wall') { if (second) this.opening({ type: t.type, a: first, b: second, low: 0, high: p.h }, y); else ring(mesh, up(p, 0), 0.06, LINE, BLUE); }
    else if (first) { const [low, high] = isStairs(t.type) ? [0, 0] : this.span(first, p); this.opening({ type: t.type, a: first, b: p, low, high }, y); }
  }
  halfWall(e, y) {
    const c = footprint(e), up = q => ({ x: q.x, y: y + e.high, z: q.z });
    c.forEach((a, i) => this.opening({ type: 'half wall', a, b: c[(i + 1) % 4], low: 0, high: e.high }, y));
    this.mesh.quad(c.map(up), [1, 1, 1, 0.25]);
  }
  /** A half wall, ridge, ceiling height or outlet. */
  item(r, e, y, width = LINE * 1.5) {
    const { mesh } = this, up = (q, h) => ({ x: q.x, y: y + h, z: q.z });
    if (e.kind === 'half wall') this.halfWall(e, y);
    else if (e.kind === 'fold') mesh.line(up(e.a, e.a.h), up(e.b, e.b.h), width, PINK);
    else if (e.kind === 'ceiling') { if (width > LINE * 2) { const q = lookAt(r, e); mesh.line(up(q, 0), up(q, q.h), width, LIGHT); } }
    else {
      const a = r.corner(e.at.corner), b = r.corner(a.next), l = flat(a, b), ux = (b.x - a.x) / l * 0.045, uz = (b.z - a.z) / l * 0.045, color = rgb(FIXTURES[e.type]);
      const q = [[-1, -0.065], [1, -0.065], [1, 0.065], [-1, 0.065]].map(([k, h]) => ({ x: e.at.x + k * ux, y: y + e.at.h + h, z: e.at.z + k * uz }));
      mesh.quad(q, [...color, 0.35]); q.forEach((c, i) => mesh.line(c, q[(i + 1) % 4], width, [...color, 1]));
    }
  }
  /** The outline of a door, window or flight of stairs. */
  opening(o, y) {
    const { mesh } = this, color = OPENING[o.type] || WHITE, at = (c, h) => ({ x: c.x, y: y + h, z: c.z });
    if (isStairs(o.type)) { for (const l of steps(o.a, o.b, o.type)) l.slice(1).forEach((q, i) => mesh.line(at(l[i], l[i].h), at(q, q.h), LINE * 1.2, color)); if (!o.header) return; o = { ...o, low: 0, high: o.header }; }
    const q = [at(o.a, o.low), at(o.b, o.low), at(o.b, o.high), at(o.a, o.high)];
    mesh.quad(q, [...color.slice(0, 3), 0.15]);
    q.forEach((a, i) => mesh.line(a, q[(i + 1) % 4], LINE * 1.5, color));
  }
  /** Tints and names the wall that the next picture is for. */
  wall(m, p, y) {
    const s = this.survey, r = s.active, a = p?.kind === 'wall' && !this.tracing && !this.waiting ? r.corner(p.corner) : null, b = a && r.corner(a.next), top = y + (Number.isNaN(r.height) ? C.DEFAULT_HEIGHT : r.height);
    if (a) {
      const edge = topEdge(r, a, b).map(q => ({ x: q.x, z: q.z, y: q.h ? y + q.h : top }));
      edge.slice(1).forEach((q, i) => this.mesh.quad([{ ...edge[i], y }, { ...q, y }, q, edge[i]], TINT));
    }
    nameWall(this.wallTag, m, a && (p.wall === undefined ? 'This wall' : `Wall ${p.wall + 1}`), k => ({ x: a.x + k * (b.x - a.x), y: y + 1.35, z: a.z + k * (b.z - a.z) }));
  }

  /** A pool of light on the floor where to stand, and a beam from eye height to the place to point at. */
  light(p, y) {
    const { mesh } = this, at = { x: p.stand.x, y, z: p.stand.z }, away = flat(this.camera, at), here = away < NEAR;
    for (let i = 0; i < 16; i++) {
      const edge = (k, r, h) => ({ x: at.x + r * Math.cos(k * Math.PI / 8), y: h, z: at.z + r * Math.sin(k * Math.PI / 8) });
      mesh.quad([at, edge(i, 0.32, y), edge(i + 1, 0.32, y), at], [1, 0.9, 0.45, 0.45]);
      // The column would only be in the way once standing in it.
      if (!here) mesh.quad([edge(i, 0.32, y), edge(i + 1, 0.32, y), edge(i + 1, 0.1, y + 2.1), edge(i, 0.1, y + 2.1)], [1, 0.9, 0.45, 0.1]);
    }
    ring(mesh, at, 0.32, LINE * 1.5, LIGHT);
    // The ring to aim at faces the place to stand.
    const eye = here ? this.camera : { x: at.x, y: y + 1.4, z: at.z }, far = C.distance(eye, p.aim), dx = (p.aim.x - eye.x) / far, dy = (p.aim.y - eye.y) / far, dz = (p.aim.z - eye.z) / far, n = Math.hypot(dx, dz) || 1, r = far * 0.09;
    const side = { x: -dz / n, y: 0, z: dx / n }, up = { x: -dy * side.z, y: dx * side.z - dz * side.x, z: dy * side.x };
    const spot = i => { const a = r * Math.cos(i * Math.PI / 12), b = r * Math.sin(i * Math.PI / 12); return { x: p.aim.x + side.x * a + up.x * b, y: p.aim.y + up.y * b, z: p.aim.z + side.z * a + up.z * b }; };
    for (let i = 0; i < 24; i++) {
      mesh.line(spot(i), spot(i + 1), LINE * 1.6, LIGHT);
      if (!here && i % 6 === 0) mesh.line(eye, spot(i), LINE * 0.7, [1, 0.9, 0.45, 0.5]);
    }
  }
}

/** The small square that marks a right angle: three places on the floor, from one wall over the inside to the other. */
function rightAngle(r, c, most) {
  const [a, b] = [r.prev(c), r.corner(c.next)].map(n => { const l = flat(n, c), k = Math.min(most, l / 3) / l; return { x: (n.x - c.x) * k, z: (n.z - c.z) * k }; });
  return [a, { x: a.x + b.x, z: a.z + b.z }, b].map(q => ({ x: c.x + q.x, z: c.z + q.z }));
}

/** What has been found, such as "2 windows, 1 door". */
function summary(s) {
  const n = {};
  for (const o of s?.active.openings || []) if (o.mid) n[o.type] = (n[o.type] || 0) + 1;
  if (s) Object.assign(n, counts(s.active));
  return Object.entries(n).map(([t, k]) => `${k} ${typeName(t)}${k > 1 && !isStairs(t) ? t.endsWith('switch') ? 'es' : 's' : ''}`).join(', ') || 'nothing yet';
}
const count = s => s.rooms.reduce((n, r) => n + r.corners.length, 0);
function turnOver({ pixels, width, height }) {
  const row = width * 4, keep = pixels.slice();
  for (let y = 0; y < height; y++) pixels.set(keep.subarray((height - 1 - y) * row, (height - y) * row), y * row);
}
async function jpeg({ pixels, width, height }) {
  const c = new OffscreenCanvas(width, height);
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), width, height), 0, 0);
  const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.88 })).arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}

const sameShape = (a, b) => !!a && !!b && (a === b || a.start === b.start && `${a.corners}` === `${b.corners}`);
/** How much of a wall shows, in meters, when only its direction is known. */
const STUB = 0.7;
/** What drawModel needs to show every room. Works on a live survey. */
export function houseModel(s, scale = 1) {
  const corners = [], walls = [], fills = [], openings = (s?.rooms || []).flatMap(r => r.openings.filter(o => o.mid).map(o => ({ type: o.type, ...(o.matched ? { matched: true } : {}), ...(o.ownSize ? { ownSize: true } : {}), from: [o.a.x, o.a.z], to: [o.b.x, o.b.z], bottom: o.low, top: o.high, header: o.header || null })));
  let height = C.DEFAULT_HEIGHT;
  for (const r of s?.rooms || []) {
    const first = corners.length, mine = r === s.active, outline = r.outline();
    if (mine && !Number.isNaN(r.height)) height = r.height;
    corners.push(...r.corners.map(c => [c.x, c.z]));
    for (const [a, b] of r.walls()) walls.push({ side: a.side, ends: [first + r.corners.indexOf(a), first + r.corners.indexOf(b)], state: a.est === 'guess' || b.est === 'guess' ? 0 : outline ? 2 : 1, label: mine && outline ? `${a.est === 'guess' || b.est === 'guess' ? '~' : ''}${C.feet(flat(a, b) * scale)}` : '', name: a.wall === undefined ? undefined : `Wall ${a.wall + 1}` });
    for (const e of r.ends) { const c = r.corner(e.id); if (c) { corners.push([c.x + Math.sin(e.way) * STUB, c.z - Math.cos(e.way) * STUB]); walls.push({ ends: [first + r.corners.indexOf(c), corners.length - 1], state: 0, label: '' }); } }
    if (outline) fills.push({ corners: outline.map(c => [c.x, c.z]), color: r.floorColor || '#56616c' });
  }
  // Different ceiling heights, half walls and outlets only exist in a traced room, which is always the only one.
  const r = s?.active, of = kind => r ? r.extras.filter(e => e.kind === kind) : [];
  return { corners, walls, fills, height, openings, squares: (s?.rooms || []).flatMap(r => r.corners.filter(c => s.isSquare(r, c)).map(c => rightAngle(r, c, 0.3).map(q => [q.x, q.z]))), tops: s?.trace ? r.corners.map(c => topAt(r, c.id)) : null, folds: of('fold').map(e => ({ from: [e.a.x, e.a.z], to: [e.b.x, e.b.z], fromHeight: e.a.h, toHeight: e.b.h })),
    halfWalls: of('half wall').map(e => ({ corners: footprint(e).map(c => [c.x, c.z]), height: e.high })), marks: of('fixture').map(e => ({ type: e.type, at: [e.at.x, e.at.z], height: e.at.h })) };
}
