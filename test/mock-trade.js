// A stand-in for the official trade site: the same addresses and answers, with made-up offers.
// Run directly to use it with the app: POE2_OVERLAY_TRADE=http://127.0.0.1:8788 npm start

import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const MINUTE = 60_000;

const ITEMS = [
  {
    id: 'accessory',
    label: 'Accessories',
    entries: [
      { type: 'Ruby Ring' },
      { type: 'Heavy Belt' },
      { name: 'Headhunter', type: 'Heavy Belt', text: 'Headhunter Heavy Belt', flags: { unique: true } },
    ],
  },
  {
    id: 'armour',
    label: 'Armour',
    entries: [
      { type: 'Gold Circlet' },
      { type: 'Expert Steeltoe Boots' },
      { name: "Atziri's Disdain", type: 'Gold Circlet', text: "Atziri's Disdain Gold Circlet", flags: { unique: true } },
      { name: 'Crown of the Pale King', type: 'Gold Circlet', text: 'Crown of the Pale King Gold Circlet', flags: { unique: true } },
    ],
  },
  { id: 'weapon', label: 'Weapons', entries: [{ type: 'Zealot Bow' }] },
  { id: 'gem', label: 'Skill Gems', entries: [{ type: 'Herald of Thunder' }] },
  { id: 'map', label: 'Endgame Items', entries: [{ type: 'Waystone (Tier 16)' }] },
  { id: 'currency', label: 'Currency', entries: [{ type: "Gemcutter's Prism" }, { type: 'Exalted Orb' }] },
];

const EXPLICIT = {
  stat_1: '# to maximum Life',
  stat_2: '# to maximum Mana',
  stat_3: '#% to Fire Resistance',
  stat_4: '#% to Cold Resistance',
  stat_5: '#% to Chaos Resistance',
  stat_6: '#% to all Elemental Resistances',
  stat_7: '#% increased Movement Speed',
  stat_8: '#% increased Rarity of Items found',
  stat_9: '# to Evasion Rating',
  stat_10: 'Adds # to # Physical Damage',
  stat_11: 'Adds # to # Physical Damage to Attacks',
  stat_12: 'Adds # to # Lightning damage to Attacks',
  stat_13: '# to Strength',
  stat_14: '#% increased Physical Damage',
  stat_15: '#% of Damage taken bypasses Energy Shield',
  stat_16: 'Gain #% of Maximum Life as Extra Maximum Energy Shield',
  stat_17: 'Bow Attacks fire 3 additional Arrows',
  stat_18: '#% increased Light Radius',
  stat_19: 'Enemies in your Presence are Slowed by #% while you are on Low Life',
  stat_20: '# to Level of all Projectile Skills',
};
const PSEUDO = {
  pseudo_total_elemental_resistance: '+#% total Elemental Resistance',
  pseudo_total_chaos_resistance: '+#% total to Chaos Resistance',
  pseudo_total_life: '+# total maximum Life',
  pseudo_total_mana: '+# total maximum Mana',
  pseudo_increased_movement_speed: '#% increased Movement Speed',
};
const list = (type, stats) => ({ id: type, label: type, entries: Object.entries(stats).map(([id, text]) => ({ id: `${type}.${id}`, text, type })) });
const STATS = [list('pseudo', PSEUDO), list('explicit', EXPLICIT), list('implicit', { stat_3: '#% to Fire Resistance' })];

const CURRENCIES = [
  {
    id: 'Currency',
    label: 'Currency',
    entries: [
      { id: 'exalted', text: 'Exalted Orb', image: '/gen/image/x.png' },
      { id: 'divine', text: 'Divine Orb', image: '/gen/image/d.png' },
      { id: 'chaos', text: 'Chaos Orb', image: '/gen/image/c.png' },
      { id: 'annul', text: 'Orb of Annulment', image: '/gen/image/a.png' },
    ],
  },
];

/** The site's lists, in the form the app keeps them. */
export const tradeLists = { items: ITEMS, stats: STATS, currencies: CURRENCIES };

/**
 * @param offers  (query) => [{ amount, currency, minutes }], what a search finds, in any order
 * @returns { url, requests, close, limit, state }: set "limit" to refuse everything with that wait
 *          in seconds, or "state" to change how much of the allowance is said to be used
 */
export async function startMockTrade({ port = 0, offers = someOffers } = {}) {
  const mock = { requests: [], limit: 0, state: '1:10:0' };
  const found = new Map();
  const listings = new Map();

  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const url = new URL(request.url, 'http://mock');
    const sent = { method: request.method, path: url.pathname, headers: request.headers, body: body ? JSON.parse(body) : null };
    mock.requests.push(sent);

    const send = (status, answer, headers = {}) => {
      response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      response.end(JSON.stringify(answer));
    };
    if (mock.limit) return send(429, { error: { code: 3, message: 'Rate limit exceeded' } }, { 'Retry-After': String(mock.limit) });
    const limits = { 'X-Rate-Limit-Rules': 'Ip', 'X-Rate-Limit-Ip': '100:10:60', 'X-Rate-Limit-Ip-State': mock.state };

    const data = { '/api/trade2/data/items': ITEMS, '/api/trade2/data/stats': STATS, '/api/trade2/data/static': CURRENCIES }[url.pathname];
    if (data) return send(200, { result: data });

    if (url.pathname.startsWith('/api/trade2/search/poe2/') && request.method === 'POST') {
      const { query, sort } = sent.body;
      const entries = offers(query).map((offer) => ({ ...offer, id: `${Math.random().toString(16).slice(2)}` }));
      const worth = ({ amount, currency }) => amount * ({ divine: 300, chaos: 7 }[currency] ?? 1);
      entries.sort(sort.indexed ? (a, b) => a.minutes - b.minutes : (a, b) => worth(a) - worth(b));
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

function listing({ id, amount, currency, minutes, isInPerson }) {
  return {
    id,
    listing: {
      method: 'psapi',
      indexed: new Date(Date.now() - minutes * MINUTE).toISOString(),
      ...(!isInPerson && { fee: 1200 }),
      account: { name: 'Seller#1234', online: { league: 'Mock' } },
      price: { type: '~price', amount, currency },
    },
    item: { ilvl: 82, name: '', typeLine: 'Mock', baseType: 'Mock', identified: true },
  };
}

/** 23 offers from 2 to 8 divine, listed over the last two days. */
export function someOffers() {
  return Array.from({ length: 23 }, (_, i) => ({ amount: 2 + Math.floor(i / 4), currency: 'divine', minutes: ((i * 37) % 23) * 120 + 3 }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { url } = await startMockTrade({ port: Number(process.env.PORT ?? 8788) });
  console.log(`Mock trade site on ${url}`);
}
