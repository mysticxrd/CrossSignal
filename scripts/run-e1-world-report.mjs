// Writes reports/e1/world.md, the baseline world's report: its version, hash and size, and the trigger's crossing
// windows with their distinct count (ticket 04, Fix F2). Later world gates (ticket 06's counterfactual) add sections.
// It also writes tests/fixtures/e1-trigger/baseline-crossings.json, the crossing hours the trigger test pins, so a
// world-version bump regenerates both with one command. `--check` compares both byte for byte instead of writing.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWorld, possibleNows } from '../e1/world.mjs';
import { crossingHours, crossingWindows, gapPct, measure } from '../e1/trigger.mjs';

export const reportPath = new URL('../reports/e1/world.md', import.meta.url);
export const crossingsPath = new URL('../tests/fixtures/e1-trigger/baseline-crossings.json', import.meta.url);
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

export function renderWorldReport(world = buildWorld({ seed: 'baseline' }), sweep = SWEEP_SEEDS) {
  const v = world.version, at = t => ist(t, v.utc_offset_s), nows = possibleNows(world);
  const sales = world.calendar.filter(c => c.kind === 'sale');
  const hours = crossingHours(world), windows = crossingWindows(world);
  const rows = windows.map((w, i) => {
    const m = measure(world, w.opens_at);
    const touches = [overlaps(m.dip, sales) && 'dip', overlaps(m.comparison, sales) && 'comparison'].filter(Boolean);
    return `| ${i + 1} | ${at(w.opens_at)} | ${w.hours.length} | ${gapPct(m).toFixed(2)}% | ${w.rearms_at === null ? 'open at the last "now"' : at(w.rearms_at)} | ${touches.join(', ') || 'no'} |`;
  });
  const counts = sweep.map(seed => crossingWindows(buildWorld({ seed, version: v })).length);
  const fewest = Math.min(...counts), pass = fewest >= MIN_WINDOWS;
  const censored = windows[0]?.opens_at === nows[0]
    ? ['Window 1 opens at the first possible "now": the trigger may have crossed earlier, before a week-earlier comparison exists, so its "now" is set by where the data starts.', ''] : [];
  return [
    '# E1 world report: the baseline', '',
    '**BUILT: the world generator and the trigger. SIMULATED: every order and payment, following GA4\'s real daily revenue. PLANNED: causes, cases, the agent and the checklist baseline.**', '',
    '| | |', '|---|---|',
    `| World version | \`${v.id}\` |`,
    `| Seed | \`${world.seed}\` |`,
    `| World hash | \`${world.hash}\` |`,
    `| Days | ${world.days[0].date} to ${world.days.at(-1).date} (GA4 ${v.ga4.from} to ${v.ga4.to}), ${world.days.length} |`,
    `| Orders | ${world.orders.length} |`,
    `| Possible "now" hours | ${nows.length}, ${at(nows[0])} to ${at(nows.at(-1))} IST |`, '',
    '## Trigger crossings (Fix F2)', '',
    `The trigger crosses when store revenue paid in the trailing 24 h is at least ${v.trigger_drop_pct}% below the same 24 h ${v.trigger_lookback_days - 1} days earlier, checked every hour on the case clock. A window opens at a crossing and ends when the trailing 24 h is back within ${v.trigger_rearm_pct}% of its comparison; a crossing within 24 h of a window's last crossing hour shares its days and rejoins it.`, '',
    `Seed \`${world.seed}\`: ${hours.length} crossing hours in **${windows.length} distinct crossing windows**.`, '',
    `Across ${sweep.length} seeds (\`${sweep[0]}\`, \`${sweep[1]}\` to \`${sweep.at(-1)}\`): ${fewest === Math.max(...counts) ? fewest : `${fewest} to ${Math.max(...counts)}`} windows. **Distinct crossing windows: ${fewest}** (the fewest; gate: at least ${MIN_WINDOWS}, ${pass ? 'pass' : 'fail: no-cause cases share windows, and the README must say so'}).`, '',
    '| Window | Opens (IST) | Crossing hours | Gap at opening | Re-arms (IST) | Sale week in |',
    '|---|---|---|---|---|---|', ...rows, '', ...censored,
    'The windows are public by construction: anyone with the committed GA4 CSV can recompute them. Development and held-out no-cause cases use disjoint windows (section 8 decision 7). The crossing hours are pinned in `tests/fixtures/e1-trigger/baseline-crossings.json`.', '',
    'Run `node scripts/run-e1-world-report.mjs` to regenerate this report and the fixture; add `--check` to verify both byte for byte.', '',
  ].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const world = buildWorld({ seed: 'baseline' });
  const files = [[reportPath, renderWorldReport(world)], [crossingsPath, renderCrossingsFixture(world)]];
  if (process.argv.includes('--check')) {
    const stale = files.filter(([path, text]) => readFileSync(path, 'utf8') !== text).map(([path]) => fileURLToPath(path));
    if (stale.length) throw new Error(`Committed E1 world files differ; regenerate them: ${stale.join(', ')}`);
    console.log('E1 world report and crossings fixture match.');
  } else {
    for (const [path, text] of files) { mkdirSync(new URL('.', path), { recursive: true }); writeFileSync(path, text); console.log(fileURLToPath(path)); }
  }
}
