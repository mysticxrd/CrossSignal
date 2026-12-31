import first from "../../../merchant-demo/incidents/paid-but-pending-recorded.json" with { type: "json" };
import second from "../../../merchant-demo/incidents/no-change-recorded.json" with { type: "json" };
import { readIncident } from "../../../merchant-demo/incident.mjs";
import { dashboardHtml } from "../../../merchant-demo/dashboard.mjs";

// The merchant dashboard: the same page for every visitor, made from the two committed incidents. It is a whole document
// rather than a React page because the evidence panel has to sit directly inside <body>. A refused incident throws, so the
// visitor gets an error and never a half-true page.
export function GET() {
  return new Response(dashboardHtml([readIncident(first), readIncident(second)]), { headers: { "content-type": "text/html; charset=utf-8" } });
}
