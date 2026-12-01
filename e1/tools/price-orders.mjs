// Ticket 11b: price_orders (section 3 decision 7, spec F9). A mid-run preview of what `propose` would price: the same
// effects list, refused by the same rules, priced by the same functions (pricing.mjs), so a preview and the proposal
// made from it cannot differ on any order. It changes nothing. It answers totals only: no kind of action, so the
// model cannot probe which sets of effects the grader calls mixed, and no per-order split, so targeting every order
// once cannot hand over the recoverable set that reading the records should find.
import { defineTool, ist, note, ok } from './core.mjs';
import { orderStates, priceEffects } from './pricing.mjs';
import { EFFECTS, deployError, effectFields, effectsError, missingOrder } from './propose.mjs';

export const PRICE_TOOLS = Object.freeze([
  defineTool({
    name: 'price_orders',
    description: 'Preview the rupees a proposal with these effects would bring in, priced by code from the targeted orders as they stand now, exactly as propose prices them. Answers totals only. Changes nothing and does not end the run.',
    authored: true,
    schema: { type: 'object', properties: { effects: EFFECTS }, required: ['effects'], additionalProperties: false },
    handler: async ({ effects }, { backend, now }) => {
      const refused = effectsError(effects, 'price_orders');
      if (refused) return refused;
      const states = await orderStates(backend, effects.flatMap(e => e.order_ids));
      const missing = missingOrder(effectFields(effects), now, states) ?? await deployError(effects, backend, now);
      if (missing) return missing;
      const { recoverable_orders, recoverable_paise } = priceEffects(effects, states);
      return ok({ recoverable: { orders: recoverable_orders.length, inr: recoverable_paise / 100 },
        targeted_orders: new Set(effects.flatMap(e => e.order_ids)).size }, note('priced', { now: ist(now) }));
    },
  }),
]);
