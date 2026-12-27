import first from "../../../../merchant-demo/incidents/paid-but-pending-recorded.json" with { type: "json" };
import incident from "../../../../merchant-demo/incidents/no-change-recorded.json" with { type: "json" };
import { readIncident } from "../../../../merchant-demo/incident.mjs";
import { demoHtml } from "../../../../merchant-demo/page.mjs";

// The merchant demo's second incident, offered when the first is finished. Made the same way (../route.ts).
// It ends with what the two show together, so it reads the first one's figures too.
export function GET() {
  return new Response(demoHtml(readIncident(incident), { before: { incident: readIncident(first), href: "/runs/merchant" } }), { headers: { "content-type": "text/html; charset=utf-8" } });
}
