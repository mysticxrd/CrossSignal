import first from "../../../../merchant-demo/incidents/paid-but-pending-recorded.json" with { type: "json" };
import second from "../../../../merchant-demo/incidents/no-change-recorded.json" with { type: "json" };
import { readIncident } from "../../../../merchant-demo/incident.mjs";
import { dashboardHtml } from "../../../../merchant-demo/dashboard.mjs";

// The same page (../route.ts), opened on the second store, for a link that goes straight to it.
export function GET() {
  return new Response(dashboardHtml([readIncident(first), readIncident(second)], 1), { headers: { "content-type": "text/html; charset=utf-8" } });
}
