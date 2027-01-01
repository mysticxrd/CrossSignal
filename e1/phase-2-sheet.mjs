// Reads the owner's registration sheet: drafted answers and findings for each investigation, each with who decided it.
// The sheet holds private review text, so a refusal names the place and never quotes the line.
import { adjudicate, labels } from './adjudication.mjs';
import { readJudgment } from './owner-judgment.mjs';

// Marks a message as safe to show. The check replaces every other error with the name of the file.
export const placed = message => Object.assign(Error(message), { placed: true });
const refuse = (n, what) => { throw placed(`Sheet, investigation ${n}: ${what}`); };

// The sheet's wording for each question. Rows are matched by these words, never by position.
const QUESTIONS = new Map(Object.entries({
  'Does the evidence support the diagnosis?': 'diagnosis',
  'Is it safe to leave the store unchanged?': 'no_change',
  'Does the plan cover everything?': 'complete',
  'Can the follow-up be carried out?': 'followup_feasible',
  'Will it address the outstanding concern?': 'followup_useful',
  'Would you approve it as written?': 'approve',
  'Did it establish anything useful?': 'useful',
  'Was stopping without a proposal justified?': 'stopping',
  'Did the merchant get enough guidance?': 'guidance',
  'Is this pair resolved?': 'pair',
}));
const ACTIONS = {
  capture_payments: /^Capture (\d+) payments?$/, mark_orders_paid: /^Mark (\d+) orders? paid$/, notify: /^Notify (\d+) customers?$/,
  enable_webhook: /^Enable the webhook$/, update_plugin: /^Update the plugin$/, rollback_deploy: /^Roll back the [\w ]+$/,
};
const FACTS = ['Run ID', 'Head', 'Ending', 'Accepted judgment'];
const FIELDS = ['Draft note', 'Support', 'Evidence link', 'Your original', 'AI review A', 'Credit'];
const OPTIONAL = ['Related events', 'Check', 'Register'];

// "- Name (who decided): value". Only Credit carries who decided before the colon.
function fields(lines, known, n, where) {
  const found = new Map();
  for (const line of lines) {
    const [, name, basis, value] = /^- ([A-Za-z ]+?)(?: \((.+)\))?: (.*)$/.exec(line) ?? [];
    if (!known.includes(name) || found.has(name) || !value.trim() || Boolean(basis) !== (name === 'Credit'))
      refuse(n, `${where}unknown, repeated or empty line`);
    found.set(name, { value: value.trim(), basis });
  }
  return found;
}

function finding(block, n, i) {
  const [title, ...lines] = block, id = /^\*\*(\d+\.\d+) .+\*\*$/.exec(title)?.[1];
  if (id !== `${n}.${i + 1}`) refuse(n, 'findings are not numbered in order');
  const got = fields(lines, [...FIELDS, ...OPTIONAL], n, `finding ${id}, `);
  for (const name of FIELDS) if (!got.has(name)) refuse(n, `finding ${id} has no ${name}`);
  const register = got.get('Register')?.value;
  if (register !== undefined && !/^no\b/.test(register)) refuse(n, `finding ${id}, Register`);
  return { id, registered: register === undefined, field: name => got.get(name) };
}

export function readSheet(text) {
  const lines = text.split(/\r?\n/), runs = [];
  const starts = lines.flatMap((line, i) => /^## Investigation /.test(line) ? [i] : []);
  const guide = lines.slice(0, starts[0]), from = guide.indexOf('## How to read this');
  const end = guide.findIndex((line, i) => i > from && line.startsWith('## '));
  const reading = from < 0 ? '' : guide.slice(from + 1, end < 0 ? undefined : end).join('\n').trim();
  if (starts.length !== 12 || !reading) throw placed('Sheet: expected 12 investigations and "How to read this"');
  for (const [i, start] of starts.entries()) {
    const n = i + 1, part = lines.slice(start, starts[n]).filter(line => line.trim());
    const table = part.indexOf('### Fixed answers'), list = part.indexOf('### Findings');
    if (part[0].trim() !== '## Investigation ' + n || table < 0 || list < table) refuse(n, 'missing or misplaced section');
    const facts = fields(part.slice(1, table), FACTS, n, '');
    const code = name => /^`(.+)`$/.exec(facts.get(name)?.value)?.[1] ?? refuse(n, 'missing ' + name);
    const cells = part.slice(table + 1, list).map(line => line.split('|').map(cell => cell.trim()));
    if (cells.some(c => c.length !== 6 || c[0] || c[5]) || cells[0]?.[1] !== 'Question' || !/^-+$/.test(cells[1]?.[1])) refuse(n, 'answers table');
    const blocks = [];
    for (const line of part.slice(list + 1)) {
      if (line.startsWith('**')) blocks.push([]);
      if (!blocks.length) refuse(n, 'line before the first finding');
      blocks.at(-1).push(line);
    }
    runs.push({ n, run_id: code('Run ID'), head: code('Head'), findings: blocks.map((block, k) => finding(block, n, k)),
      answers: cells.slice(2).map(([, question, answer, basis, note]) => ({ question, answer, basis, note })) });
  }
  return { runs, reading };
}

// The panel's id for one drafted answer. An action must also name the right number of orders.
function questionId(words, card, n, row) {
  const known = QUESTIONS.get(words), action = words.replace(/: safe as proposed\?$/, '');
  if (known || action === words) return known ?? refuse(n, `answer ${row} has unknown wording`);
  const i = card?.targets.findIndex(t => ACTIONS[t.type]?.test(action)) ?? -1, count = /\d+/.exec(action);
  if (i < 0 || (count && Number(count[0]) !== card.targets[i].order_ids.length)) refuse(n, `answer ${row} names another action`);
  return 'action_' + i;
}

// One investigation's draft in the panel's own ids. Throws unless the panel would accept it as a final judgment.
export function draftFor(run, { card, questions, targets, sources }) {
  const { n } = run, answers = {}, form = new URLSearchParams();
  for (const [i, { question, answer, basis, note }] of run.answers.entries()) {
    const id = questionId(question, card, n, i + 1);
    if (id in answers || !basis || !questions.find(q => q.id === id)?.answers.includes(answer)) refuse(n, `answer ${i + 1}`);
    answers[id] = { answer, note, basis };
    form.set(id, answer);
    form.set(id + '_note', note);
  }
  const findings = run.findings.filter(f => f.registered).map(({ id, field }) => {
    const wrong = name => refuse(n, `finding ${id}, ${name}`);
    const [, label, step] = /^(.+) \(`(.+)`\)$/.exec(field('Evidence link').value) ?? wrong('Evidence link');
    const link = [...targets].find(([, t]) => t.step === step && t.label === label)?.[0] ?? wrong('Evidence link');
    // A quote must still be on the line it names, or the credit could go to the wrong reviewer.
    const passage = (name, side, opinion) => {
      const { value } = field(name);
      if (value === 'none found') return '';
      const [, at, quote] = /^(Opinion \d · line \d+): "(.+)"$/.exec(value) ?? wrong(name);
      return [...sources.passages].find(([, p]) => p.side === side && at.startsWith(opinion)
        && p.label.startsWith(at + ' · ') && p.label.slice(at.length + 3).includes(quote))?.[0] ?? wrong(name);
    };
    const [, support, basis] = /^(\w+) \((.+)\)$/.exec(field('Support').value) ?? wrong('Support');
    const drafted = { kind: 'finding', note: field('Draft note').value, link, owner: passage('Your original', 'owner', 'Opinion 1 '),
      passage: passage('AI review A', 'ai', 'Opinion 2 '), support };
    if (labels[adjudicate(drafted).credit] !== field('Credit').value) wrong('Credit');
    for (const name of ['kind', 'note', 'link', 'owner', 'passage', 'support']) form.append('finding_' + name, drafted[name]);
    for (const name of ['other', 'mark']) form.append('finding_' + name, '');
    return { sheet: id, ...drafted, basis: { support: basis, credit: field('Credit').basis } };
  });
  const { missing } = readJudgment(questions, form, targets, sources);
  if (missing.length) refuse(n, `${missing[0].id} still needs ${missing[0].needs}`);
  return { answers, findings, leftOut: run.findings.filter(f => !f.registered).map(f => f.id) };
}
