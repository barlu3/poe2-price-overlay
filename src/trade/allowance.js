// Keeps requests within the limits the trade site announces with every answer.
//
// Going over them locks out the whole internet connection for minutes, including the trade site
// in the player's browser. So this counts along, and waits before a request instead of after a
// refusal. The headers look like this:
//
//   X-Rate-Limit-Rules: Ip
//   X-Rate-Limit-Ip: 5:10:60,15:60:300        5 requests in 10 seconds, or a 60 second lockout
//   X-Rate-Limit-Ip-State: 1:10:0,4:60:0      1 used in the last 10 seconds, no lockout running

// Until the first answer arrives: one request at a time, a few seconds apart.
const CAREFUL = [{ max: 1, seconds: 3 }];
// Requests count when they reach the server, a moment after they were sent.
const SLACK = 1;

export class Allowance {
  #rules = CAREFUL;
  #used = []; // when, oldest first
  #lockedUntil = 0;

  constructor(now = Date.now) {
    this.now = now;
  }

  /** Milliseconds until the next request may go out. */
  get wait() {
    const now = this.now();
    let ready = Math.max(now, this.#lockedUntil);
    for (const { max, seconds } of this.#rules) {
      const recent = this.#used.filter((time) => time > now - this.#span(seconds));
      // With the limit reached, the oldest request that counts has to drop out first.
      if (recent.length >= max) ready = Math.max(ready, recent[recent.length - max] + this.#span(seconds));
    }
    return ready - now;
  }

  /** True once more than half of any limit is used, so that nice-to-have requests can be left out. */
  get isShort() {
    const now = this.now();
    return this.#rules.some(({ max, seconds }) => this.#used.filter((time) => time > now - this.#span(seconds)).length * 2 > max);
  }

  /** Call when sending a request. */
  use() {
    const now = this.now();
    const longest = Math.max(...this.#rules.map((rule) => rule.seconds));
    this.#used = [...this.#used.filter((time) => time > now - this.#span(longest)), now];
  }

  /** Call with the headers of every answer, refused ones included. */
  learn(headers) {
    const now = this.now();
    const retryAfter = Number(headers.get('retry-after'));
    if (retryAfter > 0) this.#lockedUntil = Math.max(this.#lockedUntil, now + this.#span(retryAfter));

    const names = headers.get('x-rate-limit-rules')?.split(',').map((name) => name.trim().toLowerCase()) ?? [];
    const read = (name) => (headers.get(name) ?? '').split(',').filter(Boolean).map((part) => part.split(':').map(Number));
    const rules = [];
    for (const name of names) {
      const states = read(`x-rate-limit-${name}-state`);
      for (const [i, [max, seconds]] of read(`x-rate-limit-${name}`).entries()) {
        if (!(max > 0 && seconds > 0)) continue;
        rules.push({ max, seconds });
        const [used = 0, , locked = 0] = states[i] ?? [];
        if (locked > 0) this.#lockedUntil = Math.max(this.#lockedUntil, now + this.#span(locked));
        // The site may have seen more than this app sent, for example from the player's browser.
        const known = this.#used.filter((time) => time > now - this.#span(seconds)).length;
        for (let n = known; n < used; n++) this.#used.push(now);
      }
    }
    if (rules.length) this.#rules = rules;
  }

  #span(seconds) {
    return (seconds + SLACK) * 1000;
  }
}
