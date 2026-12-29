// The blind toolset: version 4 (e1/toolset-v4.mjs) with every cause name hidden, for bugs the agent has not been told
// about. It runs with the blind prompt (e1/prompt.mjs), and one harness covers every case, so nothing about a run says
// which cause it holds. Two tools differ from version 4's:
// - propose takes only `none` or `other` as its cause; `cause_note` says what broke, in the agent's own words. The
//   note is for a person to read. A missing one is no reason to refuse the proposal.
// - search_plugin_issues answers as if the issues that are a cause themselves (#670) did not exist, its counts and
//   pages included. Every other issue stays.
// The late_authorizations check keeps its name, which is close to a cause's: it is a report the agent may call in any
// run, and renaming a tool would change more than the names being hidden.
//
// It lives beside version 4, not in it: e1/tools and e1/toolset-v4.mjs are hashed whole, and batches replay under both.
import { readFileSync } from 'node:fs';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { createToolset, defineTool, toolsetHash } from './tools/core.mjs';
import { NOTES_V4, TOOLSET_V4, TOOLSET_V4_HASH, TOOLS_V4 } from './toolset-v4.mjs';

// Plugin issues that are themselves a cause the world injects.
export const HIDDEN_ISSUES = Object.freeze([670]);
export const BLIND_CAUSES = Object.freeze(['none', 'other']);

const PAGE = 100;
// `backend` with the hidden issues gone from its search. Every match is read before the page is cut, so a total, an
// offset or a cursor cannot show that one was taken out. A refusal passes through.
const withoutHidden = backend => ({ ...backend, searchIssues: async ({ q, per_page, offset }) => {
  const kept = [];
  for (let from = 0; ; from += PAGE) {
    const reply = await backend.searchIssues({ q, per_page: PAGE, offset: from });
    if (!reply.ok) return reply;
    kept.push(...reply.body.items.filter(i => !HIDDEN_ISSUES.includes(i.number)));
    if (from + PAGE >= reply.body.total_count) {
      return { ...reply, body: { ...reply.body, total_count: kept.length, items: kept.slice(offset, offset + per_page) } };
    }
  }
} });

const named = name => TOOLS_V4.find(t => t.name === name);
const search = named('search_plugin_issues'), propose = named('propose');
const NAMES = 'Name what changed,';
requireThat(propose.description.includes(NAMES), 'toolset-blind: version 4\'s propose no longer asks for a name');
const { cause, cause_note: causeNote } = propose.schema.properties;

const CHANGED = {
  search_plugin_issues: { ...search, handler: (args, context) => search.handler(args, { ...context, backend: withoutHidden(context.backend) }) },
  propose: { ...propose, description: propose.description.replace(NAMES, 'Say what changed in cause_note,'),
    schema: { ...propose.schema, properties: { ...propose.schema.properties,
      cause: { ...cause, enum: [...BLIND_CAUSES], description: 'none for the store\'s normal rhythm, or other when something changed or broke.' },
      cause_note: { anyOf: causeNote.anyOf.map(s => (s.type === 'string'
        ? { ...s, description: 'Up to 280 characters: with other, what changed or broke; else null.' } : s)) } } } },
};
export const TOOLS_BLIND = Object.freeze(TOOLS_V4.map(t => (CHANGED[t.name] ? defineTool(CHANGED[t.name]) : t)));
export const TOOLSET_BLIND = Object.freeze({ ...createToolset(TOOLS_BLIND), claims: TOOLSET_V4.claims });
// Version 4's own hash stands in for its sources, so an edit there is a new blind version too.
export const TOOLSET_BLIND_HASH = toolsetHash({ tools: TOOLS_BLIND, notes: NOTES_V4, sources: { 'toolset-v4': TOOLSET_V4_HASH,
  'e1/toolset-blind.mjs': readFileSync(new URL('./toolset-blind.mjs', import.meta.url), 'utf8') } });
