export interface Clock {
  now(): Date;
}

/** The only place in the codebase that reads the real time. */
export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}

/** Clock for tests: it moves only when told to. */
export class FixedClock implements Clock {
  #ms: number;

  constructor(instant: Date) {
    this.#ms = instant.getTime();
  }

  now(): Date {
    return new Date(this.#ms);
  }

  set(instant: Date): void {
    this.#ms = instant.getTime();
  }

  advanceMinutes(minutes: number): void {
    this.#ms += minutes * 60_000;
  }
}

/**
 * Simulated time: starts at `startAt` and then advances at the pace of the
 * underlying clock. Lets the server run "inside" the generated window no
 * matter what the real date is.
 */
export class SimulatedClock implements Clock {
  readonly #startMs: number;
  readonly #sourceStartMs: number;
  readonly #source: Clock;

  constructor(startAt: Date, source: Clock) {
    this.#startMs = startAt.getTime();
    this.#source = source;
    this.#sourceStartMs = source.now().getTime();
  }

  now(): Date {
    return new Date(this.#startMs + (this.#source.now().getTime() - this.#sourceStartMs));
  }
}
