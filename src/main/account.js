// Signing in to the trade site, for players who choose that in the settings. The site takes bigger
// searches from them than from visitors.
//
// The player signs in on GGG's own page, in a window that has no access to this app. Its session is
// only kept in memory. Once the site knows the player, GGG's login cookie moves to the session that
// the app searches with, and everything else is thrown away, such as what Steam left behind for
// signing in through it. So the app doesn't read the password, and keeps no more than it needs.
//
// The login is for the searches and nothing else. It would be enough to travel to sellers or to
// change the account, so don't use it for that. The README says what happened to others.

import { EventEmitter } from 'node:events';

// Every visitor gets this cookie, signed in or not, so having one says nothing.
const COOKIE = 'POESESSID';
// The site sends visitors on from here to the login page.
const ONLY_FOR_PLAYERS = '/my-account';
const LOGIN = '/login';
const SIZE = { width: 1000, height: 820 };
const MONTH = 30 * 24 * 60 * 60;

// Runs in the site's page once the player has left the login page.
const KNOWS_PLAYER = `
  Boolean(document.querySelector('a[href*="/logout"]')) ||
  fetch('${ONLY_FOR_PLAYERS}', { redirect: 'manual' }).then(({ type, status }) => type !== 'opaqueredirect' && status === 200, () => false)`;

/** Emits "change" when the player has signed in or out. */
export class Account extends EventEmitter {
  #window = null;

  /**
   * @param base        the trade site's address
   * @param home        the Electron session that the app searches with
   * @param trial       one that is only kept in memory, for the login window
   * @param openWindow  (options) => BrowserWindow
   */
  constructor({ base, settings, log, home, trial, openWindow, now = Date.now }) {
    super();
    Object.assign(this, { base, settings, log, home, trial, openWindow, now });
    trial.setSpellCheckerLanguages([]); // see main.js
    trial.setPermissionRequestHandler((_contents, _permission, decide) => decide(false));
    trial.on('will-download', (event) => event.preventDefault());
  }

  get isSignedIn() {
    return this.settings.get('isSignedIn');
  }

  /** Call at launch. The cookie may have run out in the meantime. */
  async start() {
    if (this.isSignedIn && !(await this.#cookiesIn(this.home)).length) this.#change(false);
  }

  /** Opens GGG's login page. */
  signIn() {
    if (this.#window) return this.#window.focus();
    const window = this.openWindow({ ...SIZE, title: 'Sign in', webPreferences: { session: this.trial, sandbox: true, spellcheck: false } });
    this.#window = window;
    let hasLeft = false; // the login page, so the player may have signed in
    window.webContents.on('did-navigate', (_event, url) => (hasLeft ||= !this.#isLogin(url)));
    window.on('closed', () => this.#end(window, hasLeft));
    this.#guard(window);
    window.loadURL(this.base + LOGIN).catch(() => {}); // see "did-fail-load"
  }

  /** Takes the login off this PC. */
  async signOut() {
    await this.home.clearStorageData();
    await this.home.cookies.flushStore();
    this.log('signed out of the trade site');
    this.#change(false);
  }

  /** What holds for the login window and any window that a page in it opens. */
  #guard(window) {
    const { webContents } = window;
    window.setMenu(null);
    // The player should always see whose page they are typing a password into.
    window.on('page-title-updated', (event) => event.preventDefault());
    webContents.on('did-navigate', (_event, url) => window.setTitle(`${new URL(url).host || 'No connection'} – Sign in`));

    // Other sites have to work as well, as GGG lets players sign in with Steam and others.
    const isAllowed = (url) => url.startsWith('https://') || url.startsWith(`${this.base}/`);
    const check = (event) => isAllowed(event.url) || event.preventDefault();
    webContents.on('will-navigate', check);
    webContents.on('will-redirect', check);
    webContents.setWindowOpenHandler(({ url }) => (isAllowed(url) ? { action: 'allow', overrideBrowserWindowOptions: { parent: this.#window } } : { action: 'deny' }));
    webContents.on('did-create-window', (child) => this.#guard(child));

    webContents.on('did-fail-load', (_event, code, reason, _url, isMainFrame) => {
      if (!isMainFrame || code === -3) return; // -3: another page came first
      this.log(`can't open the login page: ${reason}`);
      const text = 'This page can’t be reached. Close the window and try again.';
      window.loadURL(`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`).catch(() => {});
    });
    webContents.on('dom-ready', () => this.#look(webContents));
  }

  /** Whether the page that has just loaded shows that the player is signed in now. */
  async #look(webContents) {
    const window = this.#window;
    const url = webContents.getURL();
    if (!url.startsWith(`${this.base}/`) || this.#isLogin(url)) return;
    const isIn = await webContents.executeJavaScript(KNOWS_PLAYER).catch(() => false);
    if (isIn !== true || !window || window !== this.#window) return;
    this.#window = null;
    window.destroy(); // before anything else opens, or it would lose the focus again
    await this.#keep();
  }

  /** The player closed the window. If they had signed in, the app has missed it. */
  async #end(window, hasLeft) {
    if (window !== this.#window) return;
    this.#window = null;
    // Without permission to be sent on, a visitor gets an error here.
    const answer = hasLeft && (await this.trial.fetch(this.base + ONLY_FOR_PLAYERS, { redirect: 'error' }).catch(() => null));
    if (answer?.status === 200) await this.#keep();
    else await this.trial.clearStorageData();
  }

  /** Moves the login cookie to where the app searches, and forgets the rest. */
  async #keep() {
    const cookies = await this.#cookiesIn(this.trial);
    await this.trial.clearStorageData();
    if (!cookies.length) return this.log('signed in to the trade site, but there is no login cookie');
    // The one from before, as a visitor, would go along as well.
    await this.home.clearStorageData({ storages: ['cookies'] });
    for (const { name, value, domain, hostOnly, path, secure, httpOnly, sameSite, expirationDate } of cookies) {
      // Without an end, Electron would forget it on quitting, and the player would have to sign in every day.
      const until = expirationDate ?? this.now() / 1000 + MONTH;
      await this.home.cookies.set({ url: this.base, name, value, ...(!hostOnly && { domain }), path, secure, httpOnly, sameSite, expirationDate: until });
    }
    await this.home.cookies.flushStore();
    this.log('signed in to the trade site');
    this.#change(true);
  }

  #change(isSignedIn) {
    this.settings.set('isSignedIn', isSignedIn);
    this.emit('change', isSignedIn);
  }

  #cookiesIn(session) {
    return session.cookies.get({ url: this.base, name: COOKIE });
  }

  #isLogin(url) {
    return url.startsWith(this.base + LOGIN);
  }
}
