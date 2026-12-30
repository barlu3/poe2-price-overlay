// Is the panel really missing in the picture while it stays on the screen? Usage: electron probe.mjs
import { spawn } from 'node:child_process'; import path from 'node:path'; import { setTimeout as sleep } from 'node:timers/promises'; import os from 'node:os';
import { app, screen } from 'electron';
import { GameWindow } from '../src/main/game-window.js'; import { Overlay } from '../src/main/overlay.js';
const here = import.meta.dirname; app.setPath('userData', path.join(os.tmpdir(), `probe-${Date.now()}`)); process.on('unhandledRejection', (e) => { console.log(e?.stack ?? e); app.exit(1); }); setTimeout(() => { console.log('time limit'); app.exit(1); }, 90_000);
app.whenReady().then(async () => {
  console.log(`Windows ${os.release()}, displays ${JSON.stringify(screen.getAllDisplays().map(({ bounds, displayFrequency }) => [bounds.width, bounds.height, displayFrequency]))}`);
  const game = new GameWindow(); game.track('Path of Exile 2'); const child = spawn(path.join(here, 'game.exe'), [[path.join(here, 'probe.log'), 'Path of Exile 2', '', ''].join('|')], { stdio: 'ignore' });
  for (let n = 0; n < 100 && !game.isFound; n++) await sleep(100); await sleep(1000);
  const overlay = new Overlay(); await overlay.ready; overlay.on('blank', () => {}); overlay.window.webContents.ipc?.on?.('ui', (_e, name) => name === 'blank' && overlay.emit('blank'));
  overlay.hasLeft = () => false; // the cursor is not what this is about
  const clean = game.takePicture(), { width } = clean, cursor = { x: 900, y: 500 };
  overlay.send('settings', { hotkey: 'Ctrl+G', checkHotkey: 'Ctrl+D', takenHotkeys: [], reference: 'exalted' }); overlay.showCheck(game.bounds, cursor, { x: 800, y: 300, width: 200, height: 300 }, { problem: 'Testing whether this can be seen in a picture. '.repeat(20) }); await sleep(800);
  const strange = (picture) => { let n = 0; for (let i = 0; i < picture.data.length; i += 4) if (Math.abs(picture.data[i] - clean.data[i]) + Math.abs(picture.data[i + 1] - clean.data[i + 1]) + Math.abs(picture.data[i + 2] - clean.data[i + 2]) > 12) n++; return n; };
  console.log(`panel in a normal picture: ${strange(game.takePicture())} of ${width * clean.height} pixels`);
  for (const wait of [0, 4, 8, 12, 16, 20, 25, 30, 35, 45]) {
    let seen = 0, back = 0, took = 0; const N = 25;
    for (let n = 0; n < N; n++) { const start = performance.now(); overlay.window.setContentProtection(true); took = Math.max(took, performance.now() - start); if (wait) await sleep(wait); if (strange(game.takePicture())) seen++; overlay.window.setContentProtection(false); await sleep(40 + Math.random() * 30); if (strange(game.takePicture())) back++; }
    console.log(`after ${String(wait).padStart(2)} ms: in ${seen} of ${N} pictures; back in ${back} of ${N} a moment later; the call took ${took.toFixed(1)} ms at most`);
  }
  for (const busy of [0, 6]) {
    const load = Array.from({ length: busy }, () => spawn(process.execPath, ['-e', 'for(;;);'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'ignore' })); await sleep(500); let seen = 0, slow = 0; const N = 80;
    for (let n = 0; n < N; n++) { const start = performance.now(); const picture = await overlay.clearFor(cursor, () => game.takePicture()); slow = Math.max(slow, performance.now() - start); if (strange(picture)) seen++; await sleep(20 + Math.random() * 40); }
    console.log(`clearFor() with ${busy} busy programs: panel in ${seen} of ${N} pictures, ${slow.toFixed(0)} ms at most, still ${overlay.mode}, visible ${overlay.window.isVisible()}, protected ${overlay.window.isContentProtected()}`); for (const one of load) one.kill();
  }
  // Two at once, as with a quick press somewhere else
  let seen = 0; for (let n = 0; n < 30; n++) { const first = overlay.clearFor(cursor, () => null); await sleep(Math.random() * 40); const second = await overlay.clearFor(cursor, () => game.takePicture()); await first; if (strange(second)) seen++; await sleep(60); } console.log(`two at once: panel in ${seen} of 30 pictures`);
  child.kill(); app.exit(0);
});
