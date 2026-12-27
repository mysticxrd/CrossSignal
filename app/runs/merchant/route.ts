import incident from "../../../merchant-demo/incidents/paid-but-pending-recorded.json" with { type: "json" };
import { readIncident } from "../../../merchant-demo/incident.mjs";
import { demoHtml } from "../../../merchant-demo/page.mjs";

// The merchant demo: the same page for every visitor, made from one committed incident. It is a whole document rather
// than a React page because the evidence panel has to sit directly inside <body>. A refused incident throws, so the
// visitor gets an error and never a half-true page. Its last screen offers the second incident (second/route.ts).
export function GET() {
  return new Response(demoHtml(readIncident(incident), { next: "/runs/merchant/second" }), { headers: { "content-type": "text/html; charset=utf-8" } });
}
