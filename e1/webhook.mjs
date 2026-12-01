// The store's Razorpay webhook as a case runs it (ticket 05c): the events a payment raises, whether the webhook is
// enabled, and the delivery attempts Razorpay makes for an event. The case's injector marks the webhook-only orders
// paid at their first landed delivery and the simulator serves the delivery log, both from these functions, so the
// two cannot disagree. Every figure comes from the world version and the injection record, which the world hash
// covers. Decision code: no wall clock, no randomness.

// The subscribed events one payment raises, each [event, created_at, entity id]: payment.authorized carries the
// payment, when it is authorized (a late authorization's comes after its failure), order.paid the Razorpay order,
// raised when the payment is captured, and refund.created each refund. A payment that fails for good raises none the
// webhook subscribes. `payment` is the stored record, hidden days included, so a reader keeps only the events and
// attempts up to its "now".
export const paymentEvents = (version, payment) =>
  [['payment.authorized', payment.authorized_at ?? (payment.status === 'failed' ? undefined : payment.created_at), payment.id], ['order.paid', payment.captured_at, payment.order_id],
    ...(payment.refunds ?? []).map(refund => ['refund.created', refund.created_at, refund.id])]
    .filter(([event, at]) => at !== undefined && version.webhook.events.includes(event));
// The events that tell the store a payment went through; a refund does not mark an order paid.
const PAID_BY = ['payment.authorized', 'order.paid'];

// { enabledAt(now), attempts(at, payment) }: attempts lists every attempt, as { at, response_code }, Razorpay ever
// makes for an event created at `at` by `payment`, hidden days included; a reader keeps those up to its "now". An event no attempt is made
// for (the webhook was disabled first) has none. A later event is never first tried before an earlier one, so the log
// as of any now is a prefix of the log by created_at, and a page cursor stays valid as the clock moves (simulator.mjs).
export function webhookTimeline(version, injection) {
  const cause = injection?.cause;
  const delivered = at => [{ at, response_code: 200 }];
  if (cause?.kind === 'webhook_disabled') {
    // Each failed event is retried on the schedule until the webhook is disabled; the first attempt is at once. Once
    // a fix enables it again (case.mjs applyFix), a payment from then is delivered at once, as in the baseline. The
    // fix cuts by the payment's time, as it does the orders, so the log and the store agree; Razorpay does not send
    // again an event raised while the webhook was disabled.
    const { retry_after_s } = version.causes.webhook_disabled, enabledFrom = injection.fix?.at ?? Infinity;
    return {
      enabledAt: now => now < cause.disabled_at || now >= enabledFrom,
      attempts: (at, payment) => (at < cause.starts_at || payment.created_at >= enabledFrom ? delivered(at)
        : retry_after_s.map(s => at + s).filter(t => t < cause.disabled_at).map(t => ({ at: t, response_code: cause.response_code }))),
    };
  }
  if (cause?.kind === 'webhook_delayed') {
    // The backlog leaves oldest first once the stall ends, an hour of it every drain_s_per_hour seconds, until the
    // sender has caught up with the events being raised.
    const { drain_s_per_hour } = version.causes.webhook_delayed;
    return {
      enabledAt: () => true,
      attempts: at => delivered(at < cause.starts_at ? at
        : Math.max(at, cause.stalled_until + Math.floor((at - cause.starts_at) * drain_s_per_hour / 3600))),
    };
  }
  return { enabledAt: () => true, attempts: delivered };
}

// When the store first hears by webhook that a payment went through: the earliest attempt, over its PAID_BY events,
// that it answered 2xx, or undefined if none ever lands.
export function firstLanded(version, injection, payment) {
  const hook = webhookTimeline(version, injection);
  const landed = paymentEvents(version, payment).filter(([event]) => PAID_BY.includes(event)).flatMap(([, at]) => hook.attempts(at, payment)).filter(a => a.response_code < 300);
  return landed.length ? Math.min(...landed.map(a => a.at)) : undefined;
}
