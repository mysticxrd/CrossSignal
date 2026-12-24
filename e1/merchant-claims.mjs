// Server only. Lists what a reader can select in a proposal, and labels each by how it was made, never by what it
// cites: an explanation stays inferred however many records stand beside it. Explanations are named, not quoted: the
// agent's prose can hold a person's name that no mask knows, and the page the reader came from already shows it.
import { canonicalJson } from './canonical.mjs';
import { maskedFields } from './discovery-card.mjs';
import { maskString } from './export.mjs';
import { whyNot, workingOf } from './merchant-figures.mjs';
import { CAUSE } from './notices.mjs';
import { renderProposal } from './render.mjs';
import { REF } from './tools/propose.mjs';
import { resolveProposalClaims } from './toolset-v4.mjs';

const MENTION = new RegExp(`(?<![0-9A-Za-z_:])(?:${REF.slice(1, -1)})(?![0-9A-Za-z_])`, 'gi');
const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const unique = list => [...new Set(list)];

// The proposal's texts as [where, text]: summary, cause_note, side_finding:1 and on.
const passages = ({ summary, cause_note, side_findings }) => [['summary', summary], ['cause_note', cause_note],
  ...side_findings.map((s, i) => [`side_finding:${i + 1}`, s.summary])].filter(([, text]) => text !== null);

// A number standing on its own: not part of a phone number or an email, and not the number in a record's ID.
function standsAlone(text, { at, text: { length } }) {
  const before = text.slice(0, at), after = text.slice(at + length);
  return maskString(text) === maskString(before) + text.slice(at, at + length) + maskString(after) && !/\b(order|issue|deploy):$/i.test(before);
}

// Every figure worked out again from the results the run was shown. A log that disagrees throws, which withholds.
function figures(proposal, shown, prefix) {
  const final = proposal.arguments, { claims = [] } = final, logged = proposal.rendering;
  const resolved = resolveProposalClaims(claims, shown);
  const typed = { ...final, claims, ...(logged && { summary: logged.texts.summary, cause_note: logged.texts.cause_note,
    side_findings: final.side_findings.map((s, i) => ({ ...s, summary: logged.texts.side_findings[i] })) }) };
  const { proposal: made, rendering } = renderProposal(typed, resolved);
  // The renderer's version moves with any edit to its file, so only what it wrote is compared.
  if (!same(resolved, proposal.claims ?? [])
    || (logged && !(same({ ...rendering, version: logged.version }, logged) && same(made, { ...final, claims })))) throw Error('Changed figure');

  const texts = passages(typed);
  // Checked whole: once a number is split into figures, no check on the pieces can recognise it.
  if (!maskedFields(texts, prefix)) throw Error('Unsafe text');
  const where = f => f.where.replace(/^side_findings\[(\d+)\]$/, (_, n) => `side_finding:${Number(n) + 1}`);
  const typedFigures = rendering.unbacked.map(f => ({ ...f, where: where(f) })).filter(f => standsAlone(new Map(texts).get(f.where), f));
  const holding = id => texts.filter(([, text]) => text.includes(`{${id}}`)).map(([where]) => where);
  const phrases = [...rendering.phrases.filter(p => !rendering.unused.includes(p.id)), ...rendering.unknown.map(id => ({ id, text: null }))];
  return [...phrases.map(({ id, text }) => {
    // An id used twice: a claim that is wrong in itself never hides the reason of one a report could have answered.
    const good = resolved.findIndex(r => r.ok && r.id === id), tries = claims.flatMap((c, i) => c.id === id ? [i] : []);
    const at = good < 0 ? tries.find(i => whyNot(claims[i], resolved[i]) !== 'not_usable') ?? tries[0] ?? -1 : good;
    const working = at < 0 ? null : workingOf(claims[at], resolved[at], shown), within = holding(id);
    return good < 0 ? { id, kind: 'figure', label: 'unknown', text: null, report: working && claims[at].source.tool, why: whyNot(claims[at], resolved[at]), working, within }
      : { id, kind: 'figure', label: 'calculated', text, report: claims[at].source.tool, why: null, working, within };
  }), ...typedFigures.map((f, i) => ({ id: `typed:${i + 1}`, kind: 'figure', label: 'unchecked', text: f.text, report: null, why: null, working: null, within: [f.where] }))];
}

// Records the texts name, each with where. An ID written any other way ("#41") could be an order or an issue.
function mentions(final) {
  const found = passages(final).flatMap(([where, text]) => [...text.matchAll(MENTION)].map(([ref]) => (
    { ref: ref.replace(/^\w+?(?=[:_])/, kind => kind.toLowerCase()), where })));
  return unique(found.map(m => m.ref)).map(ref => ({ ref, within: unique(found.filter(m => m.ref === ref).map(m => m.where)) }));
}

// [{ id, kind, label, within }] and by kind: a record's { ref, cited, state, records, named_by }; a figure's { text,
// report, why, working, context }; an explanation's { text, context }. `context` holds places in `citations`: cited for the whole
// investigation or the side finding the claim sits in, and never evidence for this claim in particular.
export function proposalClaims(proposal, shown, prefix, { citations, locate }) {
  const final = proposal.arguments, named = mentions(final);
  const context = within => {
    const sides = new Set(within.map(where => where.startsWith('side_finding:') ? Number(where.slice(13)) - 1 : null));
    return citations.flatMap((c, i) => sides.has(c.side_finding) ? [i] : []);
  };
  const explanation = (id, text = null) => ({ id, kind: 'explanation', label: 'inferred', text, within: [id], context: context([id]) });
  const cited = new Set(citations.map(c => c.ref));
  return [
    explanation('cause', CAUSE[final.cause] ?? (final.cause === 'none' ? 'nothing changed' : 'unclear')),
    ...passages(final).map(([where]) => explanation(where)),
    ...figures(proposal, shown, prefix).map(f => ({ ...f, context: context(f.within) })),
    ...unique([...cited, ...named.map(m => m.ref)]).map(ref => {
      const at = locate(ref);
      return { id: `record:${ref}`, kind: 'record', label: ['found', 'no_payments'].includes(at.state) ? 'recorded' : 'unknown', ref,
        cited: cited.has(ref), within: named.find(m => m.ref === ref)?.within ?? [], ...at };
    }),
  ];
}
