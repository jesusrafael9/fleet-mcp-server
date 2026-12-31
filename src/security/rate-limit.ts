import type { Clock } from '../simulator/clock.js';

export interface RateLimit {
  allowed: boolean;
  /** Requests left in the current window. */
  remaining: number;
  /** Seconds until the window ends and the count starts again. */
  retryAfterSeconds: number;
}

const MAX_TRACKED_KEYS = 10_000;

/**
 * Fixed-window rate limiter kept in memory: at most `limit` requests per key
 * in each window. Simple on purpose: one process, one counter per token. The
 * clock is injected, so tests do not wait.
 */
export class RateLimiter {
  readonly #limit: number;
  readonly #windowMs: number;
  readonly #clock: Clock;
  readonly #windows = new Map<string, { startedMs: number; count: number }>();

  constructor(options: { limit: number; windowMs: number; clock: Clock }) {
    this.#limit = options.limit;
    this.#windowMs = options.windowMs;
    this.#clock = options.clock;
  }

  /** Counts one request for `key` and says whether it may proceed. */
  take(key: string): RateLimit {
    const nowMs = this.#clock.now().getTime();
    let window = this.#windows.get(key);
    if (!window || nowMs - window.startedMs >= this.#windowMs) {
      if (this.#windows.size >= MAX_TRACKED_KEYS) this.#forgetFinished(nowMs);
      window = { startedMs: nowMs, count: 0 };
      this.#windows.set(key, window);
    }
    window.count += 1;
    return {
      allowed: window.count <= this.#limit,
      remaining: Math.max(0, this.#limit - window.count),
      retryAfterSeconds: Math.max(1, Math.ceil((window.startedMs + this.#windowMs - nowMs) / 1000)),
    };
  }

  #forgetFinished(nowMs: number): void {
    for (const [key, window] of this.#windows) {
      if (nowMs - window.startedMs >= this.#windowMs) this.#windows.delete(key);
    }
  }
}
