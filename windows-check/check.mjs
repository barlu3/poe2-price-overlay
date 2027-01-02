// Installs the finished setup file on a real Windows machine and uses the app there the way a player
// does, next to a stand-in for the game. Usage: node check.mjs <setup file>
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { startMockApi } from '../test/mock-api.js';
import { startMockTrade } from '../test/mock-trade.js';

const here = import.meta.dirname, setup = path.resolve(process.argv[2]), wine = Boolean(process.env.ON_WINE);
const shots = path.join(here, 'shots'); fs.mkdirSync(shots, { recursive: true });
const programs = path.join(process.env.LOCALAPPDATA, 'Programs'), data = path.join(process.env.APPDATA, 'PoE2 Price Overlay');
const EXE = 'PoE2 Price Overlay.exe', TITLE = 'PoE2 Price Overlay', PORT = Number(process.env.CHECK_PORT || 9460);
const VK = { ctrl: 0x11, alt: 0x12, tab: 0x09, esc: 0x1b, enter: 0x0d, arrow: 0x28, f8: 0x77 };
// Real screenshots with an item's tooltip, from the documentation of Exiled Exchange 2 (MIT), and where the cursor is in them
const PICTURES = { unique: ['UniqueCheck.png', 1122, 637], currency: ['CurrencyCheck.png', 944, 660], gem: ['GemCheck.png', 1290, 600], ring: ['ring-1080.png', 1032, 705] };
const FROM = 'https://raw.githubusercontent.com/Kvan7/Exiled-Exchange-2/a025aebee21c7cda8076186806df482bba791204/docs/reference-images/';
const ONLY = process.env.ONLY; // "new" for the parts about pictures of the game, "old" for all others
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
setTimeout(() => finish(new Error('the time limit')), wine ? 320_000 : 640_000).unref();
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
async function startGame(name = 'game', title = 'Path of Exile 2', area = '', list = '') {
  fs.rmSync(path.join(here, `${name}.log`), { force: true }); marks[name] = 0;
  const child = spawn(path.join(here, 'game.exe'), [[path.join(here, `${name}.log`), title, area, list].join('|')], { stdio: 'ignore' }); children.push(child);
  await until(title, () => lines(name).some((l) => l.startsWith('client')));
  if (list) for (const l of lines(name)) if (l.startsWith('no picture')) throw new Error(l);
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
  mode: document.body.dataset.mode, card: document.querySelector('#card').innerText, check: document.querySelector('#check').innerText, search: document.querySelector('#search').value, focus: document.activeElement.id,
  selected: document.querySelector('tr[aria-selected="true"] .name')?.innerText ?? null, quantity: document.querySelector('#quantity')?.value ?? null,
  box: ['card', 'panel', 'check'].map((name) => { const r = document.getElementById(name).getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }), ratio: devicePixelRatio, view: [innerWidth, innerHeight],
  rows: [...document.querySelectorAll('#rows .name')].map((e) => e.innerText), notices: document.querySelector('#notices').innerText, footer: document.querySelector('footer').innerText,
}));
const mode = (wanted, ms) => soon(async () => (await ui()).mode === wanted, ms);
/** Share of the card or table that is really visible on the screen, going by its background colour. */
async function onScreen(index, colour = '') {
  const s = await ui(), overlay = (await windows()).find((w) => w.title === TITLE); if (!overlay) return 0;
  const [x, y, w, h] = s.box[index].map((v) => Math.round(v * s.ratio)); return Number(await ask(`fill ${overlay.area[0] + x} ${overlay.area[1] + y} ${w} ${h} ${colour}`));
}
/** Waits for that, because the first picture after a window appears takes a moment. */
const visible = (index, share, colour) => soon(async () => await onScreen(index, colour) > share, 2500);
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

const list = path.join(here, 'pictures.txt'), pictures = path.join(here, 'pictures'); fs.mkdirSync(pictures, { recursive: true });
for (const [file] of Object.values(PICTURES)) if (!fs.existsSync(path.join(pictures, file))) fs.writeFileSync(path.join(pictures, file), Buffer.from(await (await fetch(FROM + file)).arrayBuffer()));
fs.writeFileSync(list, Object.values(PICTURES).map(([file, x, y]) => `${x - 25} ${y - 25} 50 50 ${path.join(pictures, file)}`).join('\n'));

part('with the game');
const api = await startMockApi(), trade = await startMockTrade();
let app;
async function startApp() {
  children.push(app = spawn(exe, [`--remote-debugging-port=${PORT}`, '--remote-allow-origins=*', ...(wine ? ['--no-sandbox', '--disable-gpu'] : [])], { env: { ...process.env, POE2_OVERLAY_API: api.url, POE2_OVERLAY_TRADE: trade.url }, stdio: 'ignore' }));
  await connect(); await until('prices', async () => (await ui()).rows.length, 30_000);
}
await startApp();
check('the table is up before the game runs', await soon(async () => (await ui()).mode === 'table' && await onScreen(1) > 0.4, 6000), [(await ui()).mode, await onScreen(1)]);
// Windows may refuse to bring a program to the front that a script started. A click always works.
const enterGame = async () => { const child = await startGame('game', 'Path of Exile 2', '', list); await sleep(600); for (let n = 0; n < 4 && !gameHasFocus(); n++) { await clickAt(BESIDE); await sleep(700); } return child; };
let game = await enterGame();
check('the overlay hides when the game takes over', await mode('hidden', 6000), await ui()); await sleep(600);
check('the game has the focus', gameHasFocus() && await ask('front') === 'Path of Exile 2', [await ask('front'), lines()]);

const reset = async () => { await move(NOTHING); if ((await ui()).mode === 'table') await press('esc'); await mode('hidden'); await sleep(1300); mark(); };
let s, got, seen, away;
if (ONLY !== 'new') {
part('hotkey over an item');
await ask('copy my own clipboard'); mark(); await move(ITEM.perfectChaos); await tap('ctrl+g');
check('shows the card', await mode('card'), await ui()); await sleep(300);
s = await ui(), got = received(), seen = await visible(0, 0.7), away = await fromCard(ITEM.perfectChaos);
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

}
const K = H / 1080, POINT = Object.fromEntries(Object.entries(PICTURES).map(([name, [, x, y]]) => [name, [Math.round(x * K), Math.round(y * K)]]));
const TOOLTIP = { unique: [833, 263, 567, 316], currency: [725, 465, 422, 165], gem: [746, 157, 640, 430], ring: [750, 350, 565, 325] }, BLACK = '14 13 12';
const searches = () => trade.requests.filter((r) => r.path.includes('/api/trade2/search/')), pages = () => trade.requests.filter((r) => r.path.startsWith('/trade2/search/')), says = (text, ms = 8000) => soon(async () => { const now = await ui(); return now.mode === 'check' && [text].flat().every((t) => now.check.includes(t)); }, ms);
/** Is the panel beside the tooltip, close to it but not over it? */
async function beside(name) {
  const now = await ui(), overlay = (await windows()).find((w) => w.title === TITLE); if (!overlay) return { ok: false, problem: 'no window' };
  const [x, y, w, h] = now.box[2].map((v) => v * now.ratio), [tx, ty, tw] = TOOLTIP[name].map((v) => v * K), left = overlay.area[0] + x, top = overlay.area[1] + y, gap = Math.max(left - (tx + tw), tx - (left + w));
  const fits = Math.abs(top - ty) < 20 * K || (top < ty && Math.abs(top + h - (H - 8 * now.ratio)) < 4); // a panel that would reach below the window moves up
  const ok = gap > -8 * K && gap < 70 * K && fits && left >= 0 && top >= 0 && left + w <= W && top + h <= H;
  return { ok, gap: Math.round(gap), panel: [left, top, w, h].map(Math.round), tooltip: [tx, ty, tw].map(Math.round) };
}
const SEEN = ["Atziri's Disdain", 'from', 'The cheapest of', 'Live offers are off', 'Rolled 53% overall', '+58 to maximum Mana', '20%', 'Cheapest offer each day', 'again to change the search'], LIVE = ["Atziri's Disdain", '≈', 'Good estimate', 'Rolled 53% overall', 'With any rolls from', 'Demand: ', 'since yesterday', 'with every roll as good', 'Price', 'Seller', 'again to change the search'];
const limits = (query) => query?.stats.flatMap((group) => group.filters).map(({ value }) => value.min).join(' '); // what the search asks for
if (ONLY !== 'old') {
part('value of an item, from a picture of the game');
await reset(); await ask('copy my own clipboard'); mark(); await move(POINT.unique); await sleep(300);
const pressed = Date.now(); await tap('ctrl+d', 45); const seenIt = await says(SEEN), seenIn = Date.now() - pressed;
s = await ui(); check('reads the unique item off the screen, and shows its price and that of the last days', seenIt, s); say(`     after ${seenIn} ms`);
check('beside the tooltip, not over it', (await beside('unique')).ok, await beside('unique')); check('really visible, above the game', await visible(2, 0.5, BLACK) && await overlayAboveGame(), await onScreen(2, BLACK)); await sleep(300); await shot('7-unique');
check('the game keeps the focus and gets neither D nor Ctrl+C', gameHasFocus() && await ask('front') === 'Path of Exile 2' && !received().some((k) => /^down (?!11)/.test(k)), received()); check('the clipboard is not touched', await ask('paste') === 'my own clipboard', await ask('paste'));
mark(); await clickAt(POINT.unique); check('clicks still reach the game', received().some((l) => l.startsWith('click')), received());
await move(NOTHING); check('closes when the cursor leaves the item', await mode('hidden', 1500), (await ui()).mode);
await sleep(600); mark(); await clickAt(NOTHING); check('its window stays over the game, blank and without taking clicks', (await windows()).some((w) => w.title === TITLE) && await overlayAboveGame() && (await onScreen(2, BLACK)) < 0.5 && received().some((l) => l.startsWith('click')), [await windows(), received()]);
await page(() => { window.opened = 0; let last = ''; new MutationObserver(() => { const now = document.body.dataset.mode; if (now === 'check' && last !== 'check') window.opened++; last = now; }).observe(document.body, { attributes: true }); });
await reset(); await move(POINT.unique); await sleep(300); await tap('ctrl+d', 1800); await sleep(900); check('holding the key takes one picture and opens nothing', (await page(() => window.opened)) === 1 && (await ui()).check.includes('Atziri') && !pages().length, [await page(() => window.opened), (await ui()).check, pages().length]);

part('its offers, in the browser');
if (!wine) execFileSync('reg', ['add', 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge', '/v', 'HideFirstRunExperience', '/t', 'REG_DWORD', '/d', '1', '/f'], { stdio: 'ignore' }); // or its welcome screen gets in the way
await page(() => { window.again = []; new MutationObserver(() => { const now = /Opening the trade site…/.exec(document.querySelector('#check').innerText)?.[0]; if (now && now !== window.again.at(-1)) window.again.push(now); }).observe(document.querySelector('#check'), { childList: true, subtree: true }); });
const closeBrowser = async () => { for (const name of ['msedge', 'chrome', 'firefox']) try { execFileSync('taskkill', ['/f', '/t', '/im', `${name}.exe`], { stdio: 'ignore' }); } catch {} await sleep(1200); };
// Alt+Tab is how a player leaves the browser, and it keeps running then. Under Wine there is only a program that asks for the page.
const backToGame = async () => { if (!wine && !gameHasFocus()) { await tap('alt+tab'); await sleep(900); } if (!wine && !gameHasFocus()) { say('     Alt+Tab did not get back to the game'); await closeBrowser(); } for (let n = 0; n < 4 && !gameHasFocus(); n++) { await clickAt(BESIDE); await sleep(700); } };
/** Presses the key twice over the unique, the second time for that long and with the cursor moved that far. */
async function openOffers(hold, [dx, dy] = [0, 0], pause = 1200) {
  await reset(); await move(POINT.unique); await sleep(300); await page(() => { window.again = []; }); const before = pages().length; mark(); await tap('ctrl+d', 45); if (pause > 1000) await says(SEEN); await sleep(pause);
  if (dx) await move([POINT.unique[0] + dx, POINT.unique[1] + dy]); await tap('ctrl+d', hold); const isEditing = await soon(async () => (await ui()).mode === 'edit' && !gameHasFocus(), 8000); await sleep(500); const start = Date.now(); await tap('ctrl+d', hold);
  const isAsked = await soon(() => pages().length === before + 1, 30_000), askedIn = Date.now() - start, isInFront = !wine && await soon(async () => /Mock trade site/.test(await ask('front')), 8000), inFrontIn = Date.now() - start;
  const result = { isEditing, isAsked, isInFront, isClosed: await mode('hidden', wine ? 1 : 2500), front: await ask('front'), again: await page(() => window.again.join(' | ')), game: received().filter((l) => !l.startsWith('client')).join(', ') };
  say(`     asked after ${askedIn} ms, ${isInFront ? `in front after ${inFrontIn} ms` : `not in front but ${result.front || 'something without a title'}`}`); return result;
}
const isDone = (r) => r.isEditing && r.isAsked && r.again.endsWith('Opening the trade site…') && (wine ? !r.isClosed : r.isInFront && r.isClosed), noKeys = (r) => !/down (?!11\b)/.test(r.game);
let r = await openOffers(80); const asksFor = pages()[0] && JSON.parse(pages()[0].query.get('q')); await shot('11-browser');
check(`a second press lets the panel be changed, and a third one opens the trade site${wine ? '' : ' in front of the game'}`, isDone(r), r); check('with a search for exactly this item', asksFor?.query.name === "Atziri's Disdain" && asksFor.query.type === 'Gold Circlet' && asksFor.sort.price === 'asc' && limits(asksFor.query) === '54 15 32' && decodeURIComponent(pages()[0].path).endsWith('/Test League'), [pages()[0]?.path, asksFor]); check('without a stray key in the game', noKeys(r), r.game);
if (wine) check('without a browser, the game gets the focus back after a while', await mode('hidden', 13_000) && await soon(gameHasFocus), [(await ui()).mode, await ask('front')]);
await backToGame(); check('the game goes on as before', gameHasFocus() && await mode('hidden'), await ask('front')); mark(); await press('x'); await sleep(150); check('and Ctrl is not stuck', received().includes('down 58'), received());
for (const [what, ...how] of [['the browser is running already', 80], ['the cursor moved a little over the item', 80, [14, 8]], ['the two presses are 40 ms apart', 45, [0, 0], 40], ['the keys are held for 2.5 seconds', 2500]]) {
  r = await openOffers(...how); if (how[0] > 1000) await shot('11-browser-held'); check(`also when ${what}`, isDone(r) && noKeys(r), r);
  await backToGame(); check('and back', gameHasFocus() && await mode('hidden'), await ask('front')); mark(); await press('x'); await sleep(150); check('without a stuck Ctrl', received().includes('down 58'), received());
}
if (!wine) { await closeBrowser(); await backToGame(); }
check('the app itself never asked the trade site for anything', !searches().length, trade.requests.map((q) => q.path));

part('other things under the cursor');
await reset(); await move(POINT.currency); await sleep(300); await tap('ctrl+d'); check('currency shows its price on the exchange', await says(["Gemcutter's Prism", 'Stack of 15', 'Currency Exchange']), (await ui()).check); await shot('8-currency');
await reset(); await move(POINT.gem); await sleep(300); await tap('ctrl+d'); check('a gem has no price, but offers on the trade site', await says(['Herald of Thunder', 'Live offers are off', 'again to change the search']), (await ui()).check); check('beside its tooltip', (await beside('gem')).ok, await beside('gem')); await shot('9-gem');
await reset(); await move(POINT.ring); await sleep(300); await tap('ctrl+d'); check('a rare item shows what its price depends on', await says(['Cataclysm Turn', 'Rolls', '+105% total Elemental Resistance', 'Live offers are off', 'Open trade site']), (await ui()).check);
const tags = await page(() => [...document.querySelectorAll('#check .line .tier')].map((e) => `${e.innerText} ${getComputedStyle(e).backgroundColor.replace(/[^\d,]/g, '')}`).join(' | ')); check('and the tier of each modifier, the best in yellow', /T1 255,216,77/.test(tags) && /T2 240,160,48/.test(tags), tags); check('beside its tooltip, too', (await beside('ring')).ok, await beside('ring')); await shot('9-ring');
await reset(); await tap('ctrl+d'); check('says so if there is no item', await says('No item found here'), (await ui()).check);
await reset(); await move(ITEM.perfectChaos); await tap('ctrl+g'); check('Ctrl+G still shows its card', await mode('card') && (await ui()).card.includes('Perfect Chaos Orb'), await ui());

part('straight from one item to the next');
// The panel of the last item must be gone from the picture of the next one, however quickly the player goes on.
const NAMES = { unique: "Atziri's Disdain", currency: "Gemcutter's Prism", gem: 'Herald of Thunder', ring: 'Cataclysm Turn' }, logged = () => { try { return fs.readFileSync(path.join(data, 'overlay.log'), 'utf8').split('\n').filter((l) => /not a known item|no item found/.test(l)); } catch { return []; } };
for (const wait of [40, 90, 160]) {
  const wrong = [], took = []; const logBefore = logged().length;
  for (const [from, to] of [['unique', 'gem'], ['gem', 'ring'], ['ring', 'currency'], ['currency', 'unique'], ['unique', 'ring'], ['ring', 'gem']]) {
    await reset(); await move(POINT[from]); await sleep(300); await tap('ctrl+d', 45); if (!await says(NAMES[from])) { wrong.push(`${from}: ${(await ui()).check.slice(0, 80)}`); continue; } await sleep(200);
    await ask(`move ${POINT[to].join(' ')}`); await sleep(wait); const start = Date.now(); await tap('ctrl+d', 45); const ok = await says(NAMES[to], 3000); took.push(Date.now() - start); if (!ok) wrong.push(`${from} -> ${to}: ${(await ui()).mode} ${(await ui()).check.slice(0, 80)}`);
  }
  check(`the next item is right with a press ${wait} ms after the cursor got there`, !wrong.length, [...wrong, ...logged().slice(logBefore)]); say(`     shown after ${took.join(', ')} ms`);
}

part('live offers in the panel, once switched on');
await reset(); await tap('ctrl+g'); await mode('table'); await sleep(400); await page(() => document.querySelector('#settings-button').click()); await sleep(200); check('the switch is off at first', (await page(() => document.querySelector('#offers-in-panel').checked)) === false); await page(() => document.querySelector('#offers-in-panel').click()); await sleep(300); await shot('12-settings');
check('and stays on', (await page(() => document.querySelector('#offers-in-panel').checked)) === true && JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8')).offersInPanel === true);
await page(() => document.querySelector('#checkHotkey').click()); await sleep(200); await tap('f8'); await sleep(300); check('the key can be changed', /F8/.test(await page(() => document.querySelector('#checkHotkey').innerText)), await page(() => document.querySelector('#checkHotkey').innerText));
await press('esc'); await press('esc'); await mode('hidden'); await sleep(600); await move(POINT.unique); await sleep(300); const again = Date.now(); await tap('f8', 45); check('the new key shows the value and the offers', await says(LIVE), [(await ui()).mode, (await ui()).check]); say(`     after ${Date.now() - again} ms`); await sleep(300); await shot('13-live');
const query = searches()[0]?.body.query; check('found with a search for exactly this item', query?.name === "Atziri's Disdain" && query?.type === 'Gold Circlet' && limits(query) === '54 15 32', query); say(`     asked as ${searches()[0]?.headers['user-agent']}`); const before = searches().length;
await reset(); await move(POINT.unique); await sleep(300); await tap('f8', 45); check('looking again shows the same', await says(LIVE), (await ui()).check); check('without searching again', searches().length === before, searches().length - before);
const first = searches().length; await reset(); await move(POINT.ring); await sleep(300); await tap('f8'); check('estimates what a rare item is worth from similar ones', await says(['Cataclysm Turn', '≈', 'estimate. The', 'Demand: ', 'that match cost', 'matches on sale', '+105% total Elemental Resistance', 'Price', 'Match', 'Seller']) && /\d%/.test((await ui()).check), (await ui()).check); check('with a search for its most valuable modifiers', limits(searches()[first]?.body.query) === '95 24 142 11.3', limits(searches()[first]?.body.query)); await shot('13-live-ring');
await reset(); await move(POINT.gem); await sleep(300); await tap('f8'); check('reads a gem and its level', await says(['Herald of Thunder', '≈', 'Listed']) && searches().at(-1).body.query.filters.misc_filters.filters.gem_level.min === 12, [(await ui()).check, searches().at(-1)?.body.query]);
// ---- changing the search with the real mouse and keyboard
const inEditor = (selector, n = 0) => page(`() => { const r = document.querySelectorAll(${JSON.stringify(selector)})[${n}]?.getBoundingClientRect(); return r && [r.x + r.width / 2, r.y + r.height / 2].map((v) => v * devicePixelRatio); }`);
const at = async (selector, n = 0) => { const p = await inEditor(selector, n), o = (await windows()).find((w) => w.title === TITLE); return [Math.round(o.area[0] + p[0]), Math.round(o.area[1] + p[1])]; };
await reset(); await move(POINT.ring); await sleep(300); mark(); await tap('f8'); await says(['Cataclysm Turn', 'that match cost']); await sleep(400); await tap('f8');
check('a second press opens the editor and takes the focus', await soon(async () => (await ui()).mode === 'edit' && !gameHasFocus()), [(await ui()).mode, await ask('front')]); await sleep(400);
await move(NOTHING); await sleep(700); check('it stays when the cursor leaves the item', (await ui()).mode === 'edit', (await ui()).mode);
await move(await at('.line .tier', 0)); await sleep(300); const told = await page(() => { const tip = document.querySelector('#tip'); return tip.hidden ? '' : tip.innerText; }); check('pointing at a tier explains it', told === '+15% to all Elemental Resistances: tier 1 of 5, a suffix. It gives 15–16.', told); await shot('15-tier');
const n0 = searches().length; await clickAt(await at('.line input[type=checkbox]', 1)); await clickAt(await at('.line input[type=number]', 0)); await sleep(150); await press('9'); await press('0'); await sleep(200);
check('ticks and numbers can be changed', JSON.stringify(await page(() => [document.querySelectorAll('.line input[type=checkbox]')[1].checked, document.querySelectorAll('.line input[type=number]')[0].value])) === '[false,"90"]', await page(() => [...document.querySelectorAll('.line input')].map((e) => e.type === 'number' ? e.value : e.checked))); check('without searching by itself', searches().length === n0);
await clickAt(await at('.actions .main')); check('Search asks for just that', await soon(() => searches().length > n0) && limits(searches().at(-1).body.query) === '90 142 11.3', limits(searches().at(-1)?.body.query)); check('and says how many there are', await soon(async () => (await ui()).check.includes('match your search')), (await ui()).check); await sleep(300);
await move(await at('.results tbody tr', 1)); await sleep(300); const details = await page(() => document.querySelector('#offer').hidden ? '' : document.querySelector('#offer').innerText); check('pointing at an offer shows its item', /Sold by Seller/.test(details) && /yours/.test(details), details); await shot('15-editor');
// ---- to the seller of an offer
const offerShown = () => page(() => document.querySelector('#offer').hidden ? '' : document.querySelector('#offer').innerText);
await clickAt(await at('.results tbody tr', 1)); await move(await at('.results tbody tr', 4)); await sleep(150); await move(NOTHING); await sleep(300); check('a click keeps an offer open, wherever the mouse goes', /Travel to the seller’s hideout/.test(await offerShown()) && /Sold by Seller/.test(await offerShown()), await offerShown()); await shot('16-visit');
await press('esc'); await sleep(200); check('Esc closes that first', (await offerShown()) === '' && (await ui()).mode === 'edit', [await offerShown(), (await ui()).mode]);
const pagesBefore = pages().length, searchesBefore = searches().length; await clickAt(await at('.results tbody tr', 1)); await sleep(200); await clickAt(await at('#offer .main')); const visited = await soon(() => pages().length === pagesBefore + 1, 30_000), one = visited && JSON.parse(pages().at(-1).query.get('q')).query;
check('its button opens this one offer on the trade site', one && one.filters.trade_filters.filters.account?.input.startsWith('Seller') && one.type === 'Mock' && one.filters.type_filters.filters.ilvl.min === 82 && one.stats[0].filters.length > 1 && one.stats[0].filters.every((f) => !f.value), one); check('without another search by the app', searches().length === searchesBefore, searches().length - searchesBefore);
if (wine) check('without a browser, the game comes back after a while', await mode('hidden', 13_000) && await soon(gameHasFocus), [(await ui()).mode, await ask('front')]);
else { check('in front of the game, and the panel is gone', await soon(async () => /Mock trade site/.test(await ask('front')), 8000) && await mode('hidden', 2500), [await ask('front'), (await ui()).mode]); await shot('17-visited'); }
await backToGame(); check('the game goes on', gameHasFocus() && await mode('hidden'), await ask('front'));
await reset(); await move(POINT.ring); await sleep(300); await tap('f8'); await says(['Cataclysm Turn']); await sleep(400); await tap('f8'); await soon(async () => (await ui()).mode === 'edit' && !gameHasFocus()); await sleep(300);
await press('esc'); check('Esc goes back to the game', await mode('hidden') && await soon(gameHasFocus), [(await ui()).mode, await ask('front')]); mark(); await press('x'); await sleep(150); check('which gets the keys again, without a stuck Ctrl', received().includes('down 45') || received().includes('down 58'), received());
await reset(); await move(POINT.ring); await sleep(300); await tap('f8'); await says(['Cataclysm Turn']); await sleep(400); await tap('f8'); await soon(async () => (await ui()).mode === 'edit'); await sleep(300); await tap('ctrl+g'); check('Ctrl+G goes on to the table', await mode('table'), (await ui()).mode); await press('esc'); check('and from there back to the game', await mode('hidden') && await soon(gameHasFocus), await ask('front'));
// ---- what if
await reset(); await move(POINT.ring); await sleep(300); await tap('f8'); await says(['Cataclysm Turn']); await sleep(400); await tap('f8'); await soon(async () => (await ui()).mode === 'edit' && !gameHasFocus()); await sleep(300);
const buttons = await page(() => [...document.querySelectorAll('.asked .actions button')].map((e) => e.innerText)); await clickAt(await at('.asked .actions button', buttons.indexOf('What if…')));
check('What if lists the modifiers that the item could get', await soon(async () => (await page(() => document.querySelectorAll('.choose button').length)) > 20), buttons);
mark(); const asked = searches().length; await type('chaos'); await sleep(150); await press('enter'); await sleep(150); await type('life'); await sleep(150); await press('enter'); await sleep(200); const rows = await page(() => [...document.querySelectorAll('.alternative')].map((e) => e.innerText.replace(/\s+/g, ' ')));
check('typing and Enter choose them', rows.length === 2 && /Chaos/.test(rows[0]) && /Life/.test(rows[1]) && searches().length === asked, rows); await press('enter');
const outcomes = () => page(() => [...document.querySelectorAll('.outcome')].map((e) => e.innerText.replace(/\s+/g, ' ')).join(' | ')); check('and Enter compares them', await soon(async () => { const now = await outcomes(); return /\d.*\|.*\d/.test(now) && !/Comparing/.test(now); }, 15_000) && searches().length > asked, await outcomes()); await sleep(200); await shot('18-what-if');
check('the game gets none of these keys', !received().some((k) => k.startsWith('down')), received()); await press('esc'); check('Esc closes the panel as before', await mode('hidden') && await soon(gameHasFocus), (await ui()).mode);
trade.limit = 60; await reset(); await move(POINT.gem); await sleep(300); await tap('f8'); check('an earlier answer needs no request', await says(['Herald of Thunder', '≈']), (await ui()).check); trade.limit = 0;
mark(); await reset(); await move(POINT.unique); await sleep(300); mark(); await tap('ctrl+d'); await sleep(700); check('the old key belongs to the game again', (await ui()).mode === 'hidden' && received().includes('down 44 ctrl'), [(await ui()).mode, received()]);

part('signing in to the trade site');
const restart = async () => { kill(); await stop(game); await sleep(1500); await startApp(); game = await enterGame(); await mode('hidden', 6000); await sleep(600); };
const account = () => page(() => [!document.querySelector('#settings').hidden, document.querySelector('#account-state').textContent, document.querySelector('#account-button').textContent].join('|'));
const pressAccount = async () => { await reset(); await tap('ctrl+g'); await mode('table'); await sleep(400); if (!(await account()).startsWith('true')) await clickAt(await at('#settings-button')); await sleep(200); await clickAt(await at('#account-button')); };
const saved = () => JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8')).isSignedIn;
const cookieFiles = () => find(data, (f) => /Cookies/.test(f)).map((f) => fs.readFileSync(f, 'latin1')).join('');
const loginWindow = async () => (await windows()).find((w) => w.title.endsWith('Sign in'));
async function onLoginPage(expression) {
  const target = await until('the login page', async () => (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.url.startsWith(trade.url)));
  const socket = new WebSocket(target.webSocketDebuggerUrl); await new Promise((resolve) => { socket.onopen = resolve; });
  const answer = new Promise((resolve) => { socket.onmessage = ({ data: text }) => resolve(JSON.parse(text).result?.result?.value); });
  socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } })); const value = await answer; socket.close(); return value;
}
trade.wantsLogin = true; await restart(); await move(POINT.ring); await sleep(300); await tap('f8');
check('a refused search says how to sign in', await says(['refuses even small searches', 'To sign in, open the settings']), (await ui()).check); await shot('18-refused');
await pressAccount(); check('the button opens a window in front', await soon(async () => (await loginWindow()) && /Sign in$/.test(await ask('front')), 8000), [await ask('front'), await windows()]);
check('with the login page', await soon(async () => (await onLoginPage('document.title')) === 'Mock login', 8000)); check('without access to the app', (await onLoginPage('[typeof bridge, typeof require, typeof process].join()')) === 'undefined,undefined,undefined'); await sleep(400); await shot('19-login');
await onLoginPage("document.querySelector('input').value = 'hunter2'; setTimeout(() => document.querySelector('button').click()); 1");
check('it closes by itself after signing in, and the settings say so', await soon(async () => (await account()) === 'true|Trade site: signed in|Sign out' && !(await loginWindow()), 8000) && saved() === true, [await account(), saved(), await windows()]); await sleep(400); await shot('20-signed-in');
await press('esc'); await press('esc'); await mode('hidden'); await sleep(400); await move(POINT.ring); await sleep(300); await tap('f8'); check('then the same item gets its value right away', await says(['Cataclysm Turn', '≈']), (await ui()).check);
const sent = () => trade.requests.at(-1).headers.cookie ?? ''; check('with a search that carries the login and nothing else', sent() === 'POESESSID=player', sent());
await restart(); check('still signed in after a restart', saved() === true, saved()); await move(POINT.ring); await sleep(300); await tap('f8'); check('and searches still work', await says(['Cataclysm Turn', '≈']) && sent() === 'POESESSID=player', [(await ui()).check, sent()]);
kill(); await sleep(1500); const onDisk = cookieFiles(); check('the cookie is on the disk, but encrypted', onDisk.includes('POESESSID') && (wine || !onDisk.includes('player')), [onDisk.length, onDisk.includes('POESESSID'), onDisk.includes('player')]);
const everything = find(data, () => true).filter((f) => { try { return fs.readFileSync(f, 'latin1').includes('hunter2'); } catch { return false; } }); check('the password is nowhere', !everything.length, everything);
await restart(); await pressAccount(); check('Sign out works', await soon(async () => (await account()).endsWith('|Trade site account|Sign in…') && saved() === false), [await account(), saved()]);
await press('esc'); await press('esc'); await mode('hidden'); await sleep(300); await move(POINT.ring); await sleep(300); await tap('f8'); check('and searches go without it', await says(['refuses even small searches']) && !sent().includes('player'), [(await ui()).check, sent()]);
kill(); await sleep(1500); check('no login is left on the disk', !/POESESSID.{0,80}player/s.test(cookieFiles())); say(`     visitor cookies: ${(cookieFiles().match(/POESESSID/g) ?? []).length}`);
trade.wantsLogin = false; await restart();
}

if (ONLY !== 'new') {
part('another program in front');
await reset(); const other = await startGame('other', 'Some editor', `${Math.round(W * 0.45)},200,${Math.round(W * 0.4)},400`); await sleep(500); await clickAt([Math.round(W * 0.65), 450]); mark('other'); await tap('ctrl+g'); await sleep(500);
check('gets the key itself', received('other').includes('down 47 ctrl'), received('other')); check('and no overlay appears', (await ui()).mode === 'hidden', (await ui()).mode);
await clickAt([300, H - 120]); await move(ITEM.divine); await tap('ctrl+g'); check('the hotkey works again back in the game', await mode('card'), await ui());
await stop(other); // or it would cover the tooltip in the next picture
}

const scaled = ONLY === 'new' ? 0 : Number(await ask('scale 2'));
if (ONLY !== 'new' && (scaled === 144 || wine)) {
  part(`with Windows display scaling at ${Math.round(scaled / 0.96)}%`);
  kill(); await stop(game); await sleep(1500); await startApp(); s = await ui();
  const inside = ([x, y, w, h], [vw, vh]) => x >= 0 && y >= 0 && x + w <= vw + 1 && y + h <= vh + 1;
  check('the page follows the scaling', s.ratio === scaled / 96, s.ratio); check('the whole table fits on the screen', await visible(1, 0.4) && inside(s.box[1], s.view), [s.box[1], s.view]);
  game = await enterGame(); check('hides for the game', await mode('hidden', 6000) && gameHasFocus(), (await ui()).mode); await sleep(600);
  await move(ITEM.perfectChaos); mark(); await tap('ctrl+g'); check('shows the card', await mode('card')); seen = await visible(0, 0.7); away = await fromCard(ITEM.perfectChaos);
  check('visible, right next to the cursor', seen && away <= 50, [await onScreen(0), away]); check('the game keeps the focus and sees one clean Ctrl+C', gameHasFocus() && received().filter((k) => k === 'down 43 ctrl').length === 1 && clean(received()), received()); await shot('5-scaled-card');
  await tap('ctrl+g'); check('then the table, with the focus', await mode('table') && await visible(1, 0.4) && await ask('front') === TITLE, [(await ui()).mode, await ask('front')]); await shot('6-scaled-table');
  await press('esc'); check('Esc goes back to the game', await mode('hidden') && await soon(gameHasFocus), (await ui()).mode);
  await reset(); await move(POINT.unique); await sleep(300); await tap(ONLY === 'old' ? 'ctrl+d' : 'f8'); check('the value of an item, too', await says(ONLY === 'old' ? SEEN : LIVE) && (await beside('unique')).ok, [(await ui()).check, await beside('unique')]); await shot('10-scaled-unique'); await ask('scale 0');
} else say(`\n# display scaling cannot be changed on this machine (${scaled})`);

part('quitting');
page(() => { document.querySelector('#quit').click(); }); check('the app ends by itself', await soon(() => app.exitCode === 0, 8000), app.exitCode);
const complaints = fs.readFileSync(path.join(data, 'overlay.log'), 'utf8').split('\n').filter((l) => /^\s+at |Error/.test(l)); check('nothing went wrong inside the app', !complaints.length, complaints);

part('uninstalling');
kill(); await sleep(1500);
const uninstaller = find(path.dirname(exe), (f) => /^Uninstall.*\.exe$/.test(f))[0]; check('has an uninstaller', Boolean(uninstaller)); execFileSync(uninstaller, ['/S'], { timeout: 60_000, stdio: 'ignore' });
check('removes the program', await soon(() => !fs.existsSync(exe), 25_000)); check('and its shortcuts', await soon(() => links.every((l) => !fs.existsSync(l)), 10_000), links);
finish();
