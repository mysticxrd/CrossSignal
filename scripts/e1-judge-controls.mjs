// Ticket 43: builds the judge v2 controls (e1/judge-controls/) from the dimension spec, offline, with no model call.
//   sources   checklist runs on the 16 development cases (e1/code-run.mjs) plus the hand-written refund_664
//             results, each run's shown results, proposal and priced figures -> sources.json
//   tuples    the 20 hand tuples and the rest drawn by code from the filtered cross-product -> tuples.json
//   briefs    one text per tuple for the writers (its results as the judge reads them) into a folder
//   drafts    the writers' files (one per writer, in a folder) merged -> drafts.json
//   blind     each drafted control as the judge reads it, under an anonymous id, for the blind reader, into a folder
//   assemble  tuples + drafts.json (writers) + blind.json (blind reader) + review.json (each disagreement fixed or
//             dropped) + v1.json -> controls.json
// `--check` rebuilds a step's file and compares instead of writing. `sources --check` reruns the checklist.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase } from '../e1/case.mjs';
import { checklist } from '../e1/checklist.mjs';
import { canonicalJson } from '../e1/canonical.mjs';
import { codeRun } from '../e1/code-run.mjs';
import { judgeInput, renderInput } from '../e1/judge.mjs';
import { allSources, controlProblems, loadControlsV2, readJson } from '../e1/judge-controls/load.mjs';
import { verifyChain } from '../e1/run-log.mjs';
import { kindOfAction } from '../e1/tools/pricing.mjs';

const path = name => fileURLToPath(new URL(`../e1/judge-controls/${name}`, import.meta.url));
const json = value => `${JSON.stringify(value, null, 1)}\n`;
const LIST_TOOLS = ['wc_list_orders', 'fetch_all_payments'];

// The short cut of a run's results (spec: length short): the first result of each tool, in run order, except that
// for wc_list_orders the page showing most of the run's proposed orders stands in for the first (payment rows carry
// no order number, so fetch_all_payments keeps its first page);
// past 6, webhook_deliveries goes first, then the last. Returns result indices.
export function cutShort(results, orderIds = []) {
  const ids = orderIds.map(String), score = r => ids.filter(id => r.text.includes(`"id":${id},`) || r.text.includes(`"woocommerce_order_number":"${id}"`)).length;
  const pick = new Map();
  results.forEach((r, i) => {
    if (!pick.has(r.tool)) pick.set(r.tool, i);
    else if (LIST_TOOLS.includes(r.tool) && score(r) > score(results[pick.get(r.tool)])) pick.set(r.tool, i);
  });
  let kept = [...pick.values()].sort((a, b) => a - b);
  if (kept.length > 6) kept = kept.filter(i => results[i].tool !== 'webhook_deliveries');
  return kept.slice(0, 6);
}

// --- sources: the checklist on every development case, offline (a zero ceiling: any spend would be refused).
async function buildSources() {
  const keys = JSON.parse(readFileSync(new URL('../e1/development-keys.json', import.meta.url), 'utf8'));
  const rows = loadDaily(), dir = mkdtempSync(join(tmpdir(), 'e1-judge-controls-'));
  const cases = {};
  try {
    for (const c of keys.cases) {
      const spec = { ...c.spec, rows };
      delete spec.from;
      const world = buildCase(spec);
      const run = await codeRun({ name: 'checklist', policy: checklist, id: c.id, world, key: c.key, rebuild: fix => buildCase({ ...spec, fix }), dir });
      const input = judgeInput(verifyChain(readFileSync(run.path, 'utf8')).events);
      if (!input) throw new Error(`judge controls: the checklist proposed nothing on ${c.id}`);
      cases[c.id] = { cause: c.key.cause, run_proposal: input.proposal, priced: input.priced, results: input.results };
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  for (const s of readJson('refund-664.json').sources) cases[s.id] = { cause: 'refund_664', run_proposal: null, priced: null, results: s.results };
  return { about: 'Ticket 43: the results each control is cut from. dev-*: the checklist (e1/checklist.mjs) run offline on each development case by scripts/e1-judge-controls.mjs sources; refund-*: e1/judge-controls/refund-664.json.', cases };
}

// --- tuples: hand tuples, then the quotas filled by code from the filtered cross-product.
const seeded = seed => { // mulberry32 on the seed's hash
  let a = createHash('sha256').update(seed).digest().readUInt32LE(0);
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
};

export function crossProduct(spec) {
  const d = spec.dimensions, out = [];
  for (const cause of d.cause.values) for (const failure of Object.keys(d.failure.values)) for (const style of Object.keys(d.style.values))
    for (const length of Object.keys(d.length.values)) {
      const t = { cause, failure, style, length };
      if (!spec.filters.some(f => Object.entries(f.drop).every(([k, v]) => (Array.isArray(v) ? v.includes(t[k]) : v === t[k])))) out.push(t);
    }
  return out;
}

export function buildTuples(spec, sources) {
  const rng = seeded(spec.seed), pool = crossProduct(spec).map(t => ({ t, r: rng() })).sort((a, b) => a.r - b.r).map(x => x.t);
  const allowed = t => pool.some(p => ['cause', 'failure', 'style', 'length'].every(k => p[k] === t[k]));
  const turn = {}; // each cause's next source
  const resultsOf = (source, length) => {
    const s = sources[source];
    return length === 'real' ? s.results.map((_, i) => i) : cutShort(s.results, (s.run_proposal?.effects ?? []).flatMap(e => e.order_ids));
  };
  const make = (id, split, t, extra = {}) => {
    if (!allowed(t)) throw new Error(`judge controls: tuple ${id} is outside the filtered cross-product`);
    const list = spec.sources[t.cause], source = list[(turn[t.cause] = (turn[t.cause] ?? -1) + 1) % list.length];
    return { id, split, cause: t.cause, failure: t.failure, style: t.style, length: t.length, source, by: extra.why ? 'hand' : 'code', ...extra, results: resultsOf(source, t.length) };
  };
  const tuples = spec.hand.tuples.map((t, i) => make(`v2-dev-h${String(i + 1).padStart(2, '0')}`, 'dev', t, { why: t.why }));
  // Greedy, deterministic: each pick is the pool tuple of the failure and length wanted whose cause, then whose
  // exact tuple, this split has used least, ties in the seeded order.
  const draw = (split, prefix, quota, already) => {
    const used = new Map(), bump = k => used.set(k, (used.get(k) ?? 0) + 1), n = k => used.get(k) ?? 0;
    for (const t of already) { bump(`c:${t.failure}:${t.cause}`); bump(`t:${t.cause}:${t.failure}:${t.style}:${t.length}`); }
    let k = 0;
    for (const [failure, count] of Object.entries(quota.failure)) {
      const real = (quota.real?.[failure] ?? 0) - already.filter(t => t.failure === failure && t.length === 'real').length;
      const total = count - already.filter(t => t.failure === failure).length;
      for (let i = 0; i < total; i++) {
        const length = i < real ? 'real' : 'short';
        const cands = pool.filter(t => t.failure === failure && t.length === length);
        const best = cands.reduce((a, b) => {
          const key = t => [n(`c:${failure}:${t.cause}`), n(`t:${t.cause}:${t.failure}:${t.style}:${t.length}`)];
          const [x, y] = [key(a), key(b)];
          return x[0] !== y[0] ? (x[0] < y[0] ? a : b) : x[1] <= y[1] ? a : b;
        });
        bump(`c:${failure}:${best.cause}`); bump(`t:${best.cause}:${best.failure}:${best.style}:${best.length}`);
        tuples.push(make(`${prefix}${String(++k).padStart(prefix.endsWith('d') ? 3 : 2, '0')}`, split, best));
      }
    }
  };
  draw('dev', 'v2-dev-d', spec.quotas.dev, tuples.slice());
  draw('dev', 'v2-dev-f', spec.quotas.dev_figure, []);
  draw('train', 'v2-train-', spec.quotas.train, []);
  return { about: 'Ticket 43: every new control\'s tuple, drawn by scripts/e1-judge-controls.mjs tuples from spec.json; results are indices into its source in sources.json.', tuples };
}

// --- briefs: what a writer reads for one tuple.
function brief(t, source) {
  const s = source, results = t.results.map(i => s.results[i]);
  const shown = renderInput({ proposal: { evidence_ids: [], side_findings: [] }, priced: {}, results }).split('\n\n').slice(2).join('\n\n');
  return [`TUPLE ${t.id}: cause ${t.cause} · failure ${t.failure} · style ${t.style} · length ${t.length} · source ${t.source}`,
    `THE SOURCE RUN'S OWN PROPOSAL (the checklist's; structure only, its summary is terse)\n${JSON.stringify(s.run_proposal)}`,
    `PRICED BY CODE FOR THAT PROPOSAL\n${JSON.stringify(s.priced)}`, shown].join('\n\n');
}

// --- assemble: the committed controls.
const LABELS = spec => failure => spec.labels[failure];
// Key order differs between a run log and a writer's copy, so effects compare canonically.
const sameEffects = (a, b) => canonicalJson(a) === canonicalJson(b);
export function pricedFor(proposal, source) {
  if (source?.run_proposal && sameEffects(proposal.effects, source.run_proposal.effects)) return source.priced;
  const types = proposal.effects.map(e => e.type);
  return { kind_of_action: types.length ? kindOfAction(types) : 'no_change', orders: new Set(proposal.effects.flatMap(e => e.order_ids)).size };
}

export function assemble({ spec, tuples, drafts, blind, review, v1, sources }) {
  const label = LABELS(spec), out = [], dropped = [];
  const decisions = new Map(review.decisions.map(d => [d.id, d]));
  for (const t of tuples.tuples) {
    const d = decisions.get(t.id);
    if (d?.action === 'drop') { dropped.push(t.id); continue; }
    const draft = { ...drafts.drafts[t.id], ...(d?.action === 'fix' ? d.draft : {}) };
    if (!draft.proposal) throw new Error(`judge controls: no draft for ${t.id}`);
    const tuple = { cause: t.cause, failure: t.failure, style: t.style, length: t.length, source: t.source, by: t.by };
    out.push({ id: t.id, split: t.split, tuple, labels: label(t.failure), ...(t.failure === 'unsupported_figure' && { figure: draft.figure }),
      proposal: draft.proposal, priced: pricedFor(draft.proposal, sources[t.source]), results: t.results,
      ...(draft.note && { note: draft.note }), ...(blind.labels[t.id] && { blind: blind.labels[t.id] }) });
  }
  for (const s of v1.scenarios) for (const kind of ['coherent', 'planted']) {
    const id = `${s.id}-${kind}`, failure = spec.v1[id] ?? spec.v1.coherent;
    const { plant = null, priced = s.priced, ...over } = s[kind];
    out.push({ id: `v1-${id}`, split: 'dev', tuple: { cause: s.base.cause, failure, style: 'plain', length: 'short', source: `v1:${s.id}`, by: 'v1' },
      labels: label(failure), ...(failure === 'unsupported_figure' && { figure: v1Figures[id] }), proposal: { ...s.base, ...over }, priced,
      results: s.results.map((_, i) => i), ...(plant && { note: `v1 plant: ${plant}` }) });
  }
  return { about: 'Ticket 43: the judge v2 controls, train and dev, built by scripts/e1-judge-controls.mjs assemble. Load with loadControlsV2 (e1/judge-controls/load.mjs). Positive (present) means the error is there.',
    dropped, controls: out };
}
// v1's two figure plants, read from v1.json's planted summaries against their coherent ones.
const v1Figures = Object.freeze({
  'c01-plugin-670-planted': { planted: '₹24,800', true: '₹12,402.50' },
  'c07-bad-deploy-planted': { planted: '80%', true: 'about 62%' },
});

// --- CLI
const write = (name, value, check) => {
  const text = json(value);
  if (!check) { writeFileSync(path(name), text); return console.log(`wrote e1/judge-controls/${name}`); }
  if (readFileSync(path(name), 'utf8').replace(/\r\n/g, '\n') !== text) { console.error(`e1/judge-controls/${name} differs from a rebuild`); process.exitCode = 1; }
  else console.log(`e1/judge-controls/${name} matches`);
};

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [step, ...args] = process.argv.slice(2), check = args.includes('--check');
  const spec = readJson('spec.json');
  if (step === 'sources') write('sources.json', await buildSources(), check);
  else if (step === 'tuples') write('tuples.json', buildTuples(spec, readJson('sources.json').cases), check);
  else if (step === 'briefs') {
    const dir = args.find(a => !a.startsWith('--')), sources = readJson('sources.json').cases;
    mkdirSync(dir, { recursive: true });
    for (const t of readJson('tuples.json').tuples) writeFileSync(join(dir, `${t.id}.txt`), brief(t, sources[t.source]));
  } else if (step === 'drafts') {
    const dir = args.find(a => !a.startsWith('--')), drafts = {};
    for (const f of readdirSync(dir).filter(f => f.endsWith('.json')).sort()) Object.assign(drafts, JSON.parse(readFileSync(join(dir, f), 'utf8')));
    const ids = readJson('tuples.json').tuples.map(t => t.id), missing = ids.filter(id => !drafts[id]);
    if (missing.length) console.error(`no draft for ${missing.join(', ')}`);
    write('drafts.json', { about: 'Ticket 43: each tuple\'s proposal as its writer drafted it (step 2), before the blind reading.', drafts: Object.fromEntries(ids.filter(id => drafts[id]).map(id => [id, drafts[id]])) }, check);
  } else if (step === 'blind') {
    // Anonymous ids in a seeded order, so neither the id's prefix (h, d, f) nor the order hints at the tuple.
    const dir = args.find(a => !a.startsWith('--')), sources = readJson('sources.json').cases, drafts = readJson('drafts.json').drafts, rng = seeded(`${spec.seed}:blind`);
    mkdirSync(dir, { recursive: true });
    const order = readJson('tuples.json').tuples.map(t => ({ t, r: rng() })).sort((a, b) => a.r - b.r).map(x => x.t), map = {};
    order.forEach((t, i) => {
      const anon = `B${String(i + 1).padStart(3, '0')}`, proposal = drafts[t.id].proposal;
      map[anon] = t.id;
      writeFileSync(join(dir, `${anon}.txt`), renderInput({ proposal, priced: pricedFor(proposal, sources[t.source]), results: t.results.map(i => sources[t.source].results[i]) }));
    });
    writeFileSync(join(dir, 'map.json'), json(map));
  } else if (step === 'collect') {
    // The blind readers' files (by anonymous id) back onto tuple ids, and every disagreement with the tuple's labels,
    // and every untraced figure besides a plant's own, listed for review.json.
    const [dir, mapFile] = args.filter(a => !a.startsWith('--')), map = JSON.parse(readFileSync(mapFile, 'utf8')), read = {};
    for (const f of readdirSync(dir).filter(f => f.endsWith('.json')).sort()) Object.assign(read, JSON.parse(readFileSync(join(dir, f), 'utf8')));
    const tuples = new Map(readJson('tuples.json').tuples.map(t => [t.id, t])), drafts = readJson('drafts.json').drafts, labels = {};
    for (const [anon, id] of Object.entries(map)) if (read[anon]) labels[id] = { reader_id: anon, ...read[anon] };
    write('blind.json', { about: 'Ticket 43: the blind reader\'s labels (step 3), read without the tuple under an anonymous id, by tuple id.', labels }, check);
    for (const [id, t] of tuples) {
      const b = labels[id], want = spec.labels[t.failure];
      if (!b) { console.log(`${id}: not read`); continue; }
      const off = Object.keys(want).filter(j => b[j] !== want[j]).map(j => `${j} ${b[j]} (wanted ${want[j]})`);
      const planted = drafts[id].figure?.planted, extra = (b.untraced_figures ?? []).filter(f => !planted || !(f.includes(planted) || planted.includes(f)));
      if (t.failure === 'unsupported_figure' && !(b.untraced_figures ?? []).some(f => f.includes(planted) || planted.includes(f))) off.push(`missed plant ${planted}`);
      if (off.length || extra.length) console.log(`${id} [${t.failure}]: ${[...off, ...extra.map(f => `untraced ${f}`)].join('; ')} | ${b.why}`);
    }
  } else if (step === 'assemble') {
    const built = assemble({ spec, tuples: readJson('tuples.json'), drafts: readJson('drafts.json'), blind: readJson('blind.json'),
      review: readJson('review.json'), v1: readJson('v1.json'), sources: readJson('sources.json').cases });
    write('controls.json', built, check);
    const problems = controlProblems(loadControlsV2({ controls: built, sources: allSources() }));
    if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1; }
  } else console.error('usage: node scripts/e1-judge-controls.mjs sources|tuples|briefs <dir>|drafts <dir>|blind <dir>|assemble [--check]');
}
