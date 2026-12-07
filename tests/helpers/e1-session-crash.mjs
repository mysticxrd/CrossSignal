import { writeSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { restartId } from '../../e1/run.mjs';
import { codeInvestigator } from '../../e1/session-investigate.mjs';
import { SESSION_WATCH } from '../../e1/session-watch.mjs';
import { openSession } from '../../e1/session.mjs';
import { OrderBudget } from '../../order-recovery/budget.mjs';
import { captureCase } from './e1-exec-case.mjs';

export const fixture = captureCase();
export const waitHours = 1;
const watch = { ...SESSION_WATCH, stamp: async () => ({ fixed: 'resolved', reason: null, windows: [] }) };
const stop = () => {
  writeSync(1, 'stopped\n');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
};

export function openCrashSession(dir, mode = 'normal') {
  const { key, world, rebuild, money } = fixture;
  const budget = new OrderBudget(join(dir, 'budget.sqlite'), 0);
  const policy = async function* () {
    if (['with-wait', 'mid-run', 'awaiting'].includes(mode)) yield [['wait', { hours: waitHours, reason: 'Check after one case hour.' }]];
    if (mode === 'mid-run') stop();
    const proposal = mode === 'after-price-no-cause' || mode === 'after-price-wait'
      ? { ...money, cause: 'none', summary: 'Check the dip.', evidence_ids: [], effects: [],
        recheck_at: mode === 'after-price-wait' ? key.now + waitHours * 3600 : null }
      : money;
    yield [['propose', proposal]];
  };
  const code = codeInvestigator({ name: 'session-crash', policy, budget });
  const starts = [];
  const investigate = async args => {
    starts.push({ now: args.clock.now(), horizon: args.clock.horizon });
    if (mode === 'after-claim') {
      budget.claim(args.restart ? restartId(args.runId) : args.runId, 'code');
      stop();
    }
    const out = await code(args);
    if (mode.startsWith('after-price')) {
      const append = out.log.append.bind(out.log);
      out.log.append = (type, fields) => {
        const result = append(type, fields);
        if (type === 'priced_proposal') stop();
        return result;
      };
    }
    return out;
  };
  try {
    const session = openSession({ dir, sessionId: 'crash-session', world, start: key.now, lockPath: join(dir, 'batch.lock'),
      watch, rebuild, investigate, claimed: code.claimed });
    let closed = false;
    const close = () => { if (!closed) { session.close(); budget.close(); closed = true; } };
    return { session, starts, claimed: code.claimed, close };
  } catch (error) {
    budget.close();
    throw error;
  }
}

export function decision(session, approved = true) {
  const ready = session.events().find(e => e.template === 'proposal_ready');
  return session.decideFix({ runId: ready.run_id, pricedHash: ready.figures.priced_hash, approved,
    confirmed: ready.figures.priced.escalations, approver: 'merchant' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dir, mode] = process.argv.slice(2);
  const { session } = openCrashSession(dir, mode);
  await session.advance('1h');
  if (mode === 'awaiting') {
    await session.advance('next_event');
    stop();
  }
  if (mode === 'after-run-close') {
    const log = session.runLog(session.state().dip.last.run_id), close = log.close.bind(log);
    log.close = (...args) => { close(...args); stop(); };
    await decision(session);
  }
}
