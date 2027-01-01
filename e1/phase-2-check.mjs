// Opens the owner's private Phase 2 files read-only and checks that they describe the same 12 investigations.
// It writes nothing. The fingerprint names what was checked. It grants nothing.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { decisionCard } from './discovery-card.mjs';
import { turnHistory } from './discovery-history.mjs';
import { openNotes } from './discovery-notes.mjs';
import { comparisonReceipt, evidenceTargets, findingSources, pairQuestion } from './judgment-panel.mjs';
import { merchantEvidence } from './merchant-evidence.mjs';
import { questionsFor } from './owner-judgment.mjs';
import { draftFor, placed, readSheet } from './phase-2-sheet.mjs';
import { runKey } from './review-commitment.mjs';
import { overlapRoot, reviewOverlap } from './review-overlap.mjs';
import { comparisonDigest, comparisonQueue } from './reviewer-comparison.mjs';
import { sha256 } from './run-log.mjs';

export const privateFiles = (root = overlapRoot, sheet = join(homedir(), '.crosssignal', 'adjudications', 'dev-2', 'phase-2-registration-draft.md')) => ({
  root, sheet, commitment: join(root, 'dev-2', 'commitment'), owner: join(root, 'dev-2', 'owner.sqlite'),
  reviewer: join(root, 'dev-2', 'independent-cli-v1.sqlite'), judgments: join(root, 'dev-2', 'comparison-cli-v1.sqlite') });

// AI review A's store holds one row per event. Only its three result events are read.
function openReviewer(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  const slots = db.prepare('SELECT DISTINCT slot FROM pilot_v1 ORDER BY slot');
  const get = db.prepare('SELECT data FROM pilot_v1 WHERE slot=? AND event=?');
  const read = (slot, event) => JSON.parse(get.get(slot, event)?.data ?? 'null');
  const results = () => slots.all().map(({ slot }) => {
    const final = read(slot, 'final');
    return final && { stage: 'final', ...read(slot, 'identity'), impression: read(slot, 'impression'), ...final };
  });
  return { results, close: () => db.close() };
}

// Reveals saved so far must belong to these 12 runs and to the exact words the panel would show.
// Each judged run must start with its reveal, because the comparison panel saves nothing before one. Every save after it
// must carry labels from this exact sheet.
function savedSoFar(file, receipts, sheet) {
  if (!existsSync(file)) throw placed('The judgment file is missing. Restore it, because a new one would lose the recorded reveals');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const reveals = db.prepare('SELECT run_id, head, opinions FROM reveals_v1').all();
    const last = new Map(db.prepare('SELECT run_id, head, stage FROM judgments_v1 ORDER BY revision').all().map(r => [runKey(r), r.stage]));
    const unrevealed = db.prepare(`SELECT 1 FROM judgments_v1 LEFT JOIN reveals_v1 r USING (run_id, head)
      WHERE r.revision IS NOT 0`).get();
    if (reveals.some(r => receipts.get(runKey(r)) !== r.opinions) || unrevealed
        || db.prepare('SELECT 1 FROM outcomes_v1').get()) throw Error('Changed');
    if (db.prepare("SELECT 1 FROM judgments_v1 WHERE revision > 0 AND data ->> '$.labels.sheet' IS NOT ?").get(sheet))
      throw placed('A judgment was saved from another version of the sheet. Restore that version and correct the answer in the panel');
    return { revealed: reveals.length, final: [...last.values()].filter(stage => stage !== 'provisional').length };
  } finally { db.close(); }
}

export function openPhase2(discover, files = privateFiles()) {
  const open = [], close = () => open.splice(0).forEach(db => db.close());
  // Any error not written for the owner could hold private text or a path, so only the check's name is shown.
  const check = (name, read) => {
    try { return read(); } catch (error) {
      close();
      throw Error(`${error.placed ? error.message : name + ' did not pass'}. Nothing was changed.`);
    }
  };
  const opened = store => { open.push(store); return store; };
  const discovery = check('The dev-2 run logs', discover);
  const commitment = check('The frozen assignment', () => readFileSync(files.commitment, 'utf8'));
  const { cohort } = check('The frozen assignment', () => reviewOverlap(discovery, files.root, { verify: commitment }));
  const owner = check('Your locked reviews', () => {
    const notes = opened(openNotes(files.owner, commitment, { readOnly: true }));
    if (!notes.finalized(cohort)) throw Error('Not finalized');
    return notes;
  });
  const { results } = check('AI review A', () => opened(openReviewer(files.reviewer)));
  const inputs = { discovery, root: files.root, commitment, owner, results };
  const digest = check('AI review A', () => comparisonDigest(inputs));
  const bytes = check('The registration sheet', () => readFileSync(files.sheet));
  const { runs, reading } = check('The registration sheet', () => readSheet(bytes.toString('utf8')));

  // Built here only to check the sheet. Nothing is shown, so this is not the owner's permission to compare.
  const panel = check('The comparison', () => comparisonQueue(inputs, () => digest));
  const pages = ['proposals', 'no_proposal', 'exhausted'].flatMap(status => panel.queue[status].map(key => ({ status, key })));
  const receipts = new Map(), drafts = new Map();
  for (const [i, { status, key }] of pages.entries()) check(`Investigation ${i + 1}`, () => {
    const source = panel.sources.get(key), run = runs[i];
    if (runKey(run) !== runKey(source)) throw placed(`Sheet, investigation ${i + 1}: another run`);
    const card = status === 'proposals' ? decisionCard(source) : null, trace = turnHistory(source, panel.previous.get(key));
    if (trace.status !== 'recorded') throw Error('Unverified trace');
    const opinions = panel.comparison(source, status, trace), receipt = comparisonReceipt(source, opinions);
    const allowed = { opinions: opinions.opinions, receipt, paired: true };
    receipts.set(runKey(source), receipt);
    drafts.set(key, draftFor(run, { card, questions: [...questionsFor(status, card), pairQuestion],
      targets: evidenceTargets(source, card && merchantEvidence(source), trace), sources: findingSources(source, { opinions: receipt }, allowed) }));
  });
  const sheet = { digest: sha256(bytes), reading, drafts };
  const saved = check('The judgment file', () => savedSoFar(files.judgments, receipts, sheet.digest));
  const all = [...drafts.values()], sum = count => all.reduce((n, draft) => n + count(draft), 0);
  return { inputs, digest, sheet, close, fingerprint: sha256(JSON.stringify(['phase-2-v1', digest, sheet.digest])),
    summary: { pairs: pages.length, reviews: cohort.length, ...saved, answers: sum(d => Object.keys(d.answers).length),
      findings: sum(d => d.findings.length), leftOut: all.flatMap(d => d.leftOut) } };
}
