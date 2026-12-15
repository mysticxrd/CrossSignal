import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NAME } from './batch.mjs';

// A frozen cohort, and the runs a second reviewer reviews blind, are committed in Git before anything is disclosed.
// Phase 1 only reads them. Creating assignments and reconciling two reviews belong to Phase 2.
// File: <dir>/<batch>.json = { batch, cohort: [{ run_id, head }], overlap?: { reviewer, runs: [{ run_id, head }] } }
export const runKey = r => `${r.run_id}:${r.head}`;

export function loadCommitment(dir, batch) {
  const file = join(dir, `${batch}.json`);
  if (!existsSync(file)) return null;
  let c;
  try { c = JSON.parse(readFileSync(file, 'utf8')); } catch { c = null; }
  const runs = list => Array.isArray(list) && list.length > 0
    && list.every(r => typeof r?.run_id === 'string' && r.run_id && /^[0-9a-f]{64}$/.test(r.head ?? ''))
    && new Set(list.map(runKey)).size === list.length;
  const cohort = runs(c?.cohort) ? new Set(c.cohort.map(runKey)) : null;
  const overlap = c?.overlap ?? null;
  if (c?.batch !== batch || !cohort || (overlap && (!NAME.test(overlap.reviewer ?? '') || !runs(overlap.runs)
      || overlap.runs.some(r => !cohort.has(runKey(r)))))) throw Error(`Invalid review commitment ${file}`);
  return { cohort: c.cohort, overlap };
}
