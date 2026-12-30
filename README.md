# Room Scan

Builds an empty 3D outline of a room, live, in Chrome on an Android phone that supports AR.

The site is static: `index.html`, `app.js`, `guide.js`, `core.js` and `model.js`. There is no build step and no server code. Host those five files anywhere that serves https, which browsers require for AR. If the page sits inside a frame, that frame needs `allow="xr-spatial-tracking"`.

After changing a script, raise the `?v=` number on every import so phones do not mix old and new files.

Scans stay in the phone's browser unless the user shares them.

## Tests

- `node --test test/*.test.mjs` checks the room geometry.
- `node test/e2e.mjs` walks a simulated room through the real page. It needs Playwright; edit the path at the top of the file to match your install.
