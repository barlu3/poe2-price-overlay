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
  assert.equal(allowance.wait, 0);
  allowance.use();
  assert.ok(allowance.wait > 0);
  allowance.learn(limits('1:10:0,1:60:0'));
  assert.equal(allowance.wait, 0);
  clock.now += 1;
});

test('never exceeds any of the announced limits, whatever the pace', () => {
  const { clock, allowance } = setUp();
  const sent = [];
  allowance.use();
  sent.push(clock.now);
  allowance.learn(limits('1:10:0,1:60:0'));
  for (let i = 0; i < 100; i++) {
    clock.now += allowance.wait;
    assert.equal(allowance.wait, 0, 'waiting as told is enough');
    allowance.use();
    sent.push(clock.now);
    clock.now += 20;
  }
  for (const [max, seconds] of [[5, 10], [15, 60]]) {
    for (const start of sent) {
      const inWindow = sent.filter((time) => time >= start && time < start + seconds * 1000).length;
      assert.ok(inWindow <= max, `${inWindow} requests in ${seconds} seconds`);
    }
  }
});

test('counts requests it did not send itself', () => {
  const { allowance } = setUp();
  allowance.use();
  allowance.learn(limits('5:10:0,5:60:0')); // four came from the player's browser
  assert.ok(allowance.wait > 9_000);
});

test('sits out a lockout', () => {
  const { clock, allowance } = setUp();
  allowance.use();
  allowance.learn(limits('6:10:60,6:60:0'));
  assert.ok(allowance.wait >= 60_000);
  clock.now += 62_000;
  assert.equal(allowance.wait, 0);

  allowance.learn(new Headers({ 'Retry-After': '120' }));
  assert.ok(allowance.wait >= 120_000);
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
  assert.ok(allowance.wait > 4_000 && allowance.wait <= 6_000);
});
