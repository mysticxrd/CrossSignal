// Ticket 40: the summary shortener (design .scratch/e1-design/39-41-summary-shortener-design.md). dev-2 lost 7 of 48
// runs to malformed_proposal, every one with a summary over its 1,000-character limit: the model cannot count
// characters, and its retries landed 1-24% over again. When a proposal's only problem is that summary, the loop sends
// the summary alone to the run's model with this frozen prompt, and code, not the model, decides whether the reply
// fits: at most the limit, not empty, and no number or record id the original lacked. The model never sees the case,
// so it has nothing to add from; the check is what stops it adding anything anyway.
//
// Everything here is a loop setting (LOOP_SETTINGS.shorten), so the prompt and the rule are in the harness version.
import { requireThat } from '../db/benchmark/contracts.mjs';

// The limit is propose's (e1/tools/propose.mjs LENGTHS; a test pins the two by calling the tool). The request asks
// for 80% of it: the model overshoots what it aims at, so the margin sits in the request and the check stays the limit.
export const SHORTEN = Object.freeze({ field: 'summary', limit: 1000, target: 800, output_tokens: 2048 });

export const SHORTEN_PROMPT = `You shorten one text written for a store's merchant. Reply with the shortened text only: no heading, no quotes, no comment.
- Keep every number, amount, date, time, order id and record id exactly as written.
- Keep what changed, what the records show and what the proposed actions do.
- Add nothing: no new fact, number, id or advice.
- Cut repetition, filler and detail the merchant does not need to approve the actions.`;

// The user message of one try. A try after a rejected one says why, in fixed words with numbers only.
export function shortenMessage(text, { target = SHORTEN.target, last = null } = {}) {
  const again = last === null ? '' : last.added.length > 0
    ? `Your last version added numbers or ids the text does not hold (${last.added.length}). Use only those in the text.\n`
    : `Your last version was ${last.length} characters. It must be at most ${target}.\n`;
  return `${again}Shorten this text to at most ${target} characters, counting spaces:\n\n${text}`;
}

// The request of one try, in the agent's sampling settings but with no tools: a reply is text.
export const shortenRequest = ({ card, text, last = null }) => ({
  model: card.model, temperature: 1, reasoning_effort: 'low', max_completion_tokens: SHORTEN.output_tokens,
  stream: false, n: 1, store: false,
  messages: [{ role: 'system', content: SHORTEN_PROMPT }, { role: 'user', content: shortenMessage(text, { last }) }],
});

// Numbers and record ids, as code compares them: a number's thousands commas dropped, so 1,23,456 is 123456. A store
// reference (propose's REF: order:, issue:, deploy:, ga4:) is a token whole, so deploy:123 is not order:123, and its
// number is one too, so a reply may write order:123 as order 123. A claim's placeholder ({c1}, prompt version 4) is a
// token whole, so its digit never lets a reply add the number 1.
const TOKEN = /\{c[1-9]\d?\}|\b(?:pay|order|rfnd|evt|msg)_[0-9A-Za-z]{14}\b|\b(?:order|issue|deploy):\d+|\bga4:\d{4}-\d{2}-\d{2}|\d[\d,]*(?:\.\d+)?/g;
const STORE_REF = /^(?:order|issue|deploy):(\d+)$/;
export const tokensOf = text => new Set((text.match(TOKEN) ?? []).flatMap(t => {
  const token = t.replace(/,/g, '').replace(/\.$/, ''), ref = STORE_REF.exec(token);
  return ref ? [token, ref[1]] : [token];
}));
export const chars = text => [...text].length;

// Code's verdict on one reply: accepted only when it fits the limit, is not empty and adds no token. `dropped`
// counts the original's tokens the reply left out; a shortening may drop some, and the report shows how many.
export function judgeShortening(original, reply, limit = SHORTEN.limit) {
  const text = typeof reply === 'string' ? reply.trim() : '';
  const before = tokensOf(original), after = tokensOf(text);
  const added = [...after].filter(t => !before.has(t)), dropped = [...before].filter(t => !after.has(t));
  const length = chars(text);
  return { text, length, added, dropped: dropped.length, accepted: length > 0 && length <= limit && added.length === 0 };
}

// True when a propose refusal is a summary over its limit and nothing else: ticket 39's refusal names one field when
// only one rule breaks, and carries `fields` when more do.
export function summaryOnly(envelope) {
  const error = envelope?.error;
  return error?.field === SHORTEN.field && error.description === 'The field is too long' && error.fields === undefined;
}

requireThat(SHORTEN.target < SHORTEN.limit, 'shorten: the target must sit under the limit');
