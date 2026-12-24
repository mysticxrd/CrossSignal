# 11: Prepare validated simulator branches

**What to build:** Each decision's consequences come from the simulator executing that decision on the recorded incident's store. **Needs the owner's separate word.**

**Blocked by:** 10, and the owner's word

**Status:** ready-for-agent

- [ ] Approve, reject and monitor are each run from the same starting store, and the results are reproducible.
- [ ] The reject branch changes nothing in the store.
- [ ] Each branch belongs to the recording it follows, and a mismatch is refused.
