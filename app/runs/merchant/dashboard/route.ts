import first from "../../../../merchant-demo/incidents/paid-but-pending-recorded.json" with { type: "json" };
import second from "../../../../merchant-demo/incidents/no-change-recorded.json" with { type: "json" };
import { readIncident } from "../../../../merchant-demo/incident.mjs";
import { dashboardHtml } from "../../../../merchant-demo/dashboard.mjs";

// Both stores on one page. It stands beside the pages it will replace (../route.ts and ../second/route.ts), which do not
// link to it, until it can do all that they do (.scratch/merchant-dashboard/).
export function GET() {
  return new Response(dashboardHtml([readIncident(first), readIncident(second)]), { headers: { "content-type": "text/html; charset=utf-8" } });
}
