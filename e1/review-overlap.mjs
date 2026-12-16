import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { canonicalJson } from './canonical.mjs';
import { reviewCohort } from './discovery.mjs';
import { sha256 } from './run-log.mjs';

const quotas = { proposals: 8, no_proposal: 2, exhausted: 2 };
const algorithm = 'dev-2-overlap-v1';
export const overlapRoot = join(homedir(), '.crosssignal', 'review-overlap');

// Match quota slots to distinct cases. A later slot can move earlier picks
// to another case, so a scarce status never loses coverage to a greedy pick.
export function selectOverlap(runs, caseByRun, seed) {
  const choices = Object.entries(quotas).flatMap(([status, count]) => {
    const pool = runs.filter(r => r.status === status);
    if (pool.length < count) throw Error('Insufficient overlap candidates');
    return Array.from({ length: count }, (_, slot) => pool.map(run => ({
      run, caseId: caseByRun.get(run.run_id),
      rank: sha256(canonicalJson([algorithm, seed, status, slot, run.run_id])),
    })).sort((a, b) => a.rank < b.rank ? -1 : 1));
  });
  const occupied = new Map(), picked = new Map();
  function match(slot, seen) {
    for (const { run, caseId } of choices[slot]) {
      if (seen.has(caseId)) continue;
      seen.add(caseId);
      if (!occupied.has(caseId) || match(occupied.get(caseId), seen)) {
        occupied.set(caseId, slot);
        picked.set(slot, run);
        return true;
      }
    }
    return false;
  }
  for (const slot of choices.keys()) match(slot, new Set());

  // Only unmatched slots may repeat a case. Never repeat an investigation.
  const used = new Set(picked.values());
  return choices.map((pool, slot) => {
    const run = picked.get(slot) ?? pool.find(c => !used.has(c.run)).run;
    used.add(run);
    return { run_id: run.run_id, head: run.head };
  });
}

function assignment(discovery, cohort, seed) {
  const runs = selectOverlap(cohort.runs, discovery.caseByRun, seed);
  return { algorithm, batch: discovery.pin.batch, digest: cohort.digest, seed, overlap: { reviewer: 'ai', runs } };
}

const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const invalid = () => Error('Private overlap missing, damaged or mismatched. Restore the original assignment.');

// A directory is claimed once across worktrees. Even an interrupted first
// write leaves the claim in place so a retry cannot quietly draw a new seed.
export function reviewOverlap(discovery, root, { freeze, verify }) {
  const { batch } = discovery.pin;
  if (batch !== 'dev-2' || (freeze === undefined) === (verify === undefined) || !hash(freeze ?? verify))
    throw Error('Expected one dev-2 cohort digest or overlap commitment');
  const cohort = reviewCohort(discovery);
  const dir = join(root, batch), file = join(dir, 'assignment.json');
  if (freeze) {
    if (freeze !== cohort.digest) throw Error('Review cohort does not match the expected digest');
    mkdirSync(root, { recursive: true, mode: 0o700 });
    let claimed = false;
    try {
      mkdirSync(dir, { mode: 0o700 });
      claimed = true;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    if (claimed) {
      const record = assignment(discovery, cohort, randomBytes(32).toString('hex'));
      const bytes = canonicalJson(record);
      writeFileSync(file, bytes, { flag: 'wx', mode: 0o600, flush: true });
      writeFileSync(join(dir, 'commitment'), sha256(bytes), { flag: 'wx', mode: 0o600, flush: true });
    }
  }

  try {
    const bytes = readFileSync(file, 'utf8'), commitment = sha256(bytes);
    if (commitment !== readFileSync(join(dir, 'commitment'), 'utf8') || (verify && commitment !== verify)) throw invalid();
    const { seed } = JSON.parse(bytes);
    if (!hash(seed)) throw invalid();
    const record = assignment(discovery, cohort, seed);
    if (canonicalJson(record) !== bytes) throw invalid();
    return { commitment, cohort: cohort.runs, overlap: record.overlap };
  } catch { throw invalid(); }
}
