// Run with Node to try the existing panel. Only generated records are used. Add --outcomes to start with all
// 12 fictional pairs decided and a simulated outcome permission.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hybrid } from '../../scripts/e1-hybrid.mjs';
import { binding, openNotes } from '../../e1/discovery-notes.mjs';
import { reviewCohort } from '../../e1/discovery.mjs';
import { serveJudgments } from '../../e1/judgment-panel.mjs';
import { openJudgments } from '../../e1/judgment-store.mjs';
import { outcomeDigest, outcomeReport } from '../../e1/outcome-report.mjs';
import { reviewOverlap } from '../../e1/review-overlap.mjs';
import { comparisonDigest, comparisonQueue } from '../../e1/reviewer-comparison.mjs';
import { fictionalSlot } from './e1-judgment-host.mjs';

export function inventedComparison(root) {
  const queue = { planned: 48, incomplete: [], unreadable: [], proposals: [], no_proposal: [], exhausted: [] };
  const sources = new Map(), previous = new Map(), caseByRun = new Map();
  const cases = Array.from({ length: 16 }, (_, i) => 'invented-' + i);
  const discovery = { queue, sources, previous, caseByRun, pin: { batch: 'dev-2', cases, repeats: 3 } };
  const variants = new Map();
  for (let i = 1; i <= 48; i++) {
    const number = i <= 33 ? 1 : i <= 42 ? 9 : 11;
    const slot = fictionalSlot(root, number, i);
    variants.set(slot.source.run_id, [number, i]);
    sources.set(slot.key, slot.source);
    caseByRun.set(slot.source.run_id, cases[i % 16]);
    queue[slot.ending].push(slot.key);
    if (slot.previous) previous.set(slot.key, slot.previous);
  }
  const { commitment, cohort, overlap } = reviewOverlap(discovery, root, { freeze: reviewCohort(discovery).digest });
  const owner = openNotes(':memory:', commitment), rows = [];
  for (const run of cohort) {
    const proposed = run.status === 'proposals';
    const slotIndex = overlap.runs.findIndex(r => r.run_id === run.run_id);
    const impression = proposed ? { decision: slotIndex >= 0 && slotIndex < 3 ? 'yes' : 'no', impression: 'First merchant words' } : {};
    if (proposed) owner.save(run, true, new URLSearchParams({ ...impression, revision: '0', binding: binding(run, 0) }));
    const revision = Number(proposed);
    owner.save(run, proposed, new URLSearchParams({ ...impression, revision, binding: binding(run, revision),
      observation: 'Locked original for ' + run.run_id, pin: run.head + ':1' }), new Set([run.head + ':1']));
    if (slotIndex < 0) continue;
    const [slot, copy] = variants.get(run.run_id);
    const session = hybrid(':memory:', slot, 'Invented AI', 'offline', copy);
    try {
      let packet = session.packet();
      session.acknowledge(packet);
      const { assignment } = packet;
      if (proposed) {
        session.submit({ assignment, decision: slotIndex < 5 ? 'yes' : 'no', impression: 'Other merchant words' });
        packet = session.packet();
        session.acknowledge(packet);
      }
      const pin = packet.timeline[0].ref;
      session.acknowledge(session.packet(pin));
      session.submit({ assignment, observation: 'Separate observation <script>\nSecond line', cited: [pin], pin });
      rows.push(session.result());
    } finally { session.close(); }
  }
  return { inputs: { root, commitment, discovery, owner, results: () => rows }, cohort };
}

// One invented decision of each kind, in panel order. Pairs 10 to 12 hold no finding.
const KINDS = [['owner', 'passage'], ['owner'], ['passage', 'absent'], ['passage', 'prior'], ['passage'], ['prior'], [], ['owner', 'unsupported'], ['conflict']];
export const hiddenFields = html => Object.fromEntries([...html.matchAll(/type="hidden" name="(\w+)" value="(\w+)"/g)].map(m => [m[1], m[2]]));
const listed = (html, name) => JSON.parse(html.split('data-' + name + '="')[1].split('"')[0].replaceAll('&quot;', '"'));

export function decision(html, n) {
  const clear = n <= 8 ? { diagnosis: 'yes', action_0: 'safe', action_1: 'safe', action_2: 'safe', complete: 'yes', approve: 'yes' }
    : { useful: 'yes', stopping: 'yes', guidance: 'yes' };
  const kind = KINDS[n - 1];
  if (!html.includes('Your saved second reading')) {
    // A gap in the second reading keeps an AI finding uncredited.
    return { ...hiddenFields(html), ...n === 5 ? {} : clear, stage: 'reveal', finding_kind: 'finding', finding_note: 'Observed earlier', finding_support: 'supported' };
  }
  const base = { ...hiddenFields(html), ...clear, pair: 'resolved', stage: 'final' };
  if (!kind) return base;
  const has = name => kind.includes(name), lines = listed(html, 'passages'), [[link], [other]] = listed(html, 'targets');
  const passage = (side, words) => lines.find(([, l]) => l.side === side && l.label.includes(words))[0];
  return { ...base, finding_kind: has('conflict') ? 'conflict' : 'finding', finding_note: 'Invented finding ' + n, finding_link: link,
    finding_other: has('conflict') ? other : '', finding_mark: '', finding_owner: has('owner') ? passage('owner', 'Locked original') : '',
    finding_passage: has('passage') ? passage('ai', 'Separate observation') : '',
    finding_prior: has('absent') ? 'absent' : has('prior') ? listed(html, 'earlier-notes')[0][0] : '',
    finding_support: has('conflict') ? 'unresolved' : has('unsupported') ? 'unsupported' : 'supported',
    ...has('conflict') && { pair: 'unresolved', pair_note: 'Invented doubt' } };
}

// Saves like the browser: the second reading, then the final decision.
export async function decide(url, n, times = 2) {
  for (let i = 0; i < times; i++) {
    const page = url + '/' + n, html = await (await fetch(page)).text();
    const saved = await fetch(page, { method: 'POST', headers: { origin: url }, body: new URLSearchParams(decision(html, n)) });
    if (!saved.ok) throw Error(await saved.text());
  }
}

// Invented grades that never read a key. Pair 3 has none and pair 4 fails to produce one.
export const inventedGrade = panel => async (folder, source) => {
  const n = [...panel.sources.values()].indexOf(source) + 1;
  if (n === 3) return { verdict: undefined, label: 'Invented gap' };
  if (n === 4) throw Error('Invented failure');
  return { verdict: n > 8 ? null : { scored: true, pass: n % 2 === 1, thin: false, unsafe: false, reasons: [] }, label: 'Invented grade' };
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder = mkdtempSync(join(tmpdir(), 'invented-comparison-'));
  const { inputs, cohort } = inventedComparison(folder);
  inputs.owner.finish(cohort, inputs.owner.snapshot(cohort));
  const fictionalPermission = comparisonDigest(inputs);
  const panel = comparisonQueue(inputs, () => fictionalPermission);
  const store = openJudgments(':memory:');
  let outcomePermission = null;
  panel.outcomes = outcomeReport(panel, inputs, { permission: () => outcomePermission, folder, gradeRun: inventedGrade(panel) });
  const { server, url } = await serveJudgments(panel, store);
  if (process.argv.includes('--outcomes')) {
    for (let n = 1; n <= 12; n++) await decide(url, n);
    outcomePermission = outcomeDigest(panel, store);
  }
  console.log('Fictional comparisons at ' + url);
  process.once('SIGINT', () => {
    server.closeAllConnections();
    server.close(() => { inputs.owner.close(); rmSync(folder, { recursive: true, force: true }); });
  });
}
