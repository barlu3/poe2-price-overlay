// Installs the finished setup file on a real Windows machine and uses the app there the way a player
// does, next to a stand-in for the game. Usage: node check.mjs <setup file>
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { startMockApi } from '../test/mock-api.js';

const here = import.meta.dirname, setup = path.resolve(process.argv[2]), wine = Boolean(process.env.ON_WINE);
const shots = path.join(here, 'shots'); fs.mkdirSync(shots, { recursive: true });
const programs = path.join(process.env.LOCALAPPDATA, 'Programs'), data = path.join(process.env.APPDATA, 'PoE2 Price Overlay');
const EXE = 'PoE2 Price Overlay.exe', TITLE = 'PoE2 Price Overlay', PORT = 9460;
const VK = { ctrl: 0x11, esc: 0x1b, enter: 0x0d, arrow: 0x28 };
const ITEM = { perfectChaos: [88, 240], divine: [188, 240], unique: [288, 240] };

// ---- reporting
let section = '', passed = 0; const failed = [], children = [];
const say = (text) => console.log(text);
const part = (name) => { section = name; say(`\n# ${name}`); };
const check = (what, ok, detail = '') => { if (ok) passed++; else failed.push(`${section}: ${what} <<< ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`.slice(0, 600)); say(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `   <<< ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`); };
function finish(problem) {
  if (problem) failed.push(`${section}: stopped by ${problem.stack ?? problem}`);
  try { say(`\n--- overlay.log\n${fs.readFileSync(path.join(data, 'overlay.log'), 'utf8')}`); } catch {}
  // The machine this was written on can read this log, but not GitHub's file storage.
  if (!wine) for (const f of fs.readdirSync(shots)) for (const piece of fs.readFileSync(path.join(shots, f), 'base64').match(/.{1,3000}/g)) say(`PICTURE ${f} ${piece}`);
  const line = `${passed} ok, ${failed.length} failed`; say(`\n${line}`);
  for (const f of failed) say(`::error title=Windows check::${f.replaceAll('%', '%25').replaceAll('\r', '').replaceAll('\n', '%0A')}`);
  say(`::notice title=Windows check::${line}`);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `**${line}**\n\n${failed.map((f) => `- ${f}`).join('\n')}\n`);
  for (const c of children) try { c.kill(); } catch {}
  process.exit(failed.length ? 1 : 0);
}
process.on('uncaughtException', finish); process.on('unhandledRejection', finish);
setTimeout(() => finish(new Error('the time limit')), wine ? 170_000 : 280_000).unref();
async function until(what, test, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(40)) { try { const v = await test(); if (v) return v; } catch {} }
  throw new Error(`timed out waiting for ${what}`);
}
const soon = (test, ms = 2500) => until('it', test, ms).then(() => true, () => false);

// ---- keys, mouse, screen and clipboard, through hands.exe
const hands = spawn(path.join(here, 'hands.exe'), { stdio: ['pipe', 'pipe', 'inherit'] }); children.push(hands);
const answers = readline.createInterface({ input: hands.stdout })[Symbol.asyncIterator]();
const ask = async (command) => { hands.stdin.write(`${command}\n`); return (await answers.next()).value; };
const move = async ([x, y]) => { await ask(`move ${x} ${y}`); await sleep(150); };
const clickAt = async (at) => { await move(at); await ask('click'); await sleep(200); };
const code = (key) => VK[key] ?? key.toUpperCase().charCodeAt(0);
const press = async (key, hold = 30) => { await ask(`down ${code(key)}`); await sleep(hold); await ask(`up ${code(key)}`); await sleep(20); };
const type = async (text) => { for (const letter of text) await press(letter, 15); };
async function tap(combo, hold = 80) {
  const keys = combo.split('+'), mods = keys.slice(0, -1), last = code(keys.at(-1));
  for (const m of mods) await ask(`down ${code(m)}`);
  await sleep(25); await ask(`down ${last}`);
  // A real keyboard repeats a key that is held down.
  for (const end = Date.now() + hold, start = Date.now() + 500; Date.now() < end; await sleep(Math.min(33, Math.max(1, end - Date.now())))) if (Date.now() > start) await ask(`down ${last}`);
  await ask(`up ${last}`); await sleep(25);
  for (const m of mods.reverse()) await ask(`up ${code(m)}`);
}
const windows = async () => (await ask('windows')).split('\t').filter(Boolean).map((w) => { const [title, area, ...flags] = w.split('|'); return { title, area: area.split(',').map(Number), flags }; });
const shot = (name) => ask(`shot ${path.join(shots, `${name}.jpg`)}`);

// ---- the stand-in game
const marks = {};
const lines = (name = 'game') => { try { return fs.readFileSync(path.join(here, `${name}.log`), 'utf8').split(/\r?\n/).filter(Boolean); } catch { return []; } };
const mark = (name = 'game') => { marks[name] = lines(name).length; }, received = (name = 'game') => lines(name).slice(marks[name] ?? 0);
const gameHasFocus = () => lines().filter((l) => l === 'focus' || l === 'blur').at(-1) === 'focus';
async function startGame(name = 'game', title = 'Path of Exile 2', area) {
  fs.rmSync(path.join(here, `${name}.log`), { force: true }); marks[name] = 0;
  const child = spawn(path.join(here, 'game.exe'), [[path.join(here, `${name}.log`), title, area].filter(Boolean).join('|')], { stdio: 'ignore' }); children.push(child);
  await until(title, () => lines(name).some((l) => l.startsWith('client')));
  return child;
}
const stop = (child) => new Promise((resolve) => { if (child.exitCode !== null || child.signalCode) return resolve(); child.once('exit', resolve); child.kill(); });
// The only keys the game may see are the app's own Ctrl+C, and Ctrl itself.
const clean = (keys) => !keys.some((k) => /^down (?!43 ctrl|11)/.test(k));

// ---- the app's page, through Chromium's debugging port
let page;
async function connect() {
  const target = await until('the page', async () => (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.url.includes('index.html')), 40_000);
  const socket = new WebSocket(target.webSocketDebuggerUrl), waiting = new Map(); let id = 0;
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('no connection to the page')); });
  socket.onmessage = ({ data: text }) => { const m = JSON.parse(text); waiting.get(m.id)?.(m); waiting.delete(m.id); };
  page = (fn) => new Promise((resolve) => { waiting.set(++id, (m) => resolve(m.result?.result?.value)); socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: `(${fn})()`, returnByValue: true } })); });
}
const ui = () => page(() => ({
  mode: document.body.dataset.mode, card: document.querySelector('#card').innerText, search: document.querySelector('#search').value, focus: document.activeElement.id,
  selected: document.querySelector('tr[aria-selected="true"] .name')?.innerText ?? null, quantity: document.querySelector('#quantity')?.value ?? null,
  box: ['card', 'panel'].map((name) => { const r = document.getElementById(name).getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }), ratio: devicePixelRatio, view: [innerWidth, innerHeight],
  rows: [...document.querySelectorAll('#rows .name')].map((e) => e.innerText), notices: document.querySelector('#notices').innerText, footer: document.querySelector('footer').innerText,
}));
const mode = (wanted, ms) => soon(async () => (await ui()).mode === wanted, ms);
/** Share of the card or table that is really visible on the screen, going by its background colour. */
async function onScreen(index) {
  const s = await ui(), overlay = (await windows()).find((w) => w.title === TITLE); if (!overlay) return 0;
  const [x, y, w, h] = s.box[index].map((v) => Math.round(v * s.ratio)); return Number(await ask(`fill ${overlay.area[0] + x} ${overlay.area[1] + y} ${w} ${h}`));
}
/** Waits for that, because the first picture after a window appears takes a moment. */
const visible = (index, share) => soon(async () => await onScreen(index) > share, 2500);
/** Distance from a point on the screen to the card, in the page's own pixels. */
async function fromCard([x, y]) {
  const s = await ui(), overlay = (await windows()).find((w) => w.title === TITLE); if (!overlay) return Infinity;
  const [left, top, w, h] = s.box[0].map((v) => v * s.ratio), dx = overlay.area[0] + left - x, dy = overlay.area[1] + top - y;
  return Math.round(Math.hypot(Math.max(dx, 0, -(dx + w)), Math.max(dy, 0, -(dy + h))) / s.ratio);
}
const overlayAboveGame = async () => { const order = (await windows()).map((w) => w.title); return order.includes(TITLE) && order.indexOf(TITLE) < order.indexOf('Path of Exile 2'); };
const kill = () => { try { execFileSync('taskkill', ['/f', '/t', '/im', EXE], { stdio: 'ignore' }); } catch {} };
const find = (dir, test) => { try { return fs.readdirSync(dir, { recursive: true }).map(String).filter(test).map((f) => path.join(dir, f)); } catch { return []; } };

// ---- what a player does
const [W, H] = (await ask('size 1920 1080')).split(' ').map(Number), NOTHING = [Math.round(W * 0.62), Math.round(H * 0.72)], BESIDE = [12, H - 60];
say(`screen ${W}x${H}, ${wine ? 'Wine' : execFileSync('cmd', ['/c', 'ver'], { encoding: 'utf8' }).trim()}`);

part('installing');
const began = Date.now(); execFileSync(setup, wine ? ['/S'] : [], { timeout: 120_000, stdio: 'ignore' });
const exe = await until('the installed program', () => find(programs, (f) => f.endsWith(EXE) && !/Uninstall/.test(f))[0], 30_000);
check('needs no questions and installs for this user', exe.startsWith(programs), exe); say(`     ${((Date.now() - began) / 1000).toFixed(0)} s, ${exe}`);
const links = [...find(path.join(process.env.USERPROFILE, 'Desktop'), (f) => f.endsWith('Overlay.lnk')), ...find(path.join(process.env.APPDATA, 'Microsoft/Windows/Start Menu'), (f) => f.endsWith('Overlay.lnk'))];
check('adds desktop and Start menu shortcuts', links.length === 2, links);
if (!wine) {
  const { author } = JSON.parse(fs.readFileSync(path.join(here, '../package.json'), 'utf8'));
  const listed = execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', '/s', '/v', 'Publisher'], { encoding: 'utf8' });
  const company = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item -LiteralPath '${exe}').VersionInfo.CompanyName`], { encoding: 'utf8' }).trim();
  check('names the author as the publisher', listed.includes(author) && company === author, [listed, company]);
}

if (!wine) {
  part('first start, with real prices');
  check('the table opens by itself', await soon(async () => (await windows()).some((w) => w.title === TITLE), 40_000), await windows());
  const count = await until('prices', () => JSON.parse(fs.readFileSync(path.join(data, 'prices.json'), 'utf8')).dataset.items.length, 45_000).catch(() => 0);
  check('real prices arrive', count > 500, count); say(`     ${count} items`); await sleep(5000); await shot('1-first-start');
  kill(); await sleep(1500);
}
fs.rmSync(data, { recursive: true, force: true });

part('with the game');
const api = await startMockApi();
async function startApp() {
  children.push(spawn(exe, [`--remote-debugging-port=${PORT}`, '--remote-allow-origins=*', ...(wine ? ['--no-sandbox', '--disable-gpu'] : [])], { env: { ...process.env, POE2_OVERLAY_API: api.url }, stdio: 'ignore' }));
  await connect(); await until('prices', async () => (await ui()).rows.length, 30_000);
}
await startApp();
check('the table is up before the game runs', await soon(async () => (await ui()).mode === 'table' && await onScreen(1) > 0.4, 6000), [(await ui()).mode, await onScreen(1)]);
// Windows may refuse to bring a program to the front that a script started. A click always works.
const enterGame = async () => { const child = await startGame(); await sleep(600); for (let n = 0; n < 4 && !gameHasFocus(); n++) { await clickAt(BESIDE); await sleep(700); } return child; };
let game = await enterGame();
check('the overlay hides when the game takes over', await mode('hidden', 6000), await ui()); await sleep(600);
check('the game has the focus', gameHasFocus() && await ask('front') === 'Path of Exile 2', [await ask('front'), lines()]);

part('hotkey over an item');
await ask('copy my own clipboard'); mark(); await move(ITEM.perfectChaos); await tap('ctrl+g');
check('shows the card', await mode('card'), await ui()); await sleep(300);
let s = await ui(), got = received(), seen = await visible(0, 0.7), away = await fromCard(ITEM.perfectChaos);
check('with the right item and stack', s.card.includes('Perfect Chaos Orb') && s.card.includes('Stack of 7'), s.card);
check('really visible on the screen, above the game', seen && await overlayAboveGame(), [await onScreen(0), await windows()]); check('right next to the cursor', away <= 50, away); await shot('2-card');
check('the game keeps the focus', gameHasFocus() && await ask('front') === 'Path of Exile 2', await ask('front'));
check('the game got one clean Ctrl+C', got.filter((k) => k === 'down 43 ctrl').length === 1 && clean(got), got);
check('my clipboard text is back', await soon(async () => await ask('paste') === 'my own clipboard'), await ask('paste'));
mark(); await clickAt([ITEM.perfectChaos[0] + 28, ITEM.perfectChaos[1] + 32]); check('clicks still reach the game', received().some((l) => l.startsWith('click')), received());

part('same item again');
await move(ITEM.perfectChaos); await tap('ctrl+g');
check('opens the table', await mode('table'), (await ui()).mode); await sleep(400); s = await ui(); seen = await visible(1, 0.4);
check('with the item and its stack', s.selected === 'Perfect Chaos Orb' && s.quantity === '7', [s.selected, s.quantity]);
check('really visible on the screen', seen, await onScreen(1)); await shot('3-table');
check('Windows gave it the focus', await ask('front') === TITLE && !gameHasFocus(), await ask('front'));

part('hotkey while the table is open');
mark(); await tap('ctrl+g'); check('closes the table', await mode('hidden')); await sleep(400);
check('the game has the focus again', gameHasFocus() && await ask('front') === 'Path of Exile 2', await ask('front'));
check('no stray keys reach the game', clean(received()), received());
mark(); await press('x'); await sleep(150); check('Ctrl is not stuck', received().includes('down 58'), received());

part('hotkey over nothing, then searching');
await move(NOTHING); await tap('ctrl+g'); check('opens the table', await mode('table')); await sleep(300); s = await ui();
check('ready to search', s.focus === 'search' && s.selected === null, [s.focus, s.selected]);
mark(); await type('omen'); await sleep(400); s = await ui();
check('typing goes to the search box, not the game', s.search === 'omen' && s.rows.length === 3 && !received().some((k) => k.startsWith('down')), [s.search, s.rows, received()]); await shot('4-search');
await press('arrow'); await press('enter'); await sleep(100); await type('25'); await sleep(250); s = await ui();
check('arrow, Enter, number works out a stack', s.quantity === '25' && s.selected === s.rows[1], [s.quantity, s.selected]);
mark(); await press('esc'); const hidden = await mode('hidden'); await sleep(400);
check('Esc goes back to the game', hidden && gameHasFocus() && await ask('front') === 'Path of Exile 2', await ask('front')); check('which sees no key press', clean(received()), received());
await tap('ctrl+g'); await mode('table'); await sleep(300); mark(); await clickAt(BESIDE); const closed = await mode('hidden'); await sleep(400);
check('a click beside the table closes it', closed && gameHasFocus(), [closed, lines().slice(-6)]); check('without clicking in the game', !received().some((k) => k.startsWith('click')), received());

part('quick double taps');
const reset = async () => { await move(NOTHING); if ((await ui()).mode === 'table') await press('esc'); await mode('hidden'); await sleep(1300); mark(); };
for (const gap of [40, 100, 200]) for (let n = 1; n <= 3; n++) {
  await reset(); await move(ITEM.divine); mark(); await tap('ctrl+g', 45); await sleep(gap); await tap('ctrl+g', 45); await sleep(700); s = await ui(); const front = await ask('front');
  check(`${gap} ms apart, try ${n}: table with the item and the focus`, s.mode === 'table' && s.selected === 'Divine Orb' && front === TITLE, [s.mode, s.selected, front]);
  check(`${gap} ms apart, try ${n}: no stray keys`, clean(received()), received());
}

part('ten cards in a row');
await reset(); const waits = [];
for (let n = 0; n < 10; n++) {
  await move(NOTHING); await mode('hidden'); await sleep(250); await move(ITEM[n % 2 ? 'divine' : 'perfectChaos']);
  const start = Date.now(); await tap('ctrl+g', 45); await mode('card'); const drawn = Date.now() - start; waits.push(await visible(0, 0.7) ? `${drawn}/${Date.now() - start}` : 'never');
}
check('every one shows up on the screen', !waits.includes('never'), waits); say(`     milliseconds from the key press until the page has it / until it is on the screen: ${waits.join(' ')}`);

part('holding Ctrl and going through items');
if (!wine) { // Wine lets go of a Ctrl key that a program holds down as soon as the mouse moves
await reset(); await ask(`down ${VK.ctrl}`); const cards = [];
for (const item of ['divine', 'unique', 'perfectChaos']) { await move(ITEM[item]); await press('g', 70); await sleep(500); cards.push((await ui()).card.split('\n').find((l) => l.length > 1)); }
await ask(`up ${VK.ctrl}`); check('each one gets its own card', cards.join() === 'Divine Orb,Mageblood,Perfect Chaos Orb', cards); check('no stray keys reach the game', clean(received()), received());
}
await reset(); await move(ITEM.divine); await tap('ctrl+g', 1800); await sleep(300); check('holding the hotkey down shows just the card', (await ui()).mode === 'card' && clean(received()), [(await ui()).mode, received()]);

part('another program in front');
await reset(); await startGame('other', 'Some editor', `${Math.round(W * 0.45)},200,${Math.round(W * 0.4)},400`); await sleep(500); await clickAt([Math.round(W * 0.65), 450]); mark('other'); await tap('ctrl+g'); await sleep(500);
check('gets the key itself', received('other').includes('down 47 ctrl'), received('other')); check('and no overlay appears', (await ui()).mode === 'hidden', (await ui()).mode);
await clickAt([300, H - 120]); await move(ITEM.divine); await tap('ctrl+g'); check('the hotkey works again back in the game', await mode('card'), await ui());

const scaled = Number(await ask('scale 2'));
if (scaled === 144 || wine) {
  part(`with Windows display scaling at ${Math.round(scaled / 0.96)}%`);
  kill(); await stop(game); await sleep(1500); await startApp(); s = await ui();
  const inside = ([x, y, w, h], [vw, vh]) => x >= 0 && y >= 0 && x + w <= vw + 1 && y + h <= vh + 1;
  check('the page follows the scaling', s.ratio === scaled / 96, s.ratio); check('the whole table fits on the screen', await visible(1, 0.4) && inside(s.box[1], s.view), [s.box[1], s.view]);
  game = await enterGame(); check('hides for the game', await mode('hidden', 6000) && gameHasFocus(), (await ui()).mode); await sleep(600);
  await move(ITEM.perfectChaos); mark(); await tap('ctrl+g'); check('shows the card', await mode('card')); seen = await visible(0, 0.7); away = await fromCard(ITEM.perfectChaos);
  check('visible, right next to the cursor', seen && away <= 50, [await onScreen(0), away]); check('the game keeps the focus and sees one clean Ctrl+C', gameHasFocus() && received().filter((k) => k === 'down 43 ctrl').length === 1 && clean(received()), received()); await shot('5-scaled-card');
  await tap('ctrl+g'); check('then the table, with the focus', await mode('table') && await visible(1, 0.4) && await ask('front') === TITLE, [(await ui()).mode, await ask('front')]); await shot('6-scaled-table');
  await press('esc'); check('Esc goes back to the game', await mode('hidden') && await soon(gameHasFocus), (await ui()).mode); await ask('scale 0');
} else say(`\n# display scaling cannot be changed on this machine (${scaled})`);

part('uninstalling');
kill(); await sleep(1500);
const uninstaller = find(path.dirname(exe), (f) => /^Uninstall.*\.exe$/.test(f))[0]; check('has an uninstaller', Boolean(uninstaller)); execFileSync(uninstaller, ['/S'], { timeout: 60_000, stdio: 'ignore' });
check('removes the program', await soon(() => !fs.existsSync(exe), 25_000)); check('and its shortcuts', await soon(() => links.every((l) => !fs.existsSync(l)), 10_000), links);
finish();
