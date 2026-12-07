// Ticket 27b (decision `watch-adapter`): the watch a demo session runs after a run has closed. In an eval run the watch
// moves the run's own clock and ends before its log closes (ticket 22a, e1/finish.mjs); in a session the clock moves
// by hand, so the session starts a watch, waits until its clock reaches `dueAt(from)`, then asks for the stamp and
// writes it to the session log as `watch_stamp`. A session watch is
//   { name, dueAt(from) -> unix s, stamp({ from, now, horizon, backend, calendar }) -> { fixed, reason, windows } }
// where `now` is the session clock's reading, at or after dueAt(from). Tests may pass a stub with the same shape.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { WATCH, watchResult } from './watch.mjs';

const DAY = 86400;

// Ticket 22a's watch, unchanged: two 24 h windows from `from`. watchResult moves its clock to the end of its windows
// before it reads; the session's clock is already there, so it gets a view that starts at `from` and only checks.
export const SESSION_WATCH = Object.freeze({
  name: 'watch-48h',
  dueAt: from => from + WATCH.windows * DAY,
  async stamp({ from, now, horizon, backend, calendar }) {
    let at = from;
    const clock = Object.freeze({ horizon, now: () => at, advance(seconds) {
      requireThat(at + seconds <= now, `session watch: the session clock (${now}) has not reached ${at + seconds}`);
      at += seconds;
      return at;
    } });
    const { fixed, reason, windows } = await watchResult({ backend, clock, events: [], calendar });
    return { fixed, reason, windows };
  },
});

// Checks a session watch's shape before a session takes it.
export function requireWatch(watch) {
  requireThat(typeof watch?.name === 'string' && typeof watch.dueAt === 'function' && typeof watch.stamp === 'function',
    'session: `watch` must be { name, dueAt, stamp }');
}
