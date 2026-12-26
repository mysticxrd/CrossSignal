import { pinTargets } from './discovery-trace.mjs';
import { runKey } from './review-commitment.mjs';
import { reviewOverlap } from './review-overlap.mjs';
import { sha256 } from './run-log.mjs';

function check(ok) {
  if (!ok) throw Error('Comparison unavailable');
}
const text = value => typeof value === 'string' && value.trim();
const unique = list => Array.isArray(list) && list.length === new Set(list).size;

// Read only finalized results from the private handoff, never a draft or a
// browser-supplied opinion. The grant covers the entire ordered set of originals.
function snapshot({ discovery, root, commitment, owner, results }) {
  check(owner.receipt === commitment && !!commitment);
  const { cohort, overlap } = reviewOverlap(discovery, root, { verify: commitment });
  check(cohort.length === 48 && owner.finalized(cohort));
  const rows = results();
  check(rows.length === 12 && overlap.runs.length === 12);
  const ai = new Map(rows.map(row => [runKey(row), row]));
  const pairs = overlap.runs.map(run => {
    const id = runKey(run), row = ai.get(id);
    const { status, previous } = cohort.find(r => runKey(r) === id);
    check(row?.stage === 'final' && row.run_id === run.run_id && row.head === run.head && row.ending === status && text(row.observation) && text(row.model)
      && text(row.reviewer) && text(row.instructions));
    if (status === 'proposals') check(['yes', 'no'].includes(row.impression?.decision) && text(row.impression.impression));
    else check(row.impression === null);
    const { available, delivered, undisclosed, cited, pin } = row;
    const heads = [run.head, previous?.head].filter(Boolean);
    check([available, delivered, undisclosed, cited].every(unique) && cited.length
      && available.every(ref => typeof ref === 'string' && heads.includes(ref.split(':')[0]) && /^[a-f0-9]{64}:\d+$/.test(ref))
      && delivered.every(ref => available.includes(ref))
      && JSON.stringify(undisclosed) === JSON.stringify(available.filter(ref => !delivered.includes(ref)))
      && cited.every(ref => delivered.includes(ref)) && (pin === undefined || cited.includes(pin)));
    return { id, status, row };
  });
  check(new Set(rows.map(r => r.reviewer)).size === 1 && new Set(rows.map(r => r.instructions)).size === 1);
  return { pairs, digest: sha256(JSON.stringify(['comparison-v1', commitment, owner.snapshot(cohort), pairs])) };
}

// A fingerprint identifies what the owner may approve. It grants nothing.
export const comparisonDigest = inputs => snapshot(inputs).digest;

// A pair counts once its owner saved a final judgment made after this exact reveal.
export function adjudicated(store, source, scope) {
  const last = store.history(source).at(-1), receipt = store.reveal(source);
  return !!last && last.stage !== 'provisional' && !!last.judgment.answers.pair?.answer
    && !!receipt && JSON.parse(receipt.opinions).digest === scope;
}

function ownerWords(rows) {
  return rows.map((row, i) => [
    'Revision ' + (i + 1),
    row.decision && 'Enough evidence: ' + row.decision, row.impression, row.observation,
    row.problem && 'Problem: ' + row.problem, row.impact && 'Impact: ' + row.impact,
    row.pin && 'Pin: ' + row.pin.head + ':' + row.pin.seq,
  ].filter(Boolean).join('\n')).join('\n\n');
}

// Only the server supplies permission(), separately from the reveal click.
// Recheck after reading each POST and before every subsequent disclosure.
export function comparisonQueue(inputs, permission) {
  const { discovery, owner } = inputs;
  const { pairs, digest } = snapshot(inputs);
  check(permission() === digest);
  const queue = { proposals: [], no_proposal: [], exhausted: [], incomplete: [], unreadable: [], unassigned_files: 0 };
  const sources = new Map(), previous = new Map();
  const keys = new Map([...discovery.sources].map(([key, source]) => [runKey(source), key]));
  for (const { id, status } of pairs) {
    const key = keys.get(id);
    check(key !== undefined);
    queue[status].push(key);
    sources.set(key, discovery.sources.get(key));
    if (discovery.previous.has(key)) previous.set(key, discovery.previous.get(key));
  }
  function verified() {
    const current = snapshot(inputs);
    check(current.digest === digest && permission() === digest);
    return current.pairs;
  }
  function comparison(source, status, trace) {
    const pair = verified().find(p => p.id === runKey(source));
    check(pair?.status === status);
    const { row } = pair, history = owner.history(source);
    const targets = new Map(pinTargets(trace).map(t => [t.value, t.label]));
    check(row.available.length === targets.size && row.available.every(ref => targets.has(ref)));
    for (const { pin } of history) if (pin) check(targets.has(pin.head + ':' + pin.seq));
    const opinions = [
      { id: 'owner', reviewer: 'Owner', words: ownerWords(history) },
      { id: 'ai', reviewer: row.reviewer + ' (' + row.model + ')',
        words: [row.impression && 'Enough evidence: ' + row.impression.decision,
          row.impression?.impression, row.observation].filter(Boolean).join('\n'),
        pin: row.pin, coverage: ['available', 'delivered', 'undisclosed', 'cited'].map(kind =>
          [kind, row[kind].map(ref => targets.get(ref) + ' (' + ref + ')')]) },
    ];
    return { opinions, digest };
  }
  return { queue, sources, previous, comparison, verified, comparisonScope: digest };
}
