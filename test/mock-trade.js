// A stand-in for the official trade site: the same addresses and answers, with made-up offers.
// Run directly to use it with the app: POE2_OVERLAY_TRADE=http://127.0.0.1:8788 npm start

import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const MINUTE = 60_000;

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
    const sent = { method: request.method, path: url.pathname, query: url.searchParams, headers: request.headers, body: body ? JSON.parse(body) : null };
    mock.requests.push(sent);

    const send = (status, answer, headers = {}) => {
      response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      response.end(JSON.stringify(answer));
    };
    if (mock.limit) return send(429, { error: { code: 3, message: 'Rate limit exceeded' } }, { 'Retry-After': String(mock.limit) });
    const limits = { 'X-Rate-Limit-Rules': 'Ip', 'X-Rate-Limit-Ip': '100:10:60', 'X-Rate-Limit-Ip-State': mock.state };

    // What a browser gets that opens a search.
    if (url.pathname.startsWith('/trade2/search/poe2/')) {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      return response.end(`<title>Mock trade site</title><h1>Mock trade site</h1><pre></pre><script>document.querySelector('pre').textContent = JSON.stringify(JSON.parse(new URLSearchParams(location.search).get('q')), null, 2)</script>`);
    }

    if (url.pathname.startsWith('/api/trade2/search/poe2/') && request.method === 'POST') {
      const { query } = sent.body;
      const isToday = query.filters.trade_filters.filters.indexed?.option === '1day';
      const worth = ({ amount, currency }) => amount * ({ divine: 300, chaos: 7 }[currency] ?? 1);
      const entries = offers(query)
        .filter(({ minutes }) => !isToday || minutes < 24 * 60)
        .map((offer) => ({ ...offer, id: Math.random().toString(16).slice(2) }))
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
