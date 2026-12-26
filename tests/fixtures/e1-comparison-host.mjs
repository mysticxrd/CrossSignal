// Run with Node to try the existing panel. Only generated records are used.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hybrid } from '../../scripts/e1-hybrid.mjs';
import { binding, openNotes } from '../../e1/discovery-notes.mjs';
import { reviewCohort } from '../../e1/discovery.mjs';
import { serveJudgments } from '../../e1/judgment-panel.mjs';
import { openJudgments } from '../../e1/judgment-store.mjs';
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
    const impression = proposed ? { decision: 'no', impression: 'First merchant words' } : {};
    if (proposed) owner.save(run, true, new URLSearchParams({ ...impression, revision: '0', binding: binding(run, 0) }));
    const revision = Number(proposed);
    owner.save(run, proposed, new URLSearchParams({ ...impression, revision, binding: binding(run, revision),
      observation: 'Locked original for ' + run.run_id, pin: run.head + ':1' }), new Set([run.head + ':1']));
    if (!overlap.runs.some(r => r.run_id === run.run_id)) continue;
    const [slot, copy] = variants.get(run.run_id);
    const session = hybrid(':memory:', slot, 'Invented AI', 'offline', copy);
    try {
      let packet = session.packet();
      session.acknowledge(packet);
      const { assignment } = packet;
      if (proposed) {
        session.submit({ assignment, decision: 'yes', impression: 'Other merchant words' });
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder = mkdtempSync(join(tmpdir(), 'invented-comparison-'));
  const { inputs, cohort } = inventedComparison(folder);
  inputs.owner.finish(cohort, inputs.owner.snapshot(cohort));
  const fictionalPermission = comparisonDigest(inputs);
  const panel = comparisonQueue(inputs, () => fictionalPermission);
  const { server, url } = await serveJudgments(panel, openJudgments(':memory:'));
  console.log('Fictional comparisons at ' + url);
  process.once('SIGINT', () => {
    server.closeAllConnections();
    server.close(() => { inputs.owner.close(); rmSync(folder, { recursive: true, force: true }); });
  });
}
