// A stand-in for the official trade site: the same addresses and answers, with made-up offers.
// Run directly to use it with the app: POE2_OVERLAY_TRADE=http://127.0.0.1:8788 npm start

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const MINUTE = 60_000;
const { stats } = JSON.parse(readFileSync(new URL('../assets/names.json', import.meta.url), 'utf8'));
/** What the site calls a modifier or total, by its id. */
export const textOf = new Map(Object.entries(stats).flatMap(([text, ids]) => ids.map((id) => [id, text])));

/**
 * @param offers  (query) => [{ amount, currency, minutes, mods, tiers, stats, implicits, runes,
 *                properties, name, type, base, itemLevel, seller, item }], all but the first three optional.
 *                That's what a search finds, in any order. "mods" are lines such as "+20 to Strength",
 *                "tiers" those of the modifiers in each, such as ["P2", "P5"], "stats" their ids, and
 *                "properties" looks like { 'Evasion Rating': 254 }, and "item" is anything else that the
 *                site says about it, such as { corrupted: true }
 * @returns { url, requests, close, limit, rule, state, most }: set "limit" to refuse everything with
 *          that wait in seconds, "rule" and "state" to change the allowance and how much of it is
 *          said to be used (see allowance.js for what they mean), or "most" to refuse searches with
 *          more modifiers than that. "refuses" does the same by the id of a modifier, and "room" by
 *          the number of modifiers and all other filters together. With "wantsLogin", it refuses all
 *          searches from visitors. Each answer takes "wait" milliseconds
 */
export async function startMockTrade({ port = 0, offers = someOffers } = {}) {
  const mock = { requests: [], limit: 0, rule: '100:10:60', state: '1:10:0', most: Infinity, room: Infinity, refuses: () => false, wantsLogin: false, wait: 0 };
  const found = new Map();
  const listings = new Map();

  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const url = new URL(request.url, 'http://mock');
    const sent = { method: request.method, path: url.pathname, query: url.searchParams, headers: request.headers, body: request.headers['content-type'] === 'application/json' ? JSON.parse(body) : null };
    mock.requests.push(sent);

    if (mock.wait) await sleep(mock.wait);

    const send = (status, answer, headers = {}) => {
      response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      response.end(JSON.stringify(answer));
    };
    if (mock.limit) return send(429, { error: { code: 3, message: 'Rate limit exceeded' } }, { 'Retry-After': String(mock.limit) });
    const limits = { 'X-Rate-Limit-Rules': 'Ip', 'X-Rate-Limit-Ip': mock.rule, 'X-Rate-Limit-Ip-State': mock.state };

    // Signing in: everybody has the cookie, but only the one from the login page is a player's.
    const isPlayer = /POESESSID=player/.test(request.headers.cookie);
    if (isPlayer) limits['X-Rate-Limit-Rules'] = 'Ip,Account';
    const page = (html, headers = {}) => {
      response.writeHead(200, { 'Content-Type': 'text/html', ...headers });
      response.end(html);
    };
    const redirect = (to, headers = {}) => {
      response.writeHead(302, { Location: to, ...headers });
      response.end();
    };
    if (url.pathname === '/login' && request.method === 'POST') return redirect('/account/view-profile', { 'Set-Cookie': ['POESESSID=player; Path=/; HttpOnly; SameSite=Lax', 'other=1; Path=/'] });
    if (url.pathname === '/login') return page('<title>Mock login</title><form method="post"><input name="password" type="password"><button>Log in</button></form><a href="/">Home</a>', { 'Set-Cookie': 'POESESSID=visitor; Path=/; HttpOnly' });
    if (url.pathname === '/my-account') return isPlayer ? page('<title>My account</title>') : redirect('/login');
    if (url.pathname === '/' || url.pathname === '/account/view-profile') return page('<title>Mock site</title><a href="/login">Log in</a>');

    // What a browser gets that opens a search.
    if (url.pathname.startsWith('/trade2/search/poe2/')) {
      return page(`<title>Mock trade site</title><h1>Mock trade site</h1><pre></pre><script>document.querySelector('pre').textContent = JSON.stringify(JSON.parse(new URLSearchParams(location.search).get('q')), null, 2)</script>`);
    }

    if (url.pathname.startsWith('/api/trade2/search/poe2/') && request.method === 'POST') {
      const { query } = sent.body;
      const asked = query.stats.flatMap(({ filters }) => filters);
      const others = Object.values(query.filters).flatMap(({ filters }) => Object.keys(filters));
      if (asked.length > mock.most || asked.length + others.length > mock.room || asked.some(({ id }) => mock.refuses(id)) || (mock.wantsLogin && !isPlayer)) {
        return send(400, { error: { code: 2, message: 'Query is too complex. Please reduce the amount of filters used. Logging in will increase this limit.' } }, limits);
      }
      const isToday = query.filters.trade_filters?.filters.indexed?.option === '1day';
      const worth = ({ amount, currency }) => amount * ({ divine: 300, chaos: 7 }[currency] ?? 1);
      const now = Date.now(); // the same for all, or offers of the same age would come in any order
      const entries = offers(query)
        .filter(({ minutes }) => !isToday || minutes < 24 * 60)
        .map((offer, i, all) => ({ ...offer, listedAt: now - offer.minutes * MINUTE, id: idOf(offer, all.slice(0, i)) }))
        .sort((a, b) => worth(a) - worth(b));
      for (const entry of entries) listings.set(entry.id, entry);
      const id = `q${found.size + 1}`;
      found.set(id, entries);
      return send(200, { id, complexity: 5, result: entries.slice(0, 100).map((entry) => entry.id), total: entries.length }, limits);
    }
    if (url.pathname.startsWith('/api/trade2/fetch/')) {
      const ids = url.pathname.split('/').at(-1).split(',');
      if (ids.length > 10) return send(400, { error: { code: 2, message: 'Too many items' } });
      return send(200, { result: ids.map((one) => listing(listings.get(one))) }, limits);
    }
    send(404, { error: { code: 1, message: 'Resource not found' } });
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  mock.url = `http://127.0.0.1:${server.address().port}`;
  mock.close = () => new Promise((resolve) => server.close(resolve));
  return mock;
}

/** The same offer has the same id in every search, and copies of it have others. */
function idOf(offer, before) {
  const content = JSON.stringify(offer);
  const copies = before.filter((other) => JSON.stringify(other) === content).length;
  return createHash('sha256').update(`${content}${copies}`).digest('hex').slice(0, 16);
}

function listing({ id, amount, currency, listedAt, mods = [], tiers = [], stats = [], implicits = [], runes = [], properties = {}, name = '', type = 'Mock', base = type, itemLevel = 82, seller = `Seller${id}`, item = {} }) {
  const sources = tiers.flatMap((some, line) => some.map((tier) => ({ tier, line })));
  const hashes = Object.groupBy(stats.map((stat) => [stat, null]), ([stat]) => stat.split('.')[0]);
  hashes.explicit?.forEach((entry, i) => (entry[1] = sources.flatMap(({ line }, at) => (line === i ? [at] : []))));
  return {
    id,
    listing: {
      method: 'psapi',
      indexed: new Date(listedAt).toISOString(),
      fee: 1200,
      account: { name: `${seller}#1234`, online: { league: 'Mock' } },
      price: { type: '~price', amount, currency },
    },
    item: {
      ilvl: itemLevel, name, typeLine: type, baseType: base, identified: true,
      // The second part of a value says in which colour to show it.
      properties: [{ name: 'Mock', values: [] }, ...Object.entries(properties).map(([name, value]) => ({ name: marked(name), values: [[String(value), 1]] }))],
      // The site is moving from texts to objects, and sends both. Objects have their tiers with them.
      explicitMods: mods.map((text, i) => (i % 2 ? marked(text) : { description: marked(text), hash: 'mock', mods: tiers[i]?.map((tier) => ({ tier })) })),
      ...(implicits.length && { implicitMods: implicits.map(marked) }),
      ...(runes.length && { runeMods: runes.map(marked) }),
      extended: { hashes, mods: { explicit: sources } },
      ...item,
    },
  };
}

/** Words that the site explains come as "[Id|Words]", or "[Words]" if both are the same. */
const marked = (text) => text.replace('Evasion Rating', '[Evasion|Evasion Rating]').replace('Lightning', '[Lightning]').replace('Resistances', '[Resistances]');

// The totals the site searches by, and a modifier that adds to each.
const ADDS_TO = {
  '#% total Elemental Resistance': '#% to Cold Resistance',
  '#% total to Chaos Resistance': '#% to Chaos Resistance',
  '+# total maximum Life': '# to maximum Life',
  '+# total maximum Mana': '# to maximum Mana',
  '#% increased Movement Speed': '#% increased Movement Speed',
};
const SHOWN_AS = { ar: 'Armour', ev: 'Evasion Rating', es: 'Energy Shield' };

/** What a search finds of these offers, for startMockTrade(): all that have as much of everything as it asks for. */
export const onSale = (market) => ({ stats: groups }) => {
  const asked = groups.flatMap(({ filters }) => filters).map(({ id, value }) => [ADDS_TO[textOf.get(id)] ?? textOf.get(id), value?.min ?? 1]);
  const has = ({ mods, runes = [] }, text) => [...mods, ...runes].filter((line) => line.replace(/^\+?[\d.]+/, '#') === text).reduce((sum, line) => sum + parseFloat(line), 0);
  return market.filter((offer) => asked.every(([text, least]) => has(offer, text) >= least));
};

/** 23 offers from 2 to 8 divine, listed over the last two days. The dearer ones have more of what was asked for. */
export function someOffers({ stats: groups, filters }) {
  // Some modifiers have two ids, and an offer has only one of them.
  const asked = [...new Map(groups.flatMap(({ filters }) => filters).map(({ id, value }) => [textOf.get(id), value]))]
    .map(([text, value]) => ({ text: ADDS_TO[text] ?? text, value }));
  return Array.from({ length: 23 }, (_, i) => {
    const more = (value) => (value?.min ?? 1) * (1 + i / 40);
    return {
      amount: 2 + Math.floor(i / 4),
      currency: 'divine',
      minutes: ((i * 37) % 23) * 120 + 3,
      mods: asked.map(({ text, value }) => text.replaceAll('#', Math.round(more(value)))),
      stats: asked.map(({ text }) => stats[text][0]),
      properties: Object.fromEntries(
        Object.entries(filters.equipment_filters?.filters ?? {}).map(([filter, value]) => [SHOWN_AS[filter] ?? 'Mock', Math.round(more(value))]),
      ),
    };
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { url } = await startMockTrade({ port: Number(process.env.PORT ?? 8788) });
  console.log(`Mock trade site on ${url}`);
}
