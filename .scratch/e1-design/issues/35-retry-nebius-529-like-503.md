# 35: Retry Nebius 529 like 503

**Design:** `.scratch/e1-design/35-38-fixes-design.md`

**What to build:** HTTP 529 ("System is overloaded") joins 429/500/503/504 as a retried status in `e1/provider.mjs` and `order-recovery/provider.mjs`, with the same bound, backoff and request deadline, and `AGENTS.md`'s retry line says 429/500/503/504/529. Batch 1 voided two runs on 529. No version moves: the provider sits outside the harness version.

**Blocked by:** None - can start immediately

**Status:** done

- [x] A 529 then a 200 ends the E1 send answered; three 529s fail it as for 503, the run void `provider_unavailable` with each attempt's reservation held.
- [x] The order-recovery provider retries a 529 the same way.
- [x] `npm test`, `npm run lint` and `npm run typecheck` pass.
