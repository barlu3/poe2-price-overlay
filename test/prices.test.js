import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PriceService } from '../src/main/prices.js';
import { startMockApi } from './mock-api.js';

const MINUTE = 60_000;

async function setup(t, options = {}) {
  const clock = { time: Date.parse('2026-12-22T14:30:00Z') };
  const api = await startMockApi({ now: () => clock.time });
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), 'prices-'));
  t.after(async () => {
    api.close();
    await rm(cacheDir, { recursive: true });
  });
  const create = (extra) => new PriceService({ fetch, base: api.url, userAgent: 'test-agent', cacheDir, league: null, now: () => clock.time, ...options, ...extra });
  return { api, clock, cacheDir, create, service: create() };
}

test('loads every category of the default league', async (t) => {
  const { service, api } = await setup(t);
  await service.start();
  const { dataset } = service;
  assert.equal(service.status.error, null);
  assert.equal(dataset.league.value, 'Test League');
  assert.deepEqual(dataset.categories.map((c) => c.label), ['Currency', 'Ritual Omens', 'Uncut Gems']);
  assert.equal(dataset.items.length, 17);
  assert.deepEqual(dataset.refs.map((r) => [r.id, r.short, r.inBase, r.isBase]), [['exalted', 'ex', 1, true], ['chaos', 'chaos', 8, false], ['divine', 'div', 200, false]]);
  const omen = dataset.items.find((i) => i.name === 'Omen of Light');
  assert.equal(omen.price, 2480);
  assert.equal(omen.traded, 41);
  assert.equal(omen.history.length, 8);
  assert.equal(new Date(omen.history[0].from).toISOString(), '2026-12-22T12:00:00.000Z');
  assert.equal(new Date(omen.history[7].from).toISOString(), '2026-12-20T18:00:00.000Z');
  assert.equal(new Date(dataset.tradesUntil).toISOString(), '2026-12-22T14:00:00.000Z', 'the 13:00-14:00 hour');
  assert.ok(api.requests.every((r) => r.userAgent === 'test-agent'));
});

test('only asks again once the next hour should be published', async (t) => {
  const { service, api, clock } = await setup(t);
  await service.start();
  const first = api.requests.length;
  clock.time += 40 * MINUTE; // 15:10, too early
  await service.refreshIfStale();
  assert.equal(api.requests.length, first);
  clock.time += 3 * MINUTE; // 15:13
  await service.refreshIfStale();
  assert.equal(api.requests.length, first * 2);
});

test('late data is not hammered', async (t) => {
  const { service, api, clock } = await setup(t);
  api.control.epochOffset = -5; // poe2scout is five hours behind
  await service.start();
  const first = api.requests.length;
  clock.time += 9 * MINUTE;
  await service.refreshIfStale();
  assert.equal(api.requests.length, first);
});

test('simultaneous refreshes share one round of requests', async (t) => {
  const { service, api } = await setup(t);
  await Promise.all([service.refresh(), service.refresh(), service.refresh()]);
  assert.equal(api.requests.filter((r) => r.path === '/poe2/Leagues').length, 1);
});

test('a failing refresh keeps the old prices and says why', async (t) => {
  const { service, api } = await setup(t);
  await service.start();
  api.control.status = 503;
  await service.refresh();
  assert.equal(service.dataset.items.length, 17);
  assert.match(service.status.error, /having problems/);
  api.control.status = 429;
  await service.refresh();
  assert.match(service.status.error, /slow down/);
});

test('one failing category keeps its previous items and is named', async (t) => {
  const { service, api } = await setup(t);
  await service.start();
  api.control.failCategory = 'ritual';
  api.control.scale = 2;
  await service.refresh();
  assert.deepEqual(service.dataset.failed, ['Ritual Omens']);
  assert.equal(service.dataset.items.find((i) => i.name === 'Omen of Light').price, 2480, 'old');
  assert.equal(service.dataset.items.find((i) => i.name === 'Chaos Orb').price, 16, 'new');
});

test('a league without trades loads as empty instead of failing', async (t) => {
  const { service } = await setup(t, { league: 'HC Test League' });
  await service.start();
  assert.equal(service.status.error, null);
  assert.deepEqual(service.dataset.items, []);
  assert.equal(service.dataset.tradesUntil, null);
});

test('a chosen league that no longer exists falls back to the default', async (t) => {
  const { service } = await setup(t, { league: 'Fate of Yesteryear' });
  await service.start();
  assert.equal(service.dataset.league.value, 'Test League');
});

test('switching league replaces the data', async (t) => {
  const { service } = await setup(t);
  await service.start();
  await service.setLeague('Standard');
  assert.equal(service.dataset.league.value, 'Standard');
});

test('the last prices survive a restart, even offline', async (t) => {
  const { service, create, cacheDir } = await setup(t);
  await service.start();
  const offline = create({ fetch: async () => { throw new TypeError('fetch failed'); } });
  await offline.start();
  assert.equal(offline.dataset.items.length, 17);
  await offline.refresh();
  assert.match(offline.status.error, /no connection/);
  assert.equal(offline.dataset.items.length, 17);

  await writeFile(path.join(cacheDir, 'prices.json'), '{"truncated');
  const recovered = create();
  await recovered.start();
  assert.equal(recovered.dataset.items.length, 17);
  assert.ok(JSON.parse(await readFile(path.join(cacheDir, 'prices.json'), 'utf8')).dataset);
});

test('unexpected data is reported, not thrown', async (t) => {
  const { create } = await setup(t);
  const renamed = create({ fetch: async () => new Response('{"surprise":true}') });
  await renamed.start();
  assert.match(renamed.status.error, /does not understand/);
  const html = create({ fetch: async () => new Response('<html>') });
  await html.start();
  assert.match(html.status.error, /does not understand/);
});
