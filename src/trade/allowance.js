// Keeps requests within the limits the trade site announces with every answer.
//
// Going over them locks out the whole internet connection for minutes, including the trade site
// in the player's browser. So this counts along, waits before a request instead of after a refusal,
// and leaves something for the browser. The headers look like this:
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
  #waiting = []; // for the next answer

  constructor(now = Date.now) {
    this.now = now;
  }

  /** Whether the site has said how much it allows. */
  get isKnown() {
    return this.#rules !== CAREFUL;
  }

  /**
   * Milliseconds until the next request may go out.
   * @param share  how much of every limit it may use up. The less it matters, the smaller
   */
  waitFor({ share = 1 } = {}) {
    const now = this.now();
    let ready = Math.max(now, this.#lockedUntil);
    for (const { max, seconds } of this.#rules) {
      const most = Math.max(Math.min(Math.floor(max * share) + 1, max - 1), 1);
      const recent = this.#used.filter((time) => time > now - this.#span(seconds));
      // With that many used, the oldest ones have to drop out first.
      if (recent.length >= most) ready = Math.max(ready, recent[recent.length - most] + this.#span(seconds));
    }
    return ready - now;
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
    for (const resolve of this.#waiting.splice(0)) resolve();
  }

  /** Resolves with the next answer, as there may be more room than it seemed before that. */
  learned() {
    return new Promise((resolve) => this.#waiting.push(resolve));
  }

  #span(seconds) {
    return (seconds + SLACK) * 1000;
  }
}
