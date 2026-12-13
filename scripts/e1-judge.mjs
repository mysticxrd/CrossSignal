// Ticket 23 (v2, ticket 44): the summary-faithfulness judge (e1/judge.mjs), two narrow judges on GLM-5.3-Flash.
//   node scripts/e1-judge.mjs controls [--live --run-id <id>] [--repeat n] [--task-cap usd]
//     without --live: the 100 dev controls' 200 calls, their worst-case reservation and the ledger's room; nothing is sent.
//     with --live: judges them, each call to outputs/e1-judge/<run-id>/judge-<grader>.jsonl, and prints the score.
//   node scripts/e1-judge.mjs labelled <batch> [--from dir] [--annotations file] [--out dir] [--live]
//     judges the runs the owner labelled `faithful` (ticket 21) and prints TPR, TNR and each disagreement. The judge
//     file goes to --out, default outputs/e1-judge/<batch>/: never into the batch folder, which the export, results
//     and replay read as run logs only. Without --live only answers already on file count. A labelled run whose log is
//     missing or broken is listed as not judged, never dropped.
// --raw gives the judge every result's text as the run saw it instead of compact evidence (ticket 45F2, the default);
// the two formats have their own judge versions, so their answers never share a cache line.
// --repeat n (default 1) judges again as its own cache entry, so a second dev pass sends and logs its own lines.
// --task-cap usd (default 5) refuses a send, before it reserves, once this task's judge spend (every ledger id that
// starts `judge:jv2-`) plus its worst case would cross it.
// A live send reserves in the shared ledger under order-recovery/spend.json's ceiling; the key comes from
// NEBIUS_API_KEY or .env and is never printed.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, parseEnv } from 'node:util';
import { NAME } from '../e1/batch.mjs';
import { GRADER_VERSION } from '../e1/grader/grade.mjs';
import { COMPACT_FORMAT } from '../e1/compact.mjs';
import { FEW_SHOT, GUIDELINES, JUDGE_CARD, JUDGE_NAMES, JUDGE_SETTINGS, agreement, judgeFile, judgeInput, judgeRequest, judgeRun, judgeVersion,
  renderAgreement, renderRun } from '../e1/judge.mjs';
import { loadControlsV2 } from '../e1/judge-controls/load.mjs';
import { controlScore, renderScore } from '../e1/judge-score.mjs';
import { loadPriceCard, reserveMicros } from '../e1/price-card.mjs';
import { checkCatalog, validKey } from '../e1/provider.mjs';
import { headOf, readAnnotations } from '../e1/runlogs.mjs';
import { sha256, verifyChain } from '../e1/run-log.mjs';
import { canonicalJson } from '../e1/canonical.mjs';
import { OrderBudget, spendCeilingMicros } from '../order-recovery/budget.mjs';
import { sharedLedgerPath } from './e1-batch.mjs';
import { logFiles } from './e1-replay.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const usd = micros => `$${(micros / 1e6).toFixed(4)}`;
const OPTIONS = { live: { type: 'boolean' }, raw: { type: 'boolean' }, 'run-id': { type: 'string' }, from: { type: 'string' }, annotations: { type: 'string' },
  out: { type: 'string' }, repeat: { type: 'string', default: '1' }, 'task-cap': { type: 'string', default: '5' } };

function nebiusKey(env, envFile) {
  const key = env.NEBIUS_API_KEY || (existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')).NEBIUS_API_KEY : undefined);
  if (!validKey(key)) throw new Error('provider_key_unavailable: set NEBIUS_API_KEY or put it in .env');
  return key;
}

// `items` are { id, head, input }; each is judged in turn into `file`. Live: the catalog is checked first, unpaid.
async function judgeAll(items, file, { live, card, env, envFile, ledgerPath, ceilingMicros, repeat, capMicros, format, fetchImpl, wait }) {
  let key = null, budget = null;
  if (live) {
    key = nebiusKey(env, envFile);
    await checkCatalog({ card, key, fetchImpl });
    budget = new OrderBudget(ledgerPath ?? sharedLedgerPath(), ceilingMicros ?? spendCeilingMicros());
  }
  try {
    const out = [];
    for (const it of items) out.push(await judgeRun({ runId: it.id, head: it.head, input: it.input, card, key, budget, file, repeat, capMicros, format, fetchImpl, wait }));
    return out;
  } finally { budget?.close(); }
}

export async function main(args, { log = console.log, env = process.env, envFile = join(root, '.env'), outRoot = join(root, 'outputs/e1-judge'),
  ledgerPath, ceilingMicros, fetchImpl = globalThis.fetch, wait } = {}) {
  const { values, positionals: [command, batch] } = parseArgs({ args, options: OPTIONS, allowPositionals: true });
  const repeat = Number(values.repeat), capUsd = Number(values['task-cap']);
  if (!Number.isSafeInteger(repeat) || repeat < 1) throw new Error('--repeat takes a whole number from 1');
  if (!(capUsd >= 0)) throw new Error('--task-cap takes dollars, 0 or more');
  const card = loadPriceCard(JUDGE_CARD), format = values.raw ? 'raw' : COMPACT_FORMAT, version = judgeVersion(card, FEW_SHOT, GUIDELINES, format);
  const deps = { live: Boolean(values.live), card, env, envFile, ledgerPath, ceilingMicros, repeat, capMicros: Math.round(capUsd * 1e6), format, fetchImpl, wait };
  log(`judge ${card.model}, version ${version.slice(0, 12)}, input ${format}, grader ${GRADER_VERSION.slice(0, 12)}`);
  if (command === 'controls') {
    const controls = loadControlsV2({ split: 'dev' }), items = controls.filter(c => !c.figure).map(c => ({ id: c.id, head: sha256(canonicalJson(c.input)), input: c.input }));
    if (!values.live) {
      const reserve = items.reduce((sum, c) => sum + JUDGE_NAMES.reduce((s, q) => s
        + reserveMicros(card, Buffer.byteLength(JSON.stringify(judgeRequest(card, renderRun(c.input, format), q))), JUDGE_SETTINGS.max_completion_tokens), 0), 0);
      const path = ledgerPath ?? sharedLedgerPath(), budget = existsSync(path) ? new OrderBudget(path, ceilingMicros ?? spendCeilingMicros(), { readOnly: true }) : null;
      const room = budget ? budget.ceilingMicros - budget.usedMicros() : null;
      budget?.close();
      log(`${items.length} controls, ${items.length * JUDGE_NAMES.length} calls: worst case ${usd(reserve)} reserved in all${room === null ? '' : `; the ledger has ${usd(room)} left`}`);
      return null;
    }
    if (!NAME.test(values['run-id'] ?? '')) throw new Error('controls --live needs --run-id <letters, digits, _ and ->');
    const dir = join(outRoot, values['run-id']);
    mkdirSync(dir, { recursive: true });
    const file = judgeFile(dir, GRADER_VERSION), prefix = values['run-id'] + ':';
    const judged = await judgeAll(items.map(it => ({ ...it, id: prefix + it.id })), file, deps);
    for (const j of judged) for (const a of Object.values(j.judges)) if (a.detail) log(a.detail);
    const heads = new Map(items.map(it => [prefix + it.id, it.head]));
    const calls = readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line))
      .filter(c => c.judge_version === version && heads.has(c.run_id) && heads.get(c.run_id) === c.head)
      .map(c => ({ ...c, id: c.run_id.slice(prefix.length) }));
    const score = controlScore(controls, calls, repeat);
    log(renderScore(score));
    return score;
  }
  if (command === 'labelled') {
    if (!NAME.test(batch ?? '')) throw new Error('usage: node scripts/e1-judge.mjs labelled <batch> [--from dir] [--annotations file] [--out dir] [--live]');
    const from = resolve(values.from ?? join(root, 'outputs/e1-runlogs', batch));
    const labels = readAnnotations(resolve(values.annotations ?? join(root, 'reports/e1', `annotations-${batch}.jsonl`)));
    const items = [], unread = [];
    for (const f of logFiles(from)) {
      const chain = verifyChain(readFileSync(join(from, f), 'utf8'));
      // An empty file verifies as a chain of no events, so it has no header to read: unreadable too.
      if (!chain.ok || !chain.events.length) { unread.push(f); continue; }
      const id = chain.events[0].run_id, head = headOf(chain.events);
      if (typeof labels.get(`${id}|${head}`)?.faithful === 'boolean') items.push({ id, head, input: judgeInput(chain.events) });
    }
    // Labels with no readable log here: a broken log, or none at all.
    const missing = [...labels.values()].filter(l => typeof l.faithful === 'boolean' && !items.some(it => it.id === l.run_id && it.head === l.head))
      .map(l => ({ run_id: l.run_id, head: l.head, judged: false, reason: unread.includes(`${l.run_id}.jsonl`) ? 'broken_log' : 'log_missing' }));
    const out = resolve(values.out ?? join(outRoot, batch));
    mkdirSync(out, { recursive: true });
    const judged = await judgeAll(items, judgeFile(out, GRADER_VERSION), deps);
    const a = agreement([...judged, ...missing], labels);
    log(`${items.length + missing.length} labelled runs, ${items.length} read from ${from}`);
    log(renderAgreement(a));
    return a;
  }
  throw new Error('usage: node scripts/e1-judge.mjs controls [--live --run-id id] | labelled <batch> [--live]');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    // A catalog failure carries the provider's text, key hidden, in `detail`.
    console.error(error.detail ? `${error.message}\n${error.detail}` : error.message);
    process.exitCode = 1;
  });
}
