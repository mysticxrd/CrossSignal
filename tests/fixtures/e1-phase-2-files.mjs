// The private Phase 2 files with invented contents: the same names, tables and sheet layout, and no real review.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { serveJudgments } from '../../e1/judgment-panel.mjs';
import { openJudgments } from '../../e1/judgment-store.mjs';
import { privateFiles } from '../../e1/phase-2-check.mjs';
import { comparisonDigest, comparisonQueue } from '../../e1/reviewer-comparison.mjs';
import { decide, inventedComparison } from './e1-comparison-host.mjs';

const PROPOSAL = `| Does the evidence support the diagnosis? | partly | you answered, 2027-01-01 | Invented doubt |
| Capture 3 payments: safe as proposed? | checks | from your judgment | Invented check |
| Mark 3 orders paid: safe as proposed? | safe | from your judgment | |
| Update the plugin: safe as proposed? | safe | from your judgment | |
| Does the plan cover everything? | yes | from your judgment | |
| Would you approve it as written? | no | you answered, 2027-01-01 | Invented reason |`;
const STOPPED = `| Did it establish anything useful? | yes | from your judgment | |
| Was stopping without a proposal justified? | yes | from your judgment | |
| Did the merchant get enough guidance? | no | from your judgment | Invented gap |`;

function finding(id, note, { owner, ai, credit, basis = 'match decided by Claude, delegated 2026-12-31', more = '' }) {
  return `**${id} Invented title ${id}**

- Draft note: ${note}
- Support: supported (checked by Claude, delegated by you 2026-12-31)
- Evidence link: Attempt 1 · turn 1 · Model request (\`a1-e1\`)
- Related events: Attempt 1 · turn 1 · Model request (\`a1-e1\`)
- Your original: ${owner ? `Opinion 1 · line ${owner}: "Locked original for"` : 'none found'}
- AI review A: ${ai ? `Opinion 2 · line ${ai}: "Second line"` : 'none found'}
- Credit (${basis}): ${credit}
${more}`;
}

// Pair 2 leaves a finding out, pair 3 has none, and pair 4 has one that neither original held.
export function inventedSheet(runs) {
  return `# Invented registration sheet (draft)

## How to read this

- **You answered**: most of these were drafted by an invented AI and then kept.

## Before you rely on the results

${runs.map(({ run_id, head }, i) => {
    const n = i + 1, owner = n <= 8 ? 8 : 2, ai = n <= 8 ? 4 : 2;
    const both = finding(`${n}.1`, `Invented note ${n}`, { owner, ai, credit: 'Independent agreement' });
    const extra = { 1: finding('1.2', 'Second invented note', { ai, credit: 'AI only', basis: 'you answered, 2027-01-01: "keep it"' }),
      2: finding('2.2', 'Not registered', { owner, credit: 'Owner only', more: '- Register: no. Invented strength.\n' }) }[n] ?? '';
    return `## Investigation ${n}

- Run ID: \`${run_id}\`
- Head: \`${head}\`
- Ending: Invented
- Accepted judgment: \`invented-${n}.md\`

### Fixed answers

| Question | Draft answer | Basis | Note or hint |
| --- | --- | --- | --- |
${n <= 8 ? PROPOSAL : STOPPED}
| Is this pair resolved? | resolved | decided by Claude, delegated by you 2026-12-31 | Invented summary |

### Findings

${n === 3 ? '' : n === 4 ? finding('4.1', 'Invented note 4', { credit: 'Found after reveal' }) : both}
${extra}`;
  }).join('\n')}`;
}

// Everything the real command opens, with pair 1 already revealed.
export async function inventedPhase2(folder) {
  const files = privateFiles(folder, join(folder, 'sheet.md'));
  const { inputs, cohort } = inventedComparison(folder, files.owner);
  inputs.owner.finish(cohort, inputs.owner.snapshot(cohort));
  const ai = new DatabaseSync(files.reviewer);
  ai.exec('CREATE TABLE pilot_v1 (slot INTEGER, event TEXT, data TEXT NOT NULL, recorded TEXT, PRIMARY KEY(slot,event)) STRICT');
  for (const [i, row] of inputs.results().entries()) {
    const only = names => Object.fromEntries(names.map(name => [name, row[name]]));
    const events = { identity: only(['run_id', 'head', 'ending', 'reviewer', 'model', 'instructions']), impression: row.impression,
      final: only(['observation', 'cited', 'pin', 'available', 'delivered', 'undisclosed']) };
    for (const [event, value] of Object.entries(events))
      if (value) ai.prepare('INSERT INTO pilot_v1(slot,event,data) VALUES(?,?,?)').run(i + 1, event, JSON.stringify(value));
  }
  ai.close();
  const digest = comparisonDigest(inputs), panel = comparisonQueue(inputs, () => digest);
  const runs = ['proposals', 'no_proposal', 'exhausted'].flatMap(s => panel.queue[s].map(key => panel.sources.get(key)));
  writeFileSync(files.sheet, inventedSheet(runs));
  const { server, url } = await serveJudgments(panel, openJudgments(files.judgments));
  await decide(url, 1, 1);
  server.closeAllConnections();
  await new Promise(done => server.close(done));
  inputs.owner.close();
  return { files, runs, discover: () => inputs.discovery };
}
