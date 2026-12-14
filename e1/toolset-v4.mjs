// Ticket 45C2 (.scratch/e1-design/45c-45f-figure-claims-design.md): toolset version 4, the one prompt version 4 runs
// with. It is version 3 (e1/tools, frozen with prompt version 3 so the batches before it still replay) with propose
// taking claims: each figure of the summary is a placeholder such as {c1}, and a claim says where code reads that
// figure, never the figure. It lives outside e1/tools because version 3's hash covers every byte there.
//
// A claim's content is never a reason to refuse the proposal: code resolves each claim against the results the run
// was shown (e1/claims.mjs) after the proposal is made, and the loop records the claims as resolved, a reason beside
// each one that failed. Only a placeholder that names no claim refuses, since nothing could ever stand in for it.
import { readFileSync } from 'node:fs';
import { MEASURES, OPERATIONS, PERIODS, UNITS, resolveClaims } from './claims.mjs';
import { NOTES, RESULT_BYTE_CAP, WINDOW, badRequest, createToolset, defineTool, fail, resultBytes, toolsetHash } from './tools/core.mjs';
import { TOOLS, TOOL_SOURCES } from './tools/index.mjs';
import { proposeProblems } from './tools/propose.mjs';

const object = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const nullable = schema => ({ anyOf: [schema, { type: 'null' }] });
const pairs = description => ({ type: 'array', maxItems: 6, description,
  items: object({ key: { type: 'string', description: 'A key the report\'s rows hold.' }, value: { type: 'string', description: 'The one value it must have.' } }) });

export const MAX_CLAIMS = 10;
// The ids as an enum, not a pattern: a pattern's refusal tells the model to copy an id from a result, and these are
// its own names for its placeholders.
const CLAIM_IDS = Array.from({ length: MAX_CLAIMS }, (_, i) => `c${i + 1}`);
// Strict mode takes enums, so a claim's names come from fixed lists; whether its rows, period and sum exist is the
// resolver's to say.
const CLAIMS = { type: 'array', maxItems: MAX_CLAIMS, description: `Up to ${MAX_CLAIMS}: one for each placeholder in summary, saying where its figure comes from. No claim holds a number; code works it out and writes the whole statement.`,
  items: object({
    id: { type: 'string', enum: CLAIM_IDS, description: `c1 to c${MAX_CLAIMS}; summary holds it as {c1}.` },
    source: { ...object({ tool: { type: 'string', enum: Object.keys(UNITS) }, from: WINDOW.from, to: WINDOW.to }),
      description: 'The report the figure comes from: a check this run called, with from and to exactly as it was called.' },
    filters: pairs('The rows to keep, each a row key and its value; [] keeps every row. store_revenue counts each order twice, as placed and as paid, so a store_revenue claim keeps orders to one of them.'),
    measure: { type: 'string', enum: [...MEASURES], description: 'The row measure to sum: inr is rupees, the others are counts.' },
    unit: { type: 'string', enum: [...new Set([...Object.values(UNITS), 'rupees'])], description: 'rupees for inr, else what the report counts: orders, payments or deliveries.' },
    period: { type: 'string', enum: [...PERIODS], description: 'The report\'s window, or its week_before.' },
    operation: { type: 'string', enum: [...OPERATIONS], description: 'value: the measure summed; change: the window against week_before, in percent; share: the kept rows as a percent of whole.' },
    whole: nullable(pairs('For a share, the wider rows: some of the filters, not all; else null.')),
    precision: { type: 'integer', minimum: 0, maximum: 2, description: 'Decimals to show, 0 to 2; a count is 0.' },
  }) };

// Version 4's own notes, beside version 3's, which its hash covers too.
export const NOTES_V4 = Object.freeze({ ...NOTES,
  claim_missing: 'summary holds the placeholder {placeholder}, and no claim has that id. Call {tool} again with a claim for each placeholder.' });
const note = (key, vars) => NOTES_V4[key].replace(/\{(\w+)\}/g, (_, slot) => String(vars[slot]));

// Each placeholder in `summary` that names no claim, as its own refusal, in the order they first appear.
export function placeholderProblems(summary, claims) {
  const ids = new Set(claims.map(c => c.id)), missing = new Set();
  for (const [placeholder, id] of summary.matchAll(/\{(c[1-9][0-9]?)\}/g)) if (!ids.has(id)) missing.add(placeholder);
  return [...missing].map(placeholder => fail(badRequest('A placeholder names no claim', 'summary'), note('claim_missing', { placeholder, tool: 'propose' })));
}

// One refusal for every broken rule, as version 3's propose gives it (e1/tools/propose.mjs ruleError, which is not
// exported and cannot be, since an edit there moves version 3's hash): one rule alone, or a count and as many as fit.
function refusalOf(problems) {
  if (problems.length <= 1) return problems[0] ?? null;
  const count = problems.length, error = badRequest(`The proposal breaks ${count} rules`, problems[0].error.field);
  for (let shown = count; ; shown -= 1) {
    const head = shown === count ? note('propose_rules', { count, tool: 'propose' }) : note('propose_rules_cut', { count, shown, tool: 'propose' });
    const kept = problems.slice(0, shown);
    const envelope = fail({ ...error, fields: kept.map(p => p.error.field) }, [head, ...kept.map(p => p.note)].join(' '));
    if (shown === 1 || resultBytes(envelope) <= RESULT_BYTE_CAP) return envelope;
  }
}

const v3 = TOOLS.find(t => t.name === 'propose');
export const PROPOSE_V4 = defineTool({
  name: 'propose',
  description: `${v3.description} Write each statement of a figure in summary as a placeholder such as {c1}, standing for the whole statement, and give a claim for it in claims; code works out the figure from the report the claim names and writes the statement: the measure, its hours, and its amount, share or change with its direction.`,
  authored: true,
  schema: object({ ...v3.schema.properties, claims: CLAIMS }),
  // Version 3's rules and handler, then the placeholders: a proposal breaking both is refused once for all of them.
  handler: async ({ claims, ...args }, context) => {
    const missing = placeholderProblems(args.summary, claims);
    if (missing.length === 0) return v3.handler(args, context);
    return refusalOf([...proposeProblems(args, context.now), ...missing]);
  },
});

// A claim as propose takes it, row filters as [{ key, value }] since strict mode has no open maps, in the resolver's
// shape. A key named twice stays a list, which the resolver refuses as filters that do not map a key to one value.
const mapOf = list => (new Set(list.map(p => p.key)).size === list.length ? Object.fromEntries(list.map(p => [p.key, p.value])) : list);
export const resolveProposalClaims = (claims, results) => resolveClaims(claims.map(c => ({ ...c, filters: mapOf(c.filters),
  whole: c.whole === null ? null : mapOf(c.whole) })), results);

export const TOOLS_V4 = Object.freeze(TOOLS.map(t => (t.name === 'propose' ? PROPOSE_V4 : t)));
// `claims` marks a toolset whose proposals carry claims: the loop resolves them against the results it showed.
export const TOOLSET_V4 = Object.freeze({ ...createToolset(TOOLS_V4), claims: resolveProposalClaims });
// Version 3's modules and this one's: the resolver and the renderer (ticket 45D) are in it, since the claims and the
// rendered proposal they make are part of the run log.
const own = ['e1/toolset-v4.mjs', 'e1/claims.mjs', 'e1/render.mjs', 'e1/figures.mjs', 'e1/shorten.mjs'].map(path => [path, readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')]);
export const TOOLSET_V4_HASH = toolsetHash({ tools: TOOLS_V4, notes: NOTES_V4, sources: { ...TOOL_SOURCES, ...Object.fromEntries(own) } });
