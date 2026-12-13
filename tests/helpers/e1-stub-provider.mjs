// A stub Nebius for the agent loop (ticket 15): it scripts the model's turns, one per request, and records every
// request body. No request leaves the process, so no key is real and nothing is spent. A turn is
// { calls: [[name, args], ...], content } (args a JSON value, or a raw string to send as it is) or { http, retryAfter }
// for a provider error. Usage is a third of the request's bytes, which the reservation's byte bound always covers,
// unless the turn sets `inflate`, a factor on the prompt tokens that can break the bound. A turn may set `finish`,
// `completion` and `reasoning` to answer as a model cut at its output cap does (e1-mistake-types ticket 03).
export function stubProvider(card, turns) {
  const requests = [];
  let next = 0;
  const fetchImpl = async (url, init) => {
    if (!url.endsWith('/chat/completions')) throw new Error(`stub: unexpected request to ${url}`);
    requests.push(JSON.parse(init.body));
    const turn = turns[next++];
    if (!turn) throw new Error(`stub: no turn scripted for request ${next}`);
    if (turn.http) {
      return new Response(JSON.stringify({ error: { message: `stub ${turn.http}` } }),
        { status: turn.http, headers: turn.retryAfter === undefined ? {} : { 'retry-after': String(turn.retryAfter) } });
    }
    const toolCalls = (turn.calls ?? []).map(([name, args], i) => ({ id: `call_${next}_${i}`, type: 'function',
      function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } }));
    const prompt = Math.ceil(Buffer.byteLength(init.body) / 3) * (turn.inflate ?? 1);
    return new Response(JSON.stringify({
      id: `stub-${next}`, model: turn.model ?? card.model,
      usage: { prompt_tokens: prompt, completion_tokens: turn.completion ?? 40, total_tokens: prompt + (turn.completion ?? 40),
        prompt_tokens_details: { cached_tokens: 0 }, completion_tokens_details: { reasoning_tokens: turn.reasoning ?? 10 } },
      choices: [{ finish_reason: turn.finish ?? (toolCalls.length > 0 ? 'tool_calls' : 'stop'), message: { role: 'assistant',
        content: turn.content ?? null, reasoning: `stub reasoning ${next}`, ...(toolCalls.length > 0 && { tool_calls: toolCalls }) } }],
    }), { status: 200 });
  };
  return { fetchImpl, requests, unused: () => turns.length - next };
}
