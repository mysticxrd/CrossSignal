// Tickets 10 and 13: records the merchant demo's investigations, one store at a time. The stores, the checks and the
// choice rule are in merchant-demo/recording.mjs; e1/batch.mjs makes the runs, and never makes one twice.
//   node scripts/merchant-demo-record.mjs          a rehearsal: code plays the AI, nothing is sent or spent
//   node scripts/merchant-demo-record.mjs --live   three paid runs of DeepSeek V4.1 Flash, on the owner's word only
//   --second, with either                          the second incident's store, where nothing needs repairing
// Both make three runs one after another, check each, choose the first that passes and write report.md beside the logs:
// a rehearsal in a new folder, the live runs in outputs/merchant-demo/. If a live start is cut short, the same command
// goes on from there; once all three are closed it only writes the report again, and needs no key.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { harnessVersion, planBatch, readLog, runBatch, surveyBatch } from '../e1/batch.mjs';
import { FLOORS, checklist } from '../e1/checklist.mjs';
import { CODE_KEY, codeCard, codeProvider } from '../e1/code-provider.mjs';
import { LOOP_CAPS } from '../e1/loop.mjs';
import { loadPriceCard } from '../e1/price-card.mjs';
import { PROMPTS } from '../e1/prompt.mjs';
import { checkCatalog } from '../e1/provider.mjs';
import { reconcile } from '../e1/reconcile.mjs';
import { restartId } from '../e1/run.mjs';
import { CAP_MICROS, RUNS, STORES, checkRun, demoStore, misfit } from '../merchant-demo/recording.mjs';
import { OrderBudget, spendCeilingMicros } from '../order-recovery/budget.mjs';
import { LIVE_CARD, corrections, nebiusKey, sharedLedgerPath, sharedLockPath } from './e1-batch.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url))), system = PROMPTS.v4;
const usd = micros => `$${(micros / 1e6).toFixed(4)}`;

// The ledger with a limit over `ids` together, tested in the transaction that reserves each request's worst case. The
// batch's own cap is tested only as a run starts, and a run may spend for some time after that.
export class CappedBudget extends OrderBudget {
  constructor(path, ceilingMicros, { ids, capMicros }) { super(path, ceilingMicros); Object.assign(this, { ids, capMicros }); }
  reserve(runId, attempt, micros) {
    super.reserve(runId, attempt, micros, () => {
      if (this.usedMicrosBy(this.ids) + micros > this.capMicros) throw new Error('spend_ceiling_reached');
    });
  }
}

// The runs are the ledger's, not the folder's: had the prompt or the code changed since, or the logs been deleted, the
// batch would see new runs to make and make more than the three agreed.
function refuseMore(budget, folder, ids, store) {
  const made = budget.db.prepare('SELECT id FROM runs').all().map(r => r.id).filter(id => id.startsWith(`${store.id}-`));
  const others = made.filter(id => !ids.includes(id));
  requireThat(others.length === 0, `merchant demo: runs were already made under another version (${others.join(', ')}); no more are made`);
  requireThat(made.length === 0 || existsSync(join(folder, 'batch.json')), `merchant demo: ${made.length} runs were already made and their logs are not in ${folder}`);
  // A run that sent anything had a log. Without it the batch would take the run for one that never began, and pay again.
  const lost = [...new Set(budget.sendsBy(ids).map(r => r.run))].filter(id => { const log = readLog(folder, id); return !log || log.events?.length === 0; });
  requireThat(lost.length === 0, `merchant demo: the log of ${lost.join(', ')} is missing, though the run was made`);
}

// Makes the three runs and returns { runs, chosen, report }. Tests replace where things live and what answers.
export async function record({ live = false, which = 'first', dir, lockPath, ledgerPath, ceilingMicros, capMicros = CAP_MICROS, env = process.env,
  envFile = resolve(root, '.env'), fetchImpl = globalThis.fetch, fetchFor = () => fetchImpl, log = console.log } = {}) {
  const store = demoStore(STORES[which]), batch = live ? store.id : 'rehearsal', card = live ? loadPriceCard(LIVE_CARD) : codeCard('rehearsal');
  if (!dir) {
    dir = resolve(root, 'outputs/merchant-demo');
    mkdirSync(dir, { recursive: true });
    if (!live) dir = mkdtempSync(join(dir, 'rehearsal-'));
  }
  const plan = { batch, cases: [store], repeats: RUNS, system, dir }, folder = join(dir, batch);
  const ids = planBatch({ batch, cases: [store], repeats: RUNS, harness: harnessVersion({ system }) })
    .flatMap(r => [r.run_id, restartId(r.run_id)]);
  mkdirSync(folder, { recursive: true });
  // A rehearsal has a ledger of its own whose ceiling is zero, so it could not spend if it tried.
  const budget = live ? new CappedBudget(ledgerPath ?? sharedLedgerPath(), ceilingMicros ?? spendCeilingMicros(), { ids, capMicros })
    : new CappedBudget(join(folder, 'ledger.sqlite'), 0, { ids, capMicros: 0 });
  let made;
  try {
    const paying = live && surveyBatch({ ...plan, budget }).some(r => r.state !== 'done'), apiKey = paying ? nebiusKey(env, envFile) : CODE_KEY;
    await runBatch({ ...plan, card, apiKey, budget, concurrency: 1,
      capMicros: live ? capMicros : 0, runMicros: live ? LOOP_CAPS.run_micros : 0,
      lockPath: live ? lockPath ?? sharedLockPath() : join(dir, 'lock.sqlite'),
      fetchFor: live ? fetchFor : ({ repeat }) => codeProvider(card, REHEARSAL[which][repeat - 1]).fetchImpl,
      onLocked: async () => {
        refuseMore(budget, folder, ids, store);
        if (paying) await checkCatalog({ card, key: apiKey, fetchImpl });
      },
      onFinished: async runs => { made = await examine(runs, { folder, budget, store, card }); } });
  } finally {
    budget.close();
  }
  const report = reportOf(made, { live, card, capMicros, which });
  writeFileSync(join(folder, 'report.md'), report);
  log(`${report}\nLogs and report in ${folder}`);
  return { ...made, report, folder };
}

// Every attempt of every run, with its checks. A run counts by its last attempt, and the first run whose last attempt
// passes every check is the one shown. While a run is still to be made, nothing after it is chosen.
async function examine(planned, { folder, budget, store, card }) {
  const runs = [], logs = [], rows = budget.sendsBy(planned.flatMap(r => [r.run_id, restartId(r.run_id)]));
  for (const { run_id, repeat, status } of planned) {
    const attempts = [];
    for (const id of [run_id, restartId(run_id)]) {
      const found = readLog(folder, id);
      if (!found?.events?.length) { if (budget.claimed(id)) attempts.push({ id, status: 'started and left no log', spent: spentBy(rows, id), checks: [] }); continue; }
      logs.push({ id, events: found.events });
      const proposal = found.events.find(e => e.type === 'proposal')?.arguments ?? null, last = found.events.at(-1);
      const errors = found.events.filter(e => e.type === 'send_attempt' && e.error).map(e => `HTTP ${e.http_status}: ${e.error}`);
      const checks = await checkRun(found.path, { store, card, system });
      attempts.push({ id, path: found.path, status: last.status, error: last.error ?? null, errors, proposal, spent: spentBy(rows, id), checks });
    }
    const last = attempts.at(-1), passes = Boolean(last?.checks.length) && last.checks.every(c => c.ok);
    runs.push({ repeat, status, attempts, passes, misfit: passes ? misfit(last.path, { store, card }) : null });
  }
  const first = runs.find(r => r.passes || unmade(r));
  return { runs, chosen: first?.passes ? first : null, mismatches: reconcile(logs, rows, corrections()).mismatches };
}
const unmade = run => run.status === 'not_admitted';
// What a run was charged, and what the ledger holds at its worst case because no cost came back. The limit counts both.
function spentBy(rows, id) {
  const mine = rows.filter(r => r.run === id), total = (list, of) => list.reduce((sum, r) => sum + of(r), 0);
  return { charged: total(mine, r => r.accounted ?? 0), held: total(mine, r => r.accounted === null ? r.reserved : 0) };
}
const cost = ({ charged, held }) => `${usd(charged)} charged${held ? ` and ${usd(held)} held, its cost never reported` : ''}`;

const effectText = e => `${e.type}${e.order_ids.length ? ` (${e.order_ids.join(', ')})` : ''}`;
function reportOf({ runs, chosen, mismatches }, { live, card, capMicros, which }) {
  const spent = runs.flatMap(r => r.attempts).reduce((sum, { spent: s }) => ({ charged: sum.charged + s.charged, held: sum.held + s.held }), { charged: 0, held: 0 });
  const lines = [live ? `# Recording the ${which} incident` : '# Rehearsal: code played the AI, and no model ran', '',
    `Store \`${STORES[which].id}\`, world ${STORES[which].hash.slice(0, 12)}. ${live ? `Model ${card.model}, prompt v4. ${cost(spent)}, under a limit of ${usd(capMicros)}.` : 'Nothing was sent and nothing was spent.'}`,
    'The store was picked by hand. Passing the checks says a run can be shown, not that the AI was right.', '',
    chosen ? `**Shown: run ${chosen.repeat}**, the first that passed every check.` : runs.some(unmade) ? '**Not finished: a spending limit stopped a run, so none is chosen yet.**' : '**No run passed every check, so none is shown.**'];
  for (const run of runs) {
    const why = run === chosen ? 'shown' : unmade(run) ? `a spending limit refused ${run.attempts.length ? 'its restart' : 'it'}`
      : run.passes ? `not shown: ${chosen ? `run ${chosen.repeat} passed first` : 'an earlier run is not finished'}` : run.status === 'not_scored' ? 'not shown: both attempts were cut off' : 'not shown: it failed a check';
    lines.push('', `## Run ${run.repeat}: ${why}`);
    for (const [i, a] of run.attempts.entries()) {
      lines.push('', `${i ? 'Restart' : 'Attempt'} \`${a.id}\`: ${a.status}${a.error ? ` (${a.error})` : ''}, ${cost(a.spent)}`);
      if (a.errors?.length) lines.push('', ...a.errors.map(e => `- ${e.replace(/\s+/g, ' ')}`));
      if (a.proposal) lines.push('', `- Cause: ${a.proposal.cause}`, `- Fix: ${a.proposal.effects.map(effectText).join('; ') || 'none'}`, `- Summary: ${a.proposal.summary.replace(/\s+/g, ' ')}`,
        ...a.proposal.asks.map(q => `- Asks about order ${q.order_id}: ${q.reason.replace(/\s+/g, ' ')}`), ...a.proposal.side_findings.map(f => `- Another problem it reports: ${f.summary.replace(/\s+/g, ' ')}`));
      if (a.checks.length) lines.push('', ...a.checks.map(c => `- ${c.ok ? 'pass' : 'FAIL'}: ${c.check} (${c.detail})`));
    }
    if (run.passes) lines.push('', run.misfit ? `Does not fit the demo's format yet: ${run.misfit}` : 'Fits the demo\'s format.');
  }
  if (mismatches.length) lines.push('', '## The ledger and the logs disagree', '', ...mismatches.map(m => `- ${m}`));
  return `${lines.join('\n')}\n`;
}

// What the rehearsal's three runs do in the AI's place, so that each way the choice can go is seen once: a run that
// finds nothing, one that reads and cites each order it fixes, and one that fixes the same orders and cites none.
const edited = (policy, edit) => async function* (trigger) {
  const run = policy(trigger), seen = [];
  for (let step = await run.next(); ; ) {
    if (step.value[0][0] === 'propose') return yield* edit(step.value[0][1], seen, trigger);
    const results = yield step.value;
    seen.push(...results);
    step = await run.next(results);
  }
};
async function* plain(proposal) { yield [['propose', { ...proposal, claims: [] }]]; }
const figures = cites => async function* (proposal, seen) {
  const orders = proposal.effects.flatMap(e => e.order_ids), notes = [];
  for (let i = 0; cites && i < orders.length; i += LOOP_CAPS.reads_per_turn)
    notes.push(...yield orders.slice(i, i + LOOP_CAPS.reads_per_turn).map(id => ['wc_get_order', { order_id: id }]));
  const paid = seen.flatMap(e => e.result?.items ?? []).filter(p => p.entity === 'payment' && notes.some(n => JSON.stringify(n.result.notes).includes(p.order_id)));
  const claim = (id, tool, filters, measure, unit) => ({ id, source: { tool, from: STORES.first.now - 86400, to: STORES.first.now },
    filters: Object.entries(filters).map(([key, value]) => ({ key, value })), measure, unit, period: 'window', operation: 'value', whole: null, precision: 0 });
  const stuck = { woocommerce_status: 'pending', razorpay_status: 'captured' };
  yield [['propose', { ...proposal, summary: 'Paid in Razorpay and unpaid in the store: {c1}, {c2}. Messages that did not arrive: {c3}.',
    evidence_ids: cites ? [...orders.map(id => `order:${id}`), ...new Set(paid.map(p => p.id))].slice(0, 20) : [],
    claims: [claim('c1', 'compare_records', stuck, 'count', 'orders'), claim('c2', 'compare_records', stuck, 'inr', 'rupees'),
      claim('c3', 'webhook_delivery_stats', {}, 'not_delivered', 'deliveries')] }]];
};
// The second store's three: one that proposes a fix it does not need, and two that change nothing, the first citing the
// website's visits.
const visits = async function* (proposal) {
  yield [['ga4_run_report', { dateRanges: ['2026-11-18', '2026-11-11'].map(day => ({ startDate: day, endDate: day })), dimensions: [{ name: 'date' }], metrics: [{ name: 'sessions' }], cursor: null }]];
  yield* plain({ ...proposal, cause: 'traffic_drop', summary: 'Fewer people visited the store.', evidence_ids: ['ga4:2026-11-11', 'ga4:2026-11-18'] });
};
const REHEARSAL = {
  first: [edited(FLOORS.no_cause, plain), edited(checklist, figures(true)), edited(checklist, figures(false))],
  second: [edited(FLOORS.always_670, plain), edited(checklist, visits), edited(checklist, plain)],
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    requireThat(new Set(args).size === args.length && args.every(a => ['--live', '--second'].includes(a)), `the only options are --live and --second, not ${args.join(' ')}`);
    await record({ live: args.includes('--live'), which: args.includes('--second') ? 'second' : 'first' });
  } catch (error) {
    console.error(error.detail ? `${error.message}\n${error.detail}` : error.message);
    for (const a of error.attempts ?? []) if (a.error) console.error(`  HTTP ${a.httpStatus}: ${a.error}`);
    process.exitCode = 1;
  }
}
