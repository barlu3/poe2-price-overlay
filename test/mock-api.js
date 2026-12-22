// A stand-in for api.poe2scout.com, following the response records and validation rules in
// poe2scout's published source. Names are real items; every number is made up.

import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const HOUR = 3_600_000;

// [name, apiId, price in exalted, units traded last hour, change over the price history]
const CATALOGUE = {
  currency: ['Currency', [
    ['Mirror of Kalandra', 'mirror', 1_900_000, 17, 0.23],
    ["Hinekora's Lock", 'hinekoras-lock', 310_000, 59, 0.18],
    ['Fracturing Orb', 'fracturing-orb', 9_200, 105, 0.034],
    ['Perfect Chaos Orb', 'perfect-chaos-orb', 258.52, 3218, -0.041],
    ['Divine Orb', 'divine', 200, 267280, 0.156],
    ['Greater Chaos Orb', 'greater-chaos-orb', 18.65, 28266, -0.296],
    ['Chaos Orb', 'chaos', 8, 390112, 0.02],
    ['Exalted Orb', 'exalted', 1, 812330, 0],
    ['Orb of Annulment', 'annul', 11.71, 35970, 0.171],
    ["Artificer's Orb", 'artificers', 0.42, 20114, -0.05],
    ["Gemcutter's Prism", 'gcp', 3.1, 9120, 0.012],
    ['Scroll of Wisdom', 'wisdom', 0.0034, 990210, -0.12],
    ['Albino Rhoa Feather', 'albino-rhoa-feather', 640, 2, 0.4, { lastTradedStepsAgo: 3 }],
  ]],
  ritual: ['Ritual Omens', [
    ['Omen of Light', 'omen-of-light', 2480, 41, 0.31],
    ['Omen of Whittling', 'omen-of-whittling', 1310, 96, -0.08],
    ['Omen of Sinistral Erasure', 'omen-of-sinistral-erasure', 96, 7, 0.05],
  ]],
  uncutgems: ['Uncut Gems', [
    ['Uncut Skill Gem (Level 19)', 'uncut-skill-gem-19', 31, 880, 0.02, { markets: [['exalted', 2, 100], ['divine', 0, 0]] }],
    ['Uncut Spirit Gem (Level 19)', 'uncut-spirit-gem-19', 55, 410, -0.02],
    // The averages and volumes of a real one: cheaper for Exalted Orbs than the average of all three
    ['Uncut Spirit Gem (Level 8)', 'uncut-spirit-gem-8', 171, 122, 0.01, { markets: [['exalted', 38, 5434], ['chaos', 56, 1165], ['divine', 26, 26]] }],
  ]],
};

// [name, base, price in exalted, offers, change over the price history]
const UNIQUES = {
  accessory: [
    ['Headhunter', 'Heavy Belt', 70_000, 255, 0.25, { mods: ['+(40-60) to maximum Life', '+(20-40) to Strength'] }],
    ['Mageblood', 'Utility Belt', 98_000, 2883, 0.1],
    ["Someone's New Ring", 'Ring', 12, 4, 0], // one the app's own list of names doesn't have
  ],
  armour: [
    ["Atziri's Disdain", 'Gold Circlet', 1.5, 8972, -0.4, { lastTradedStepsAgo: 1, mods: [
      '+(50-90) to maximum Mana',
      '(10-20)% increased Rarity of Items found',
      '(10-10)% of Damage taken bypasses Energy Shield', // the way it writes a value that is always the same
      'Gain (25-35)% of maximum Life as Extra maximum Energy Shield',
    ] }],
    ['Crown of the Pale King', 'Gold Circlet', 420, 41, 0.3],
  ],
};

const LEAGUES = [
  { value: 'Test League', shortName: 'test', current: true },
  { value: 'HC Test League', shortName: 'testhc', current: true },
  { value: 'Standard', shortName: 'std', current: true },
  { value: 'Old League', shortName: 'old', current: false },
];

const icon = (label, hue) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="hsl(${hue} 45% 32%)" stroke="hsl(${hue} 60% 62%)" stroke-width="2"/><text x="16" y="21" font-family="sans-serif" font-size="13" text-anchor="middle" fill="white">${label}</text></svg>`,
  )}`;
const iconFor = (name) => icon(name.replace(/^(Omen of|Orb of|Uncut) /, '')[0], [...name].reduce((h, c) => h + c.charCodeAt(0) * 7, 0) % 360);

export function startMockApi({ port = 0, now = Date.now } = {}) {
  const requests = [];
  // Tests flip these to rehearse failures.
  const control = { failCategory: null, failUniques: false, failPairs: false, status: null, scale: 1, epochOffset: 0 };

  const item = ([name, apiId, price, traded, change, extra = {}], category, index, steps, stepHours) => {
    const step = stepHours * HOUR;
    const newest = Math.floor(now() / step) * step;
    return {
      CurrencyItemId: 1000 + index,
      ItemId: Object.keys(CATALOGUE).indexOf(category) * 100 + index + 1,
      CurrencyCategoryId: 1,
      ApiId: apiId,
      BaseItemTypeId: `Metadata/Items/${apiId}`,
      Text: name,
      CategoryApiId: category,
      IconUrl: iconFor(name),
      ItemMetadata: null,
      PriceLogs: Array.from({ length: steps }, (_, ago) =>
        ago < (extra.lastTradedStepsAgo ?? 0)
          ? null
          : {
              Price: price * (1 - (change * ago) / (steps - 1) / (1 + change)) * (1 + Math.sin(ago * 2.1 + index) * (ago % (steps - 1) ? 0.03 : 0)),
              Time: new Date(newest - ago * step).toISOString().replace('Z', '0000Z'),
              Quantity: traded * stepHours,
            }),
      CurrentPrice: price * control.scale,
      CurrentQuantity: traded,
    };
  };
  const unique = ([name, base, price, offers, change, extra = {}], category, index, steps, stepHours) => {
    const { PriceLogs, CurrentPrice, CurrentQuantity, IconUrl } = item([name, null, price, offers, change, extra], category, index, steps, stepHours);
    return { UniqueItemId: index, ItemId: 5000 + index, IconUrl, Text: `${name} ${base}`, Name: name, CategoryApiId: category, ItemMetadata: { name, base_type: base, implicit_mods: [], explicit_mods: extra.mods ?? [] }, Type: base, IsChanceable: false, PriceLogs, CurrentPrice, CurrentQuantity };
  };
  const reference = (name) => {
    const [text, apiId, price] = CATALOGUE.currency[1].find((entry) => entry[0] === name);
    return { ApiId: apiId, BaseItemTypeId: `Metadata/Items/${apiId}`, Text: text, IconUrl: iconFor(text), RelativePrice: apiId === 'exalted' ? 1 : price };
  };

  // What the item was sold for in each currency. Those markets disagree in the real one too.
  const pairs = () => {
    const [exalted, chaos, divine] = ['exalted', 'chaos', 'divine'].map((id) => CATALOGUE.currency[1].find((entry) => entry[1] === id));
    const side = ([Text, ApiId], ItemId) => ({ ItemId, ApiId, BaseItemTypeId: `Metadata/Items/${ApiId}`, Text });
    const all = Object.entries(CATALOGUE).flatMap(([category, [, entries]], c) => entries.map((entry, i) => ({ entry, category, id: c * 100 + i + 1 })));
    const idOf = (wanted) => all.find(({ entry }) => entry === wanted).id;
    return all.flatMap(({ entry, id }) => (entry[5]?.markets ?? []).map(([key, traded, paid]) => {
      const currency = { exalted, chaos, divine }[key];
      return { Volume: 1, CurrencyOne: side(entry, id), CurrencyOneData: { VolumeTraded: traded }, CurrencyTwo: side(currency, idOf(currency)), CurrencyTwoData: { VolumeTraded: paid } };
    }));
  };

  function route(url) {
    if (url.pathname === '/Realms') {
      return [
        { Value: 'poe1/pc', RealmApiId: 'pc', DefaultLeagueValue: 'Some PoE1 League' },
        { Value: 'poe2/poe2', RealmApiId: 'poe2', DefaultLeagueValue: 'Test League' },
      ];
    }
    if (url.pathname === '/poe2/Leagues') {
      return LEAGUES.map((l) => ({ Value: l.value, ShortName: l.shortName, IsCurrent: l.current, DivinePrice: 200, ChaosDivinePrice: 25 }));
    }
    const [, league, rest] = url.pathname.match(/^\/poe2\/Leagues\/([^/]+)\/(.+)$/) ?? [];
    const known = LEAGUES.find((l) => l.value === decodeURIComponent(league ?? ''));
    if (!known) return { status: 400, body: 'Invalid league.' };
    const empty = known.value === 'HC Test League'; // a league nobody has traded in yet

    if (rest === 'Items/Categories') {
      const CurrencyCategories = Object.entries(CATALOGUE).map(([id, [label]], i) => ({ CurrencyCategoryId: i, ApiId: id, Label: label, Icon: iconFor(label) }));
      const UniqueCategories = Object.keys(UNIQUES).map((id, i) => ({ UniqueCategoryId: i, ApiId: id, Label: id, Icon: null }));
      return { UniqueCategories: empty ? [] : UniqueCategories, CurrencyCategories: empty ? [] : CurrencyCategories };
    }
    if (rest === 'ReferenceCurrencies') return ['Exalted Orb', 'Chaos Orb', 'Divine Orb'].map(reference);
    if (rest === 'ExchangeSnapshot') {
      if (empty) return { status: 404, body: 'No data for given league.' };
      return { Epoch: (Math.floor(now() / HOUR) - 1 + control.epochOffset) * 3600, Volume: 1, MarketCap: 1, BaseCurrencyApiId: 'exalted' };
    }
    if (rest === 'SnapshotPairs') return control.failPairs ? { status: 503, body: 'down' } : pairs();
    if (rest === 'Currencies/ByCategory' || rest === 'Uniques/ByCategory') {
      const number = (key, fallback) => Number(url.searchParams.get(key) ?? fallback);
      const [page, perPage] = [number('page', 1), number('perPage', 25)];
      if (perPage < 1 || perPage > 250) return { status: 400, body: 'PerPage must be between 1 and 250.' };
      const [steps, stepHours] = [number('dataPoints', 7), number('frequencyHours', 24)];
      if (![7, 8].includes(steps)) return { status: 400, body: 'DataPoints must be 7 or 8.' };
      if (![1, 2, 3, 4, 6, 8, 12, 24].includes(stepHours)) return { status: 400, body: 'FrequencyHours must be one of 1, 2, 3, 4, 6, 8, 12, or 24.' };
      const category = url.searchParams.get('category');
      if (category === control.failCategory || (control.failUniques && rest.startsWith('Uniques'))) return { status: 503, body: 'down' };
      const [entries, make] = rest === 'Uniques/ByCategory' ? [UNIQUES[category], unique] : [CATALOGUE[category][1], item];
      const all = entries.map((entry, i) => make(entry, category, i, steps, stepHours)).sort((a, b) => b.CurrentPrice - a.CurrentPrice);
      return { CurrentPage: page, Pages: Math.ceil(all.length / perPage), Total: all.length, Items: all.slice((page - 1) * perPage, page * perPage) };
    }
    return { status: 404, body: 'Not found' };
  }

  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://mock');
    requests.push({ path: url.pathname + url.search, userAgent: request.headers['user-agent'] });
    const result = control.status ? { status: control.status, body: 'forced' } : route(url);
    if (result.status) {
      response.writeHead(result.status, { 'content-type': 'text/plain' }).end(result.body);
    } else {
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(result));
    }
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      resolve({ url: `http://127.0.0.1:${server.address().port}`, requests, control, close: () => server.close() });
    });
  });
}

// `node test/mock-api.js 8787` runs it standalone for trying the app without the internet.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { url } = await startMockApi({ port: Number(process.argv[2] ?? 8787) });
  console.log(`Mock API on ${url}`);
}
