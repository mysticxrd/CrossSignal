import incident from "../../../../merchant-demo/incidents/no-change-recorded.json" with { type: "json" };
import { readIncident } from "../../../../merchant-demo/incident.mjs";
import { demoHtml } from "../../../../merchant-demo/page.mjs";

// The merchant demo's second incident, offered when the first is finished. Made the same way (../route.ts).
export function GET() {
  return new Response(demoHtml(readIncident(incident)), { headers: { "content-type": "text/html; charset=utf-8" } });
}
