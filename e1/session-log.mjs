// Ticket 27a (section 8 decision 10; ADR 0007's format): one append-only `session.jsonl` per demo session, the record
// around its runs. Each line is the canonical JSON of one event, fsynced before append() returns, with `seq` and
// `prev` (the sha256 of the line before; zeros for the header) as in the run log, so verifyChain checks both. It is a
// separate record (decision `separate-log`): run logs stay as they are, and the session names each one by run id and
// head. Eval runs have none. The session's writer lock is the global batch lock, which e1/session.mjs takes.
import { closeSync, existsSync, openSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { canonicalJson } from './canonical.mjs';
import { cutTornTail, readAll, sha256, writeAll } from './durable.mjs';
import { ZERO, verifyChain } from './run-log.mjs';

export const SESSION_EVENTS = new Set([
  'header', 'clock_advance', 'trigger', 'dip_opened', 'run_started', 'run_closed', 'notice', 'dip_closed', 'dip_rearmed',
]);

// Plain JSON only, so the reader rebuilds these exact values: a value JSON would drop or change (undefined, NaN, a
// Date, a class instance) is refused before anything is written.
const plain = value => value === null || typeof value === 'string' || typeof value === 'boolean'
  || (Number.isFinite(value) && !Object.is(value, -0))
  || (Array.isArray(value) ? value.length === Object.keys(value).length && value.every(plain)
    : typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype && Object.values(value).every(plain));

export class SessionLog {
  constructor(path, fd, seq, head) { Object.assign(this, { path, fd, seq, head, closed: false }); }

  append(type, fields = {}) {
    requireThat(!this.closed, `session log ${this.path} is closed`);
    requireThat(SESSION_EVENTS.has(type), `unknown session-log event type: ${type}`);
    for (const key of ['seq', 'prev', 'type']) requireThat(!(key in fields), `session-log field ${key} is set by the log`);
    requireThat(plain(fields), `session-log ${type} fields must be plain JSON values`);
    const line = canonicalJson({ ...fields, type, seq: this.seq, prev: this.head });
    try { writeAll(this.fd, `${line}\n`); } catch (error) { this.closed = true; throw error; }
    const event = { ...fields, type, seq: this.seq, prev: this.head };
    this.seq += 1; this.head = sha256(line);
    return event;
  }

  close() { if (!this.closed) { closeSync(this.fd); this.closed = true; } }
}

// The events of a session log; a broken chain throws.
export function readSession(path) {
  const chain = verifyChain(readFileSync(path, 'utf8'));
  requireThat(chain.ok, `session log ${path} breaks at seq ${chain.error?.seq}: ${chain.error?.reason}`);
  return chain.events;
}

// Opens the session log at `path`: a new one gets `header`; an existing one must carry the same header (a session
// never continues on another world or settings), and a torn last line is cut and saved beside it first.
export function openSessionLog(path, header) {
  if (!existsSync(path)) {
    const log = new SessionLog(path, openSync(path, 'wx'), 0, ZERO);
    return { log, events: [log.append('header', header)] };
  }
  const fd = openSync(path, 'r+');
  try {
    const bytes = readAll(fd), end = bytes.lastIndexOf(0x0a) + 1;
    const chain = verifyChain(bytes.subarray(0, end).toString('utf8'));
    requireThat(chain.ok, `session log ${path} breaks at seq ${chain.error?.seq}: ${chain.error?.reason}`);
    const logged = { ...chain.events[0] };
    for (const key of ['type', 'seq', 'prev']) delete logged[key];
    requireThat(chain.events[0]?.type === 'header' && isDeepStrictEqual(logged, header), `session log ${path} was opened with another header`);
    cutTornTail(path, fd, bytes, end);
    return { log: new SessionLog(path, openSync(path, 'a'), chain.events.length, chain.head), events: chain.events };
  } finally { closeSync(fd); }
}
