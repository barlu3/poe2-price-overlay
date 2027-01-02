// What does each window call do to what is on the screen? Usage: electron calls.mjs
import { spawn } from 'node:child_process'; import path from 'node:path'; import readline from 'node:readline'; import os from 'node:os'; import { setTimeout as sleep } from 'node:timers/promises';
import { app, BrowserWindow, screen } from 'electron';
const here = import.meta.dirname; app.disableHardwareAcceleration(); app.setPath('userData', path.join(os.tmpdir(), `calls-${Date.now()}`)); process.on('unhandledRejection', (e) => { console.log(e?.stack ?? e); app.exit(1); }); setTimeout(() => { console.log('time limit'); app.exit(1); }, 170_000);
const hands = spawn(path.join(here, 'hands.exe'), { stdio: ['pipe', 'pipe', 'inherit'] }); const answers = readline.createInterface({ input: hands.stdout })[Symbol.asyncIterator](); const ask = async (c) => { hands.stdin.write(`${c}\n`); return (await answers.next()).value; };
const now = () => performance.timeOrigin + performance.now();
app.whenReady().then(async () => {
  const child = spawn(path.join(here, 'game.exe'), [[path.join(here, 'calls.log'), 'Path of Exile 2', '', ''].join('|')], { stdio: 'ignore' }); await sleep(2000);
  const { bounds } = screen.getPrimaryDisplay(); console.log(`Windows ${os.release()}, ${bounds.width}x${bounds.height}`);
  const make = async (options = {}) => {
    const window = new BrowserWindow({ show: false, frame: false, transparent: true, hasShadow: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, webPreferences: { backgroundThrottling: false }, ...options });
    await window.loadURL(`data:text/html,<body style="margin:0;background:transparent"><div id=p style="position:absolute;left:400px;top:300px;width:300px;height:300px;background:rgb(32,192,64)"></div><div id=n style="position:absolute;left:400px;top:650px;background:white">0</div>`);
    window.setBounds(bounds); window.setIgnoreMouseEvents(true); window.showInactive(); window.setAlwaysOnTop(true, 'screen-saver'); await sleep(600); return window;
  };
  const test = async (label, window, act, { N = 30, back = async () => {}, wait = 180 } = {}) => {
    const spells = { panel: [], game: [] }; const colours = new Set(); let looks = 0, gap = 0, late = [];
    for (let n = 0; n < N; n++) {
      await sleep(40 + Math.random() * 20); await ask('watch 550 450 200 500'); await sleep(40 + Math.random() * 16); const at = now(); await act(window); await sleep(wait);
      const [l, g, ...changes] = (await ask('seen')).split(' '); looks += Number(l); gap = Math.max(gap, Number(g)); const list = changes.map((c) => { const [t, ...v] = c.split('/'); return [Number(t), v]; }); const end = now();
      for (const [i, name] of [[0, 'panel'], [1, 'game']]) { const usual = list[0][1][i]; let gone = 0, first = null; for (let k = 1; k < list.length; k++) if (list[k][1][i] !== usual) { gone += (list[k + 1]?.[0] ?? end) - list[k][0]; first ??= list[k][0] - at; colours.add(`${name} ${list[k][1][i]}`); } if (gone) { spells[name].push(gone); late.push(first); } }
      await back(window);
    }
    const say = (list) => (list.length ? `${list.length} of ${N} times, for ${Math.min(...list).toFixed(0)} to ${Math.max(...list).toFixed(0)} ms (middle ${list.sort((a, b) => a - b)[list.length >> 1].toFixed(0)})` : 'never');
    console.log(`${label.padEnd(46)} panel gone ${say(spells.panel)}; game covered ${say(spells.game)}; ${[...colours].slice(0, 5).join(', ')} | ${(looks / N).toFixed(0)} looks each, at most ${gap.toFixed(0)} ms apart`);
  };
  const redraw = (w) => w.webContents.executeJavaScript('document.querySelector("#n").textContent++, 0').catch(() => {});
  let w = await make();
  await test('nothing', w, () => {});
  await test('the page changes something', w, redraw);
  await test('clicks on: setIgnoreMouseEvents(false)', w, () => w.setIgnoreMouseEvents(false), { back: async () => { w.setIgnoreMouseEvents(true); await redraw(w); await sleep(60); } });
  await test('clicks on, and the page changes 30 ms later', w, async () => { w.setIgnoreMouseEvents(false); await sleep(30); redraw(w); }, { back: async () => { w.setIgnoreMouseEvents(true); await redraw(w); await sleep(60); } });
  w.setIgnoreMouseEvents(false); await redraw(w); await sleep(60);
  await test('clicks off: setIgnoreMouseEvents(true)', w, () => w.setIgnoreMouseEvents(true), { back: async () => { w.setIgnoreMouseEvents(false); await redraw(w); await sleep(60); } });
  w.setIgnoreMouseEvents(true); await redraw(w); await sleep(60);
  await test('showInactive() again', w, () => w.showInactive());
  await test('setAlwaysOnTop() again', w, () => w.setAlwaysOnTop(true, 'screen-saver'));
  await test('setBounds() twice to the same', w, () => { w.setBounds(bounds); w.setBounds(bounds); });
  await test('focus()', w, () => w.focus(), { back: async () => { w.blur(); } });
  await test('protection off again', w, () => w.setContentProtection(false));
  await test('protection on, off after 35 ms', w, async () => { w.setContentProtection(true); await sleep(35); w.setContentProtection(false); });
  await test('protection on, off after 100 ms', w, async () => { w.setContentProtection(true); await sleep(100); w.setContentProtection(false); });
  await test('hide(), showInactive() after 60 ms', w, async () => { w.hide(); await sleep(60); w.showInactive(); });
  await test('hide(), showInactive() and on top', w, async () => { w.hide(); await sleep(60); w.showInactive(); w.setAlwaysOnTop(true, 'screen-saver'); });
  w.setIgnoreMouseEvents(true); child.kill(); hands.stdin.end(); app.exit(0);
});
