# 15b: Provider trouble voids the run, and backoff stays off the agent's clock

**Slice of:** 15: The agent loop ends in every status

**What to build:** The loop turns a send's failure into its void status and closes the log, citing the attempts: retries spent or a 180 s timeout (`provider_unavailable`), the ceiling (`spend_ceiling_reached`), a different model id or build (`model_version_changed`), a busy or broken ledger (`ledger_unavailable`, nothing sent) and usage past the reservation (`reservation_bound_broken`). Every attempt is logged with its backoff. Two clocks (spec F6): agent time counts model and tool time only, and 15 minutes of it fails the run as `run_timeout`; 30 minutes of total wall time voids it as `provider_unavailable`. The proposal is also forced when the money left in the run's $0.50 cap is below the next send's reservation plus one forced proposal's.

**Blocked by:** 15a: The loop ends in `proposed` or a fail status

**Status:** ready-for-agent

- [ ] Stub runs end in `run_timeout` and every void status, and each closed log passes `cardinality`.
- [ ] A run slowed only by 429 backoff is void, not `run_timeout`.
- [ ] The proposal is forced when the run's money left is short.
- [ ] `npm test` and `npm run lint` pass.
