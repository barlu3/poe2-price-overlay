import assert from 'node:assert/strict';
import test from 'node:test';
import { Allowance } from '../src/trade/allowance.js';

const limits = (state, rule = '5:10:60,15:60:300') =>
  new Headers({ 'X-Rate-Limit-Rules': 'Ip', 'X-Rate-Limit-Ip': rule, 'X-Rate-Limit-Ip-State': state });

function setUp() {
  const clock = { now: 1_000_000 };
  return { clock, allowance: new Allowance(() => clock.now) };
}

test('sends one request at a time until the limits are known', () => {
  const { clock, allowance } = setUp();
  assert.equal(allowance.waitFor(), 0);
  allowance.use();
  assert.ok(allowance.waitFor() > 0);
  allowance.learn(limits('1:10:0,1:60:0'));
  assert.equal(allowance.waitFor(), 0);
  clock.now += 1;
});

test('never exceeds any of the announced limits, whatever the pace', () => {
  const { clock, allowance } = setUp();
  const sent = [];
  allowance.use();
  sent.push(clock.now);
  allowance.learn(limits('1:10:0,1:60:0'));
  for (let i = 0; i < 100; i++) {
    clock.now += allowance.waitFor();
    assert.equal(allowance.waitFor(), 0, 'waiting as told is enough');
    allowance.use();
    sent.push(clock.now);
    clock.now += 20;
  }
  for (const [max, seconds] of [[5, 10], [15, 60]]) {
    for (const start of sent) {
      const inWindow = sent.filter((time) => time >= start && time < start + seconds * 1000).length;
      assert.ok(inWindow < max, `${inWindow} requests in ${seconds} seconds`);
    }
  }
});

test('leaves one request for the player’s browser, and more if it isn’t an important one', () => {
  const { allowance } = setUp();
  const isFree = (share) => allowance.waitFor({ share }) === 0;
  const seen = [];
  allowance.use();
  allowance.learn(limits('1:10:0', '5:10:60'));
  for (let used = 1; used <= 4; used++) {
    seen.push([used, isFree(1), isFree(0.75), isFree(0.5)]);
    allowance.use();
  }
  assert.deepEqual(seen, [[1, true, true, true], [2, true, true, true], [3, true, true, false], [4, false, false, false]]);
});

test('a limit of a single request leaves nothing for others, but doesn’t stop the app', () => {
  const { clock, allowance } = setUp();
  allowance.use();
  allowance.learn(limits('1:10:0', '1:10:60'));
  assert.ok(allowance.waitFor() > 9_000);
  clock.now += 11_000;
  assert.deepEqual([allowance.waitFor(), allowance.waitFor({ share: 0.1 })], [0, 0]);
});

test('says when an answer arrives, as it may allow more', async () => {
  const { allowance } = setUp();
  allowance.use();
  const answers = [];
  const waiting = [1, 2].map((name) => allowance.learned().then(() => answers.push(name)));
  await Promise.resolve();
  assert.deepEqual(answers, []);
  allowance.learn(limits('1:10:0,1:60:0'));
  await Promise.all(waiting);
  assert.deepEqual(answers, [1, 2]);
});

test('counts requests it did not send itself', () => {
  const { allowance } = setUp();
  allowance.use();
  allowance.learn(limits('5:10:0,5:60:0')); // four came from the player's browser
  assert.ok(allowance.waitFor() > 9_000);
});

test('sits out a lockout', () => {
  const { clock, allowance } = setUp();
  allowance.use();
  allowance.learn(limits('6:10:60,6:60:0'));
  assert.ok(allowance.waitFor() >= 60_000);
  clock.now += 62_000;
  assert.equal(allowance.waitFor(), 0);

  allowance.learn(new Headers({ 'Retry-After': '120' }));
  assert.ok(allowance.waitFor() >= 120_000);
});

test('obeys every rule when there are several', () => {
  const { allowance } = setUp();
  allowance.use();
  allowance.learn(
    new Headers({
      'X-Rate-Limit-Rules': 'Ip,Account',
      'X-Rate-Limit-Ip': '10:10:60',
      'X-Rate-Limit-Ip-State': '1:10:0',
      'X-Rate-Limit-Account': '1:5:60',
      'X-Rate-Limit-Account-State': '1:5:0',
    }),
  );
  assert.ok(allowance.waitFor() > 4_000 && allowance.waitFor() <= 6_000);
});
