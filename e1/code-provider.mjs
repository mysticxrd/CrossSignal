// Ticket 13: a code provider. It answers the agent loop's sends in Nebius's shape, but the turns come from a code
// policy, not a model, so the checklist baseline and the floors run through the same loop, tools, caps and run log
// as the agent and are graded by the same grader. Nothing leaves the process and nothing is spent: the price card
// prices every token at zero, names the policy as its model, and the provider reports one prompt token and no
// output per send, the least the loop's usage check takes.
//
// A policy is an async generator function given the trigger. Each value it yields is one turn: a list of
// [tool, args] calls. What the yield returns is that turn's results, one parsed envelope per call, in order; a call
// the loop refused comes back as the loop's refusal, `{ error, note }`, with no `result`. A policy ends by yielding a
// turn that is a lone propose call; if the loop asks again after it (propose refused the arguments), the provider
// repeats that turn, as a model that cannot do better would, so the loop ends the run malformed_proposal. Once the
// loop has said no calls are left, the provider answers each later turn that reads with that same refusal itself,
// without a send, until the policy proposes: the loop allows one more send at the cap, and a read spends it.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { LOOP_NOTES } from './loop.mjs';

// The price card of a code policy: no provider, no price. runLoop reserves and settles against it, at zero.
export const codeCard = name => Object.freeze({ id: `code-${name}`, provider: 'code', model: `crosssignal/${name}`, contextTokens: null,
  usdPerMillion: Object.freeze({ input: 0, cachedInput: 0, output: 0 }) });
// runLoop hands its key to the provider; a code provider reads none, so this placeholder only fits the key's shape.
export const CODE_KEY = 'code-provider-reads-no-key';

export function codeProvider(card, policy) {
  let run = null, turn = 0, last = null, capped = null;
  const fetchImpl = async (url, init) => {
    requireThat(url.endsWith('/chat/completions'), `code provider: unexpected request to ${url}`);
    const { messages } = JSON.parse(init.body);
    let step;
    if (run === null) {
      run = policy(JSON.parse(messages[1].content));
      step = await run.next();
    } else {
      // The results of the last turn: the tool messages after the last assistant message, in call order.
      const from = messages.findLastIndex(m => m.role === 'assistant');
      const results = messages.slice(from + 1).filter(m => m.role === 'tool').map(m => JSON.parse(m.content));
      capped ??= results.find(r => r.note === LOOP_NOTES.cap) ?? null;
      step = await run.next(results);
      while (capped && !step.done && !step.value.some(([name]) => name === 'propose')) step = await run.next(step.value.map(() => capped));
    }
    requireThat(!step.done || last !== null, 'code provider: the policy ended without a turn');
    if (!step.done) last = step.value;
    turn += 1;
    const toolCalls = last.map(([name, args], i) => ({ id: `call_${turn}_${i}`, type: 'function',
      function: { name, arguments: JSON.stringify(args) } }));
    return new Response(JSON.stringify({
      id: `code-${turn}`, model: card.model,
      usage: { prompt_tokens: 1, completion_tokens: 0, total_tokens: 1, prompt_tokens_details: { cached_tokens: 0 },
        completion_tokens_details: { reasoning_tokens: 0 } },
      choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: toolCalls } }],
    }), { status: 200 });
  };
  return { fetchImpl };
}
