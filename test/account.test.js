import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { Account } from '../src/main/account.js';

const SITE = 'https://trade.example';
const NOW = 1_800_000_000_000;
const VISITOR = { name: 'POESESSID', value: 'visitor', domain: '.trade.example', hostOnly: false, path: '/', secure: true, httpOnly: true, sameSite: 'lax' };
const PLAYER = { ...VISITOR, value: 'player' };
const STEAM = { name: 'steamLogin', value: 'secret', domain: 'steam.example', hostOnly: true, path: '/' };

/** Stands in for a session of Electron. */
class FakeSession extends EventEmitter {
  kept = [];
  cookies = {
    get: async ({ name }) => this.kept.filter((cookie) => cookie.name === name),
    set: async ({ url: _url, ...cookie }) => void this.kept.push(cookie),
    flushStore: async () => {},
  };
  setSpellCheckerLanguages() {}
  setPermissionRequestHandler(handler) {
    this.mayAsk = handler;
  }
  async clearStorageData() {
    this.kept = [];
  }
  async fetch(url, { redirect }) {
    assert.equal(url, `${SITE}/my-account`);
    assert.equal(redirect, 'error');
    if (!this.kept.some(({ value }) => value === 'player')) throw new Error('redirected');
    return { status: 200 };
  }
}

/** Stands in for the login window. */
class FakeWindow extends EventEmitter {
  isOpen = true;
  focused = 0;
  title = '';
  webContents = Object.assign(new EventEmitter(), {
    url: '',
    getURL: () => this.webContents.url,
    setWindowOpenHandler: (handler) => (this.onPopup = handler),
    executeJavaScript: async () => this.knowsPlayer,
  });
  constructor(options) {
    super();
    this.options = options;
  }
  setMenu(menu) {
    this.menu = menu;
  }
  setTitle(title) {
    this.title = title;
  }
  focus() {
    this.focused++;
  }
  async loadURL(url) {
    this.webContents.url = url;
  }
  destroy() {
    this.isOpen = false;
    this.emit('closed');
  }
  /** The page in it goes there. "knowsPlayer" is what it answers when asked for the player. */
  async goTo(url, knowsPlayer) {
    this.knowsPlayer = knowsPlayer;
    this.webContents.url = url;
    this.webContents.emit('did-navigate', {}, url);
    this.webContents.emit('dom-ready');
    await settle();
  }
  /** Whether a page in it may go there. */
  allows(url, how = 'will-navigate') {
    let isAllowed = true;
    this.webContents.emit(how, { url, preventDefault: () => (isAllowed = false) });
    return isAllowed;
  }
}

const settle = () => new Promise(setImmediate);

function setUp({ isSignedIn = false, kept = [] } = {}) {
  const values = { isSignedIn };
  const [home, trial] = [new FakeSession(), new FakeSession()];
  home.kept = [...kept];
  const world = { values, home, trial, windows: [], log: [], changes: [] };
  world.account = new Account({
    base: SITE,
    settings: { get: (key) => values[key], set: (key, value) => (values[key] = value) },
    log: (line) => world.log.push(line),
    home,
    trial,
    openWindow: (options) => (world.windows.push(new FakeWindow(options)), world.windows.at(-1)),
    now: () => NOW,
  });
  world.account.on('change', (isIn) => world.changes.push(isIn));
  return world;
}

test('signing in brings only the login cookie to where the app searches', async () => {
  const { account, windows, home, trial, values, changes, log } = setUp({ kept: [VISITOR] });
  account.signIn();
  const [window] = windows;
  assert.equal(window.webContents.url, `${SITE}/login`);
  assert.equal(window.options.webPreferences.session, trial);
  await window.goTo(`${SITE}/login`, true);
  assert.equal(window.isOpen, true, 'nobody is signed in on the login page');

  trial.kept = [PLAYER, STEAM];
  await window.goTo(`${SITE}/account/view-profile`, true);
  assert.equal(window.isOpen, false);
  assert.deepEqual(home.kept.map(({ value }) => value), ['player'], 'instead of the one that visitors get');
  const { domain, secure, httpOnly, sameSite, expirationDate } = home.kept[0];
  assert.deepEqual({ domain, secure, httpOnly, sameSite }, { domain: '.trade.example', secure: true, httpOnly: true, sameSite: 'lax' });
  assert.equal(expirationDate, NOW / 1000 + 30 * 24 * 3600, 'or it would be gone after a restart');
  assert.deepEqual(trial.kept, []);
  assert.equal(values.isSignedIn, true);
  assert.deepEqual(changes, [true]);
  assert.doesNotMatch(log.join(), /player|secret|POESESSID/);
});

test('a login cookie with an end keeps it, and one for a single host stays there', async () => {
  const { account, windows, home, trial } = setUp();
  account.signIn();
  trial.kept = [{ ...PLAYER, domain: 'trade.example', hostOnly: true, expirationDate: 1_800_009_999 }];
  await windows[0].goTo(`${SITE}/`, true);
  assert.equal(home.kept[0].expirationDate, 1_800_009_999);
  assert.equal('domain' in home.kept[0], false);
});

test('looking around as a visitor or giving up changes nothing', async () => {
  const { account, windows, home, trial, values, changes } = setUp({ kept: [VISITOR] });
  account.signIn();
  trial.kept = [{ ...VISITOR, value: 'another visitor' }];
  await windows[0].goTo(`${SITE}/`, false);
  await windows[0].goTo('https://steam.example/', true);
  assert.equal(windows[0].isOpen, true, 'only the trade site can say who is signed in');
  account.signIn();
  assert.equal(windows.length, 1);
  assert.equal(windows[0].focused, 1, 'instead of a second one');
  windows[0].destroy();
  await settle();
  assert.deepEqual([trial.kept, home.kept, values.isSignedIn, changes], [[], [VISITOR], false, []]);
  account.signIn();
  assert.equal(windows.length, 2);
});

test('closing the window right after signing in counts as well', async () => {
  const { account, windows, home, trial, changes } = setUp();
  account.signIn();
  trial.kept = [PLAYER];
  await windows[0].goTo(`${SITE}/`, undefined);
  windows[0].destroy();
  await settle();
  assert.deepEqual(home.kept.map(({ value }) => value), ['player']);
  assert.deepEqual(changes, [true]);
});

test('the login window shows whose page it is and keeps to safe ones', () => {
  const { account, windows, trial } = setUp();
  account.signIn();
  const [window] = windows;
  const { sandbox, preload, nodeIntegration } = window.options.webPreferences;
  assert.deepEqual([sandbox, preload, nodeIntegration], [true, undefined, undefined]);
  window.webContents.emit('did-navigate', {}, 'https://steam.example/openid?next=trade.example');
  assert.equal(window.title, 'steam.example – Sign in');
  let isKept = false;
  window.emit('page-title-updated', { preventDefault: () => (isKept = true) });
  assert.equal(isKept, true, 'a page could claim to be another');

  for (const how of ['will-navigate', 'will-redirect']) {
    assert.equal(window.allows('https://steam.example/', how), true);
    for (const url of ['http://trade.example/login', 'file:///C:/secret.txt', 'steam://run/1']) assert.equal(window.allows(url, how), false, url);
  }
  assert.equal(window.onPopup({ url: 'https://steam.example/' }).action, 'allow');
  assert.equal(window.onPopup({ url: 'file:///C:/secret.txt' }).action, 'deny');
  const popup = new FakeWindow();
  window.webContents.emit('did-create-window', popup);
  assert.equal(popup.allows('file:///C:/secret.txt'), false, 'the same holds for a window that a page opens');

  trial.mayAsk(null, 'media', (isAllowed) => assert.equal(isAllowed, false));
  let isStopped = false;
  trial.emit('will-download', { preventDefault: () => (isStopped = true) });
  assert.equal(isStopped, true);
});

test('says so if the login page can’t be reached', () => {
  const { account, windows, log } = setUp();
  account.signIn();
  const fail = (...error) => windows[0].webContents.emit('did-fail-load', {}, ...error);
  fail(-3, 'ERR_ABORTED', `${SITE}/login`, true);
  fail(-105, 'ERR_NAME_NOT_RESOLVED', 'https://pictures.example/', false);
  assert.deepEqual(log, []);
  fail(-105, 'ERR_NAME_NOT_RESOLVED', `${SITE}/login`, true);
  assert.match(log.join(), /can't open the login page: ERR_NAME_NOT_RESOLVED/);
  assert.match(decodeURIComponent(windows[0].webContents.url), /can’t be reached/);
  windows[0].webContents.emit('did-navigate', {}, windows[0].webContents.url);
  assert.equal(windows[0].title, 'No connection – Sign in');
});

test('signing out leaves nothing behind', async () => {
  const { account, home, values, changes } = setUp({ isSignedIn: true, kept: [PLAYER] });
  await account.start();
  assert.equal(account.isSignedIn, true);
  await account.signOut();
  assert.deepEqual([home.kept, values.isSignedIn, changes], [[], false, [false]]);
});

test('without the cookie, nobody is signed in any more', async () => {
  const { account, changes } = setUp({ isSignedIn: true });
  await account.start();
  assert.equal(account.isSignedIn, false);
  assert.deepEqual(changes, [false]);
});
