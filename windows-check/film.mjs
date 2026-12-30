// Films what the player sees when they press the key, frame by frame. Usage: node film.mjs <name> <folder of the app>
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import readline from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { startMockApi } from '../test/mock-api.js'; import { startMockTrade } from '../test/mock-trade.js';
const here = import.meta.dirname, [name, folder] = process.argv.slice(2), PORT = name === 'old' ? 9461 : 9462;
const shots = path.join(here, 'film'); fs.mkdirSync(shots, { recursive: true }); const children = [];
const done = (code) => { for (const c of children) try { c.kill(); } catch {} process.exit(code); };
process.on('uncaughtException', (e) => { console.log(e.stack); done(1); }); process.on('unhandledRejection', (e) => { console.log(e?.stack ?? e); done(1); }); setTimeout(() => { console.log('time limit'); done(1); }, 80_000).unref();
const until = async (what, test, ms = 20_000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) { try { const v = await test(); if (v) return v; } catch {} } throw new Error(`timed out waiting for ${what}`); };
const hands = spawn(path.join(here, 'hands.exe'), { stdio: ['pipe', 'pipe', 'inherit'] }); children.push(hands);
const answers = readline.createInterface({ input: hands.stdout })[Symbol.asyncIterator](); const ask = async (c) => { hands.stdin.write(`${c}\n`); return (await answers.next()).value; };
const move = (x, y) => ask(`move ${x} ${y}`);
const press = async () => { const at = Date.now(); await ask('down 17'); await sleep(20); await ask('down 68'); await sleep(50); await ask('up 68'); await sleep(20); await ask('up 17'); return at; };
await ask('size 1920 1080');
const data = path.join(os.tmpdir(), `film-${name}-${Date.now()}`); fs.mkdirSync(data, { recursive: true }); fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ offersInPanel: true }));
const picture = path.join(here, 'pictures/ring-1080.png'), list = path.join(here, 'film.txt'); fs.writeFileSync(list, `1007 680 80 50 ${picture}\n1007 730 80 50 ${path.join(here, 'pictures/ring2.png')}`);
const api = await startMockApi(), trade = await startMockTrade(); trade.wait = 350; // about what the real one takes
const electron = path.join(here, '../node_modules/electron/dist/electron.exe');
children.push(spawn(electron, [`--remote-debugging-port=${PORT}`, '--remote-allow-origins=*', `--user-data-dir=${data}`, path.resolve(folder)], { env: { ...process.env, POE2_OVERLAY_API: api.url, POE2_OVERLAY_TRADE: trade.url }, stdio: 'ignore' }));
const target = await until('the page', async () => (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.url.includes('index.html')), 40_000);
const socket = new WebSocket(target.webSocketDebuggerUrl), waiting = new Map(); let id = 0; await new Promise((r) => { socket.onopen = r; }); socket.onmessage = ({ data: t }) => { const m = JSON.parse(t); waiting.get(m.id)?.(m.result?.result?.value); waiting.delete(m.id); };
const page = (e) => new Promise((r) => { waiting.set(++id, r); socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: e, returnByValue: true } })); });
const mode = () => page('document.body.dataset.mode'); await until('prices', () => page("document.querySelectorAll('#rows .name').length"));
const log = path.join(here, `film-${name}.log`); fs.rmSync(log, { force: true }); children.push(spawn(path.join(here, 'game.exe'), [[log, 'Path of Exile 2', '', list].join('|')], { stdio: 'ignore' })); await sleep(1500);
for (let n = 0; n < 5 && (await ask('front')) !== 'Path of Exile 2'; n++) { await move(12, 1020); await ask('click'); await sleep(700); } console.log(`${name}: in front is ${await ask('front')}`);
const AT = [1032, 705];
async function film(label, act, ms) {
  await ask('film 200 60 700 1000'); await sleep(120); const at = await act(); await sleep(ms);
  const [looks, gap, ...frames] = (await ask(`cut ${path.join(shots, `${name}-${label}`)}`)).split(' ');
  console.log(`\n== ${name}, ${label}: ${looks} looks, at most ${gap} ms apart, panel is now ${await mode()}`);
  console.log(frames.map((f, i) => { const [t, dark] = f.split('/').map(Number); return `${i}:${(t - at).toFixed(0)}ms/${(dark * 100).toFixed(1)}`; }).join('  '));
}
const away = async () => { await ask('down 27'); await ask('up 27'); await move(1300, 950); await until('hidden', async () => (await mode()) === 'hidden'); await sleep(900); if ((await ask('front')) !== 'Path of Exile 2') { await move(12, 1020); await ask('click'); await sleep(500); } await move(...AT); await sleep(400); };
await away(); await film('1-first', press, 3500);
await away(); await press(); await sleep(3000); await move(AT[0] + 12, AT[1] + 4); await sleep(150); await film('2-moved', press, 1200);
await away(); await film('3-quick', async () => { const at = await press(); await press(); return at; }, 1500);
await away(); await press(); await sleep(3000); const before = await page("document.querySelector('#check').textContent"); await move(AT[0], AT[1] + 35); await sleep(250); await film('4-other', press, 3000);
const after = await page("document.querySelector('#check').textContent"); console.log(`4-other: all Elemental Resistances before ${/to all Elemental/.test(before)}, after ${/to all Elemental/.test(after)}, after has Strength ${/Strength/.test(after)}`);
try { console.log(`\n${fs.readFileSync(path.join(data, 'overlay.log'), 'utf8')}`); } catch {}
done(0);
