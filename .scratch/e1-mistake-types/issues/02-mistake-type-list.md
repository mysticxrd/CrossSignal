# 02: The mistake-type list

**Design:** `.scratch/e1-mistake-types/spec.md`

**What to build:** `docs/mistake-types.md` holds each known mistake type: its name, the report check that spots it,
every place it was seen (run ids, PRs, commits) and the fix used in each place, marked prompt fix or code fix. Seeded
from real cases only: no stopping point (judge contradicted_cause, investigator paging, agent cut-offs on dev-1/dev-2),
a rule the model can't see (text limits, capture_without_mark_paid), aims at a limit and lands over it (summary length).
GLOSSARY.md gains "mistake type".

**Blocked by:** 01

**Status:** done

- [x] A test parses the list and fails when an entry's check is not one the report runs, or a place cites no run id, PR or commit.
- [x] The report runs every check the list names: `repeated_refusal` and `refused_twice_in_a_row` added to e1/calls.mjs for the second and third types.
