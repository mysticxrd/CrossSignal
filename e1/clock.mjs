// The case clock (ticket 10b; section 8 decision 9): one per run, owned by the run and never by the backend. It
// starts at the case's frozen "now" and ends at its horizon, the 7 hidden days later that the world holds (F7). Only
// `wait`, and later the demo's logged advance control, move it; wall time never does, and nothing moves it back. The
// simulator reads it through `now`, so every read answers as of the same second the tools report.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { possibleNows } from './world.mjs';

const DAY = 86400;

// `now` must be one of the world's possible "now"s, which F7 guarantees have `future_days` full GA4 days after
// them, so the horizon never passes the world's last record. A demo session (ticket 27a) keeps one clock across its
// runs, so it may pass a later `horizon`, up to the last possible "now"'s own: the world's last record.
export function openCaseClock({ world, now, horizon = now + world.version.future_days * DAY }) {
  const nows = possibleNows(world);
  requireThat(nows.includes(now), `case clock: ${now} is not a possible "now" of this world`);
  requireThat(Number.isInteger(horizon) && horizon >= now && horizon <= nows.at(-1) + world.version.future_days * DAY,
    `case clock: the horizon ${horizon} is outside this world`);
  let current = now;
  return Object.freeze({
    horizon,
    now: () => current,
    // Moves the clock `seconds` forward and answers the new "now". Past the horizon is a harness error: a tool that
    // moves the clock checks the hours left first and answers the model with them.
    advance(seconds) {
      requireThat(Number.isInteger(seconds) && seconds > 0, `case clock: advance takes whole seconds above 0, not ${seconds}`);
      requireThat(current + seconds <= horizon, `case clock: ${current} + ${seconds} s is past the horizon ${horizon}`);
      current += seconds;
      return current;
    },
  });
}
