# Room Scan

Builds an empty 3D outline of a room, live, in Chrome on an Android phone that supports AR.

The site is static, with no build step and no server code. Host `index.html`, the `.js` files beside it and the `ai` folder anywhere that serves https, which browsers require for AR. If the page sits inside a frame, that frame needs `allow="xr-spatial-tracking"`.

After changing a script, raise the `?v=` number on every import so phones do not mix old and new files.

## Plain ceilings

AR often loses its place on a plain ceiling. In the ceiling step the scan then goes on with the phone's motion sensors (`tilt.js`), because the person only tilts the phone from one spot. The height can also be typed.

## Turning and squaring up

Hold the round arrow button to open an arc, then slide up to turn the room counterclockwise or down for clockwise. In Trace, 90° makes nearly square walls exactly square (`squareUp` in `core.js`). The original marks are kept, so tapping it again restores them.

## Doors, windows and stairs after a trace

The home page offers Trace (one room, by aiming at corners) and Photos (room after room). When a trace is finished, the same photos can add its doors, windows and stairs. `Survey.fromTrace` locks the traced shape, so pictures only add to it. Each one can also be marked by hand with two taps, which needs no API key.

Ceiling heights at each corner, knee walls, ridges, half walls, outlets, switches, thermostats, vents and network jacks work the same way (`extras.js`). When Claude sees one of these in a picture, the app lights it up and asks before adding it.

## Photos

`photo.js` takes one picture at a time. `ask.js` sends it to Claude through Anthropic's own library in `claude/`, and gets back where the walls meet, doors, windows and colors. `survey.js` turns those places into walls using the phone's exact position, and picks where to stand next, room after room. A light shows the place.

When the same view has been tried twice without finding the next corner, the person marks it with the cross instead. The results hold a `log` of every answer without the pictures, and `Survey.replay` works a scan out again from it.

The person types their own Anthropic API key, which is kept in that browser's storage and sent only to Anthropic. Never put a key in these files. Other pages on the same web address can read that storage, so use a key with a low spending limit.

## Lining up

Phone tracking drifts. Dragging slides the outline, and twisting two fingers turns it around the marked corner nearest the cross (`gesture.js`). Back undoes the last move. In Trace, Corners and Photos, dots and lines are dragged directly, and Undo and Redo step through every change.

## Corner detection

`eye.js` takes a small picture from the AR camera about twice a second and passes it to `worker.js`. That runs a vision model on the phone, which labels wall, floor and ceiling, and `corner.js` finds where their edges meet. When several corners are close to the cross, the person picks one by number. Tapping a number highlights it and fades the others, and Next accepts the highlighted one. These pictures never leave the phone. The first visit downloads about 39 MB. If the model or the camera picture is not available, the scan still works by aiming and tapping. Sources and licenses are in `ai/README.md`.

Scans stay in the phone's browser unless the user shares them.

## Installing it as an app

`manifest.webmanifest` and `icons/` let a browser install the page with its own icon and window. There is no service worker, so no old copy is kept: an installed app asks the site for the current version when it opens and moves to it by itself. Raise `?v=` everywhere with each change.

## Tests

- `node --test test/*.test.mjs` checks the room geometry.
- `node test/e2e.mjs` walks a simulated room through the real page, and `node test/e2e-ai.mjs` scans it by aiming only, with corner detection on. Both need Playwright; edit the path at the top of `test/page.mjs` to match your install.
