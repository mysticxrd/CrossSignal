# 02c follow-up: Trace presentation and privacy

**What to build:** Make each message role and each call and result pair easy to follow in the existing explorer.

**Blocked by:** 02c and integration with the active 02e explorer changes

**Status:** ready-for-agent

- [ ] Label system, user, assistant and tool messages consistently. Pair calls with results even when names repeat. Give unknown payloads a readable escaped fallback.
- [ ] Test hostile HTML, remote tracking content and unusual structures with fictional records. No requests to external resources, grade or outlier cues, or pre-submission trace disclosure.
