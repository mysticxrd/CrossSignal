// Ticket 20c: `npm run e1:batch`, a batch of development cases run by a code policy (e1/batch.mjs runBatch).
//   npm run e1:batch -- --batch <name> [--method checklist] [--repeats 3] [--cases dev-01,dev-05]
// Logs go under outputs/e1-runlogs/<batch>/; a stop is the file controls/stop-<run id> there, the operator's switch
// controls/switch. The batch lock sits beside the shared ledger in the git common folder, so one batch runs at a time
// across every worktree. Start the same command again after a kill and it runs only what the kill left unfinished.
// A code policy spends nothing, so the batch keeps its own ledger at a ceiling of zero in its folder and never opens
// the shared one (decision `own-ledger`).
//
// Ticket 33b: a model batch, paid, on the owner's word only.
//   npm run e1:batch -- --live --batch <name> --prompt v3|v4 --max-usd <usd> [--model <price card>] [--effort low|high]
//     [--output-limit 8192|32768] [--repeats 3] [--cases ...] [--estimate]
// DeepSeek V4.1 Flash on Nebius through the E1 provider, the agent's prompt (e1/prompt.mjs), and the shared ledger at
// order-recovery/spend.json's ceiling, so its spend counts against the one lifetime limit every worktree shares. The
// key comes from NEBIUS_API_KEY in the environment, else from .env at the checkout root, and is never printed. One
// unpaid catalog check runs before anything is claimed. `--max-usd` (decision `batch-cap`) caps what the batch's runs
// may hold in the ledger: admission refuses a run once that and (runs in flight + 1) x $0.50 would pass it. Each start
// sets its own cap and prints it, so the owner can raise it without renaming the batch; it is not pinned.
// `--estimate` prints the worst case of what is still to run against the cap and the ceiling. It sends nothing and
// reads the ledger read-only, and it says so instead when the start it describes would be refused.
// After a live batch, each void or crashed run is printed with the provider's errors as the run log holds them,
// key already hidden (e1/provider.mjs).
// Ticket 45C2: --prompt names the agent prompt, v4 (claims, with toolset version 4) or v3 (frozen with its toolset),
// and has no default, so no batch changes which one it measures without saying so.
// --model and --effort default to the agent's own, DeepSeek V4.1 Flash 1017 at low; both are pinned in batch.json and
// printed. The summary shortener runs on the batch's model and always at low (e1/shorten.mjs).
// --output-limit defaults to the agent's own 8,192 tokens a reply, reasoning included; 32768 also gives each send longer
// to answer (e1/loop.mjs OUTPUT_LIMITS). It is part of the harness version, and pinned and printed as well.
//
// Ticket 33c: the closing check. Each planned run prints its status and what it spent in the ledger, settled and still
// held. Every log is replayed from its recorded answers with nothing sent (e1:replay --check does one), and every
// send_attempt line is matched with its ledger row (e1/reconcile.mjs). A log that replays differently or a row that
// disagrees exits 1 once everything is printed, and writes nothing (decision `reconcile-exit`). A code batch closes
// with the same replay.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, parseEnv } from 'node:util';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { NAME, batchPin, harnessVersion, readLog, runBatch, samePin, surveyBatch } from '../e1/batch.mjs';
import { buildCase } from '../e1/case.mjs';
import { CODE_KEY, codeCard, codeProvider } from '../e1/code-provider.mjs';
import { LOOP_CAPS, OUTPUT_LIMITS } from '../e1/loop.mjs';
import { loadPriceCard } from '../e1/price-card.mjs';
import { reconcile } from '../e1/reconcile.mjs';
import { PROMPTS } from '../e1/prompt.mjs';
import { checkCatalog, validKey } from '../e1/provider.mjs';
import { EFFORTS } from '../e1/request.mjs';
import { restartId } from '../e1/run.mjs';
import { VOID_STATUSES, sha256 } from '../e1/run-log.mjs';
import { OrderBudget, spendCeilingMicros } from '../order-recovery/budget.mjs';
import { keysPath } from './run-e1-world-report.mjs';
import { methods } from './verify-e1.mjs';
import { LIVE_CARD, LIVE_CARDS, batchSystem, checkLog, logFiles } from './e1-replay.mjs';

export { LIVE_CARD };

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PREREGISTERED = JSON.parse(readFileSync(new URL('../e1/preregistration.json', import.meta.url), 'utf8'));
const METHODS = Object.keys(methods({}));
const usd = micros => `$${(micros / 1e6).toFixed(6)}`;

const commonDir = () => execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' }).trim();
// The batch lock's path: beside the shared ledger (order-recovery/budget.mjs) in the git common folder.
export const sharedLockPath = () => resolve(commonDir(), 'crosssignal-e1-batch-lock.sqlite');
// The shared ledger every paid send reserves in, whichever worktree sends it (scripts/e1-probe.mjs uses the same).
export const sharedLedgerPath = () => resolve(commonDir(), 'crosssignal-order-model-budget.sqlite');

// The Nebius key, from the environment or the .env file; never printed, and refused before anything is claimed.
export function nebiusKey(env, envFile) {
  const key = env.NEBIUS_API_KEY || (existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')).NEBIUS_API_KEY : undefined);
  requireThat(validKey(key), 'provider_key_unavailable: set NEBIUS_API_KEY or put it in .env');
  return key;
}

// Runs the command `args` with logs under `dir` and the lock at `lockPath`; returns runBatch's list of runs, or
// --estimate's figures. A live batch reserves in the ledger at `ledgerPath` under `ceilingMicros`, reads its key from
// `env` or `envFile`, checks the catalog through `fetchImpl` and sends each run through `fetchFor(run)`, by default
// `fetchImpl` too; tests replace these.
export async function batchCommand(args, { dir = resolve(root, 'outputs/e1-runlogs'), lockPath, log = console.log, ledgerPath,
  ceilingMicros, env = process.env, envFile = resolve(root, '.env'), fetchImpl = globalThis.fetch, fetchFor = () => fetchImpl } = {}) {
  const { values } = parseArgs({ args, options: { batch: { type: 'string' }, method: { type: 'string' },
    repeats: { type: 'string', default: String(PREREGISTERED.batch.runs_per_case) }, cases: { type: 'string' }, live: { type: 'boolean' },
    'max-usd': { type: 'string' }, estimate: { type: 'boolean' }, prompt: { type: 'string' },
    model: { type: 'string' }, effort: { type: 'string' }, 'output-limit': { type: 'string' } } });
  requireThat(typeof values.batch === 'string' && NAME.test(values.batch), `give --batch <name>, letters, digits, _ and - only, not ${values.batch}`);
  const live = values.live === true;
  requireThat(!live || values.method === undefined, '--method is a code policy; a --live batch runs the model');
  requireThat(live || !['max-usd', 'estimate', 'prompt', 'model', 'effort', 'output-limit'].some(name => values[name] !== undefined),
    '--max-usd, --estimate, --prompt, --model, --effort and --output-limit go with --live');
  const method = values.method ?? 'checklist';
  requireThat(live || METHODS.includes(method), `--method is one of ${METHODS.join(', ')}, not ${method}`);
  const capUsd = values['max-usd'];
  requireThat(!live || (/^\d+(\.\d{1,6})?$/.test(capUsd ?? '') && Number(capUsd) > 0), `a --live batch needs --max-usd <usd>, above 0, not ${capUsd}`);
  requireThat(!live || Object.hasOwn(PROMPTS, values.prompt ?? ''), `a --live batch needs --prompt ${Object.keys(PROMPTS).join(' or ')}, not ${values.prompt}`);
  const { model = LIVE_CARD, effort = 'low', 'output-limit': limit = String(LOOP_CAPS.output_tokens) } = values;
  requireThat(LIVE_CARDS.includes(model), `--model is ${LIVE_CARDS.join(' or ')}, not ${model}`);
  requireThat(EFFORTS.includes(effort), `--effort is ${EFFORTS.join(' or ')}, not ${effort}`);
  requireThat(Object.hasOwn(OUTPUT_LIMITS, limit), `--output-limit is ${Object.keys(OUTPUT_LIMITS).join(' or ')}, not ${limit}`);
  const keyed = JSON.parse(readFileSync(keysPath, 'utf8')).cases, wanted = values.cases?.split(',') ?? keyed.map(c => c.id);
  for (const id of wanted) requireThat(keyed.some(c => c.id === id), `no development case ${id}`);
  const rows = loadDaily(), cases = keyed.filter(c => wanted.includes(c.id)).map(c => {
    const spec = { ...c.spec, rows };
    delete spec.from; // the draw window, which only the counterfactual check reads
    return { id: c.id, key: c.key, world: buildCase(spec), rebuild: fix => buildCase({ ...spec, fix }) };
  });
  const repeats = Number(values.repeats);
  if (!live) return codeBatch({ values, method, cases, repeats, dir, lockPath, log });

  const card = loadPriceCard(model), capMicros = Math.round(Number(capUsd) * 1e6);
  const key = values.estimate ? null : nebiusKey(env, envFile);
  const path = ledgerPath ?? sharedLedgerPath(), ceiling = ceilingMicros ?? spendCeilingMicros();
  // --estimate never writes the ledger: read-only, or an empty one in memory when none exists yet.
  const budget = !values.estimate ? new OrderBudget(path, ceiling)
    : existsSync(path) ? new OrderBudget(path, ceiling, { readOnly: true }) : new OrderBudget(':memory:', ceiling);
  try {
    const plan = { batch: values.batch, cases, repeats, effort, caps: OUTPUT_LIMITS[limit], system: PROMPTS[values.prompt], dir };
    if (values.estimate) return estimate({ plan, budget, capMicros, card, log });
    await checkCatalog({ card, key, fetchImpl });
    log(`batch ${values.batch}: model ${card.model}, effort ${effort}, output limit ${limit}, prompt ${values.prompt}`);
    mkdirSync(join(dir, values.batch), { recursive: true });
    const folder = join(dir, values.batch);
    return await runBatch({ ...plan, card, apiKey: key, budget, capMicros, lockPath: lockPath ?? sharedLockPath(), fetchFor,
      onFinished: async runs => {
        const ids = runs.flatMap(r => [r.run_id, restartId(r.run_id)]), rows = budget.sendsBy(ids);
        report(runs, folder, log, id => spendOf(rows.filter(r => r.run === id || r.run === restartId(id))));
        voids(folder, log);
        const failures = [...await replayAll(folder, log), ...reconciled(folder, rows, corrections(), log)];
        log(`batch cap ${usd(capMicros)} this start; ledger: ${usd(budget.usedMicrosBy(ids))} held by this batch; ${usd(budget.usedMicros())} used of ${usd(budget.ceilingMicros)}`);
        closingCheck(failures);
      } });
  } finally {
    budget.close();
  }
}

async function codeBatch({ values, method, cases, repeats, dir, lockPath, log }) {
  const card = codeCard(method), byId = new Map(cases.map(c => [c.id, c]));
  mkdirSync(join(dir, values.batch), { recursive: true });
  const budget = new OrderBudget(join(dir, values.batch, 'ledger.sqlite'), 0);
  try {
    const folder = join(dir, values.batch);
    return await runBatch({ batch: values.batch, cases, repeats, card, apiKey: CODE_KEY, budget, runMicros: 0, dir,
      system: batchSystem(method),
      lockPath: lockPath ?? sharedLockPath(), fetchFor: ({ caseId }) => codeProvider(card, methods(byId.get(caseId).key)[method]).fetchImpl,
      onFinished: async runs => {
        report(runs, folder, log);
        closingCheck(await replayAll(folder, log));
      } });
  } finally {
    budget.close();
  }
}

// One line per planned run; a live batch adds what its attempts spent in the ledger, first attempt and restart together.
function report(runs, folder, log, spend = () => '') {
  for (const r of runs) log(`${r.run_id.padEnd(32)} ${r.ran ? 'ran    ' : 'skipped'} ${r.status.padEnd(22)} ${spend(r.run_id)}`.trimEnd());
  log(`${runs.filter(r => r.ran).length} ran, ${runs.filter(r => !r.ran).length} already closed; logs in ${folder}`);
}

// Each void, crashed or harness_error run log, with the error it closed on and every send attempt that carries one. A log
// killed before its header had a whole line holds nothing to print: a first attempt was restarted from zeros, a
// restart leaves its case not scored (e1/batch.mjs standing).
function voids(folder, log) {
  for (const file of logFiles(folder)) {
    const id = file.slice(0, -'.jsonl'.length), events = readLog(folder, id).events ?? [], last = events.at(-1);
    if (!last) {
      log(`no header ${id}: killed before its first line was whole; ${id.endsWith(restartId('')) ? 'its case is not scored' : 'restarted from zeros'}`);
      continue;
    }
    if (!VOID_STATUSES.has(last.status) && !['crashed', 'harness_error'].includes(last.status)) continue;
    log(`${last.status} ${events[0].run_id}: ${last.error ?? 'no error recorded'}${last.send ? ` (send intent at seq ${last.send})` : ''}`);
    for (const a of events.filter(e => e.type === 'send_attempt' && e.error)) log(`  attempt ${a.attempt}, HTTP ${a.http_status}: ${a.error}`);
  }
}

// Settled spend, and what stays reserved and counted in full, from the ledger rows of one run. An attempt stays
// unsettled when it got no answer to settle on: a retried 429 or 5xx, a timeout, a void send, a broken reservation
// bound, or a kill before its settle.
function spendOf(rows) {
  const settled = rows.reduce((sum, r) => sum + (r.accounted ?? 0), 0), held = rows.reduce((sum, r) => sum + (r.accounted === null ? r.reserved : 0), 0);
  return `${usd(settled)} settled${held ? `, ${usd(held)} unsettled` : ''}`;
}

// Every log replayed from its recorded answers with nothing sent (e1/replay.mjs, ticket 33c). A log with nothing
// external to rebuild from (a void or crashed run, a retried send) returns `unreproducible`, printed and no failure.
// A thrown error is one: this start just wrote the log under its own pin, so a log that replays differently, a pin
// or world it does not match, or a reply it lacks means the log is wrong. A log with no whole header is voids()'.
async function replayAll(folder, log) {
  const failures = [];
  for (const file of logFiles(folder)) {
    const found = readLog(folder, file.slice(0, -'.jsonl'.length));
    if (found.broken) { failures.push(`replay ${file}: broken at seq ${found.broken.seq}, ${found.broken.reason}`); continue; }
    if (found.events.length === 0) continue;
    try {
      const result = await checkLog(join(folder, file));
      log(`replay ${file}: ${result.status} ${result.detail ?? result.head}`);
      if (result.status === 'harness_changed') failures.push(`replay ${file}: harness_changed ${result.detail ?? ''}`.trimEnd());
    } catch (error) {
      failures.push(`replay ${file}: ${error.message}`);
    }
  }
  return failures;
}

// The ledger corrections the owner has settled (scripts/e1-settle-correction.mjs).
export const corrections = () => readFileSync(resolve(root, 'e1/ledger-corrections.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));

// Each send_attempt line against its ledger row (e1/reconcile.mjs); held and corrected rows are listed. A broken log is
// left out with its run's rows: replayAll already fails the check on it, and its rows would only read as mismatches.
function reconciled(folder, rows, fixes, log) {
  const found = logFiles(folder).map(file => ({ id: file.slice(0, -'.jsonl'.length), ...readLog(folder, file.slice(0, -'.jsonl'.length)) }));
  const broken = new Set(found.filter(l => l.broken).map(l => l.id)), logs = found.filter(l => !l.broken);
  const kept = rows.filter(r => !broken.has(r.run));
  const { mismatches, held, corrected } = reconcile(logs, kept, fixes);
  for (const line of held) log(`held ${line}`);
  for (const line of corrected) log(`corrected ${line}`);
  const lines = logs.reduce((sum, l) => sum + l.events.filter(e => e.type === 'send_attempt').length, 0);
  log(`reconciled ${lines} send attempts in ${logs.length} logs with ${kept.length} ledger rows: ${mismatches.length} mismatched, ${held.length} held, ${corrected.length} corrected`);
  return mismatches.map(line => `ledger ${line}`);
}

// A failed closing check exits 1 (decision `reconcile-exit`) after everything is printed; it writes nothing.
function closingCheck(failures) {
  if (failures.length === 0) return;
  throw Object.assign(new Error(`closing_check_failed: ${failures.length} found`), { detail: failures.join('\n') });
}

// The worst case of a start, before anything is sent. A run still to run may spend the run cap on its first attempt
// and, if that is void, again on its restart; a first attempt already closed void spends it once more. Admission
// stops at the batch cap and at the ceiling, whichever is lower, so neither is ever passed by more than the
// overshoot a single run's reservation can make (section 7 decision 12).
// What runBatch would refuse before running anything (e1/batch.mjs pin and switch), read without the lock.
function startRefusal(plan, card) {
  const folder = join(plan.dir, plan.batch), pinned = join(folder, 'batch.json');
  if (existsSync(join(folder, 'controls', 'switch'))) return 'batch_switch_on: remove controls/switch to run the batch';
  if (!existsSync(pinned)) return null;
  const want = batchPin({ batch: plan.batch, harness: harnessVersion({ system: plan.system, caps: plan.caps }), system: plan.system,
    worldVersion: plan.cases[0].key.world_version, card, effort: plan.effort, caps: plan.caps, cases: plan.cases, repeats: plan.repeats });
  let have = null;
  try { have = JSON.parse(readFileSync(pinned, 'utf8')); } catch { /* an unreadable pin refuses too */ }
  return samePin(have, want) ? null : `batch_pin_changed: ${pinned} holds another harness, prompt, world, card, effort, output limit, case list or repeat count`;
}

function estimate({ plan, budget, capMicros, card, log }) {
  const refusal = startRefusal(plan, card);
  if (refusal) {
    log(`batch ${plan.batch}: a start would be refused, ${refusal}; nothing was sent`);
    return { batch: plan.batch, refused: refusal };
  }
  const stands = surveyBatch({ ...plan, budget }), runMicros = LOOP_CAPS.run_micros;
  // A second attempt left open is closed crashed by the next start and never run again; an open first attempt restarts.
  const closed = r => r.state === 'done' || (r.state === 'open' && r.path.endsWith(`${restartId(r.run_id)}.jsonl`));
  const fresh = stands.filter(r => r.state === 'new').length, restarting = stands.filter(r => r.state !== 'new' && !closed(r)).length;
  const held = budget.usedMicrosBy(stands.flatMap(r => [r.run_id, restartId(r.run_id)]));
  const left = budget.ceilingMicros - budget.usedMicros(), toRun = fresh + restarting;
  const gate = PREREGISTERED.gate_batch;
  const figures = {
    batch: plan.batch, model: card.model, effort: plan.effort, output_limit: plan.caps.output_tokens, prompt_version: sha256(plan.system), planned: stands.length, closed: stands.length - toRun, to_run: toRun,
    worst_first_attempts_micros: toRun * runMicros, worst_with_restarts_micros: (2 * fresh + restarting) * runMicros,
    planning_micros: Math.round(toRun * gate.planning_usd * 1e6 / gate.runs), expected_micros: Math.round(toRun * gate.expected_usd * 1e6 / gate.runs),
    held_micros: held, cap_micros: capMicros, ceiling_micros: budget.ceilingMicros, ceiling_left_micros: left,
  };
  figures.most_this_start_micros = Math.max(0, Math.min(figures.worst_with_restarts_micros, capMicros - held, left));
  log(`batch ${plan.batch}: ${stands.length} planned runs (${plan.cases.length} cases x ${plan.repeats}), ${figures.closed} closed, ${toRun} to run (${restarting} as restarts)`);
  log(`model ${card.model}, effort ${plan.effort}, output limit ${plan.caps.output_tokens}, prompt version ${figures.prompt_version.slice(0, 12)}, run cap ${usd(runMicros)}`);
  log(`worst case: ${usd(figures.worst_first_attempts_micros)} first attempts, ${usd(figures.worst_with_restarts_micros)} if every one restarts`);
  log(`planning ${usd(figures.planning_micros)}, expected ${usd(figures.expected_micros)} (gate batch rates, ${gate.runs} runs${plan.effort === 'low' ? '' : ', set for low effort: expect more'})`);
  log(`batch cap ${usd(capMicros)}, already held by this batch ${usd(held)}; ceiling ${usd(budget.ceilingMicros)}, ${usd(left)} left`);
  log(`the most this start can spend: ${usd(figures.most_this_start_micros)} (plus at most one send past a run's cap); nothing was sent`);
  return figures;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await batchCommand(process.argv.slice(2)); } catch (error) {
    // Provider errors arrive with the key already hidden (e1/provider.mjs).
    console.error(error.message);
    for (const a of error.attempts ?? []) if (a.error) console.error(`  HTTP ${a.httpStatus}: ${a.error}`);
    if (error.detail) console.error(error.detail);
    process.exitCode = 1;
  }
}
