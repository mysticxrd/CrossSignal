// Writes reports/e1/world.md, the baseline world's report: its version, hash and size, and the trigger's crossing
// windows with their distinct count (ticket 04, Fix F2) and the no-cause set each serves (Fix F10), and the
// development cases with their answer keys (ticket 06). It also writes tests/fixtures/e1-trigger/baseline-crossings.json,
// the crossing hours the trigger test pins, and e1/development-keys.json, the cases drawn and their keys, so a
// world-version bump regenerates all three with one command. `--check` compares them byte for byte instead of writing.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { keyHash } from '../e1/answer-key.mjs';
import { DEVELOPMENT, NO_CAUSE_SPANS, drawCase } from '../e1/development.mjs';
import { buildWorld, possibleNows } from '../e1/world.mjs';
import { crossingHours, crossingWindows, gapPct, measure } from '../e1/trigger.mjs';

export const reportPath = new URL('../reports/e1/world.md', import.meta.url);
export const crossingsPath = new URL('../tests/fixtures/e1-trigger/baseline-crossings.json', import.meta.url);
export const keysPath = new URL('../e1/development-keys.json', import.meta.url);
export const MIN_WINDOWS = 6; // section 8 decision 1: fewer, and the README must say no-cause cases share windows
// Each case world has its own seed, and the seed places orders within each GA4 day, so the gate counts windows on
// a fixed sample of seeds and takes the fewest. Case seeds come with ticket 06; these stand in for them.
export const SWEEP_SEEDS = Object.freeze(['baseline', ...Array.from({ length: 19 }, (_, i) => `sweep-${i + 1}`)]);

const ist = (t, offset) => new Date((t + offset) * 1000).toISOString().slice(0, 16).replace('T', ' ');
const overlaps = (w, sales) => sales.some(sale => w.from < sale.ends_at && w.to > sale.starts_at);

// The fixture tests/e1-trigger.test.mjs reads: each crossing window's hours in IST, one window per line.
export function renderCrossingsFixture(world = buildWorld({ seed: 'baseline' })) {
  const at = t => ist(t, world.version.utc_offset_s);
  const windows = crossingWindows(world).map(w => `    ${JSON.stringify(w.hours.map(at)).replaceAll('","', '", "')}`);
  return ['{',
    `  "note": "Every hour the baseline's trigger crosses (IST), grouped into distinct windows; tests/e1-trigger.test.mjs recomputes it.",`,
    `  "world_version": ${JSON.stringify(world.version.id)},`, `  "seed": ${JSON.stringify(world.seed)},`,
    `  "world_hash": ${JSON.stringify(world.hash)},`, '  "windows": [', windows.join(',\n'), '  ]', '}', ''].join('\n');
}

// e1/development-keys.json: each development case as drawn, its rejected draws, its key and the key's hash, one case
// per line so a diff names the cases that changed.
export function renderDevelopmentKeys(world = buildWorld({ seed: 'baseline' }), rows = loadDaily()) {
  const nows = possibleNows(world);
  const cases = DEVELOPMENT.map(entry => drawCase(entry, { rows, nows })).map(c => ({ ...c, key_sha256: keyHash(c.key) }));
  return ['{', '  "note": "The development cases and their answer keys, drawn by e1/development.mjs; regenerate with node scripts/run-e1-world-report.mjs.",',
    `  "world_version": ${JSON.stringify(world.version.id)},`, '  "cases": [', cases.map(c => `    ${JSON.stringify(c)}`).join(',\n'), '  ]', '}', ''].join('\n');
}

// The no-cause set whose span holds `t` (Fix F10), or none.
const setOf = t => Object.entries(NO_CAUSE_SPANS).find(([, spans]) => spans.some(s => t >= s.from && t < s.to))?.[0].replace('_', '-') ?? 'none';

// The development cases as the committed keys file has them; the report never draws, so the trigger test stays fast.
function developmentSection(keys, at) {
  const inr = paise => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`, code = text => '`' + text + '`';
  const rows = keys.cases.map(({ id, rejected, key: k, key_sha256 }) => `| ${id} | ${k.cause} | ${k.decoy?.kind ?? ''} | ${at(k.now)} | ${k.affected_orders.length} | ${inr(k.impact_paise)} | ${inr(k.recoverable_paise)} | ${k.deadline === null ? '' : at(k.deadline)} | ${rejected.length} | ${code(key_sha256.slice(0, 12))} |`);
  return ['## Development cases (ticket 06)', '',
    `${keys.cases.length} cases. Each case's starts are drawn from its id; a draw that fails the counterfactual check (no cause, no dip; no decoy, the same dip) or has no answer key is rejected and the next one drawn, and the rejected count is shown. Each key is written by code from the injection and the frozen "now", and its SHA-256 is committed in ${code('e1/development-keys.json')}. Affected orders are those whose symptom shows by "now"; recoverable ones can still be put right then; the deadline is the earliest automatic refund among them.`, '',
    '| Case | Cause | Decoy | "Now" (IST) | Affected orders | Impact | Recoverable | Deadline (IST) | Rejected draws | Key SHA-256 |',
    '|---|---|---|---|---|---|---|---|---|---|', ...rows, ''];
}

export function renderWorldReport(world = buildWorld({ seed: 'baseline' }), sweep = SWEEP_SEEDS, keys = JSON.parse(readFileSync(keysPath, 'utf8'))) {
  const v = world.version, at = t => ist(t, v.utc_offset_s), nows = possibleNows(world);
  const sales = world.calendar.filter(c => c.kind === 'sale');
  const hours = crossingHours(world), windows = crossingWindows(world);
  const rows = windows.map((w, i) => {
    const m = measure(world, w.opens_at);
    const touches = [overlaps(m.dip, sales) && 'dip', overlaps(m.comparison, sales) && 'comparison'].filter(Boolean);
    return `| ${i + 1} | ${at(w.opens_at)} | ${w.hours.length} | ${gapPct(m).toFixed(2)}% | ${w.rearms_at === null ? 'open at the last "now"' : at(w.rearms_at)} | ${touches.join(', ') || 'no'} | ${setOf(w.opens_at)} |`;
  });
  const counts = sweep.map(seed => crossingWindows(buildWorld({ seed, version: v })).length);
  const fewest = Math.min(...counts), pass = fewest >= MIN_WINDOWS;
  const censored = windows[0]?.opens_at === nows[0]
    ? ['Window 1 opens at the first possible "now": the trigger may have crossed earlier, before a week-earlier comparison exists, so its "now" is set by where the data starts.', ''] : [];
  return [
    '# E1 world report: the baseline', '',
    '**BUILT: the world generator, the trigger, the causes and decoy the cases below inject, their answer keys, and the checklist baseline. SIMULATED: every order and payment, following GA4\'s real daily revenue. PLANNED: the agent. The checklist baseline\'s results are in `reports/e1/checklist.md`.**', '',
    '| | |', '|---|---|',
    `| World version | \`${v.id}\` |`,
    `| Seed | \`${world.seed}\` |`,
    `| World hash | \`${world.hash}\` |`,
    `| Days | ${world.days[0].date} to ${world.days.at(-1).date} (GA4 ${v.ga4.from} to ${v.ga4.to}), ${world.days.length} |`,
    `| Orders | ${world.orders.length}: ${world.orders.filter(o => o.paid_at !== undefined).length} paid, ${world.orders.filter(o => o.status === 'failed').length} failed at payment |`,
    `| Possible "now" hours | ${nows.length}, ${at(nows[0])} to ${at(nows.at(-1))} IST |`, '',
    '## Trigger crossings (Fix F2)', '',
    `The trigger crosses when store revenue paid in the trailing 24 h is at least ${v.trigger_drop_pct}% below the same 24 h ${v.trigger_lookback_days - 1} days earlier, checked every hour on the case clock. A window opens at a crossing and ends when the trailing 24 h is back within ${v.trigger_rearm_pct}% of its comparison; a crossing within 24 h of a window's last crossing hour shares its days and rejoins it.`, '',
    `Seed \`${world.seed}\`: ${hours.length} crossing hours in **${windows.length} distinct crossing windows**.`, '',
    `Across ${sweep.length} seeds (\`${sweep[0]}\`, \`${sweep[1]}\` to \`${sweep.at(-1)}\`): ${fewest === Math.max(...counts) ? fewest : `${fewest} to ${Math.max(...counts)}`} windows. **Distinct crossing windows: ${fewest}** (the fewest; gate: at least ${MIN_WINDOWS}, ${pass ? 'pass' : 'fail'}).`, '',
    ...(pass ? [] : [`**No-cause cases share windows** (Fix F10, the owner's choice): development no-cause cases freeze "now" in windows ${NO_CAUSE_SPANS.development.map(s => s.window).join(' and ')}, held-out ones in windows ${NO_CAUSE_SPANS.held_out.map(s => s.window).join(', ')}, and the clustered check (ticket 26) counts each window once.`, '']),
    '| Window | Opens (IST) | Crossing hours | Gap at opening | Re-arms (IST) | Sale week in | No-cause set |',
    '|---|---|---|---|---|---|---|', ...rows, '', ...censored,
    'The windows are public by construction: anyone with the committed GA4 CSV can recompute them. Development and held-out no-cause cases use disjoint windows (section 8 decision 7), each inside the spans of its set in `e1/development.mjs`. The crossing hours are pinned in `tests/fixtures/e1-trigger/baseline-crossings.json`.', '',
    ...developmentSection(keys, at),
    'Run `node scripts/run-e1-world-report.mjs` to regenerate this report, the fixture and the development keys; add `--check` to verify all three byte for byte.', '',
  ].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const world = buildWorld({ seed: 'baseline' });
  const keys = renderDevelopmentKeys(world);
  const files = [[keysPath, keys], [reportPath, renderWorldReport(world, SWEEP_SEEDS, JSON.parse(keys))], [crossingsPath, renderCrossingsFixture(world)]];
  if (process.argv.includes('--check')) {
    const stale = files.filter(([path, text]) => readFileSync(path, 'utf8') !== text).map(([path]) => fileURLToPath(path));
    if (stale.length) throw new Error(`Committed E1 world files differ; regenerate them: ${stale.join(', ')}`);
    console.log('E1 world report, crossings fixture and development keys match.');
  } else {
    for (const [path, text] of files) { mkdirSync(new URL('.', path), { recursive: true }); writeFileSync(path, text); console.log(fileURLToPath(path)); }
  }
}
