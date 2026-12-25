# 11: Prepare the first incident's simulator branches

**What to build:** What follows approving or rejecting comes from the simulator carrying out that decision on the recorded incident's store. **Needs the owner's separate word.**

**Blocked by:** 08, 10, and the owner's word

**Status:** ready-for-agent

- [ ] Approve and reject are each run from the same starting store, and the results are reproducible.
- [ ] The reject branch changes nothing in the store.
- [ ] A branch says whether the connection was repaired. `applied` holds only order numbers today, so the format needs a field for it.
- [ ] Each branch belongs to the recording it follows, and a mismatch is refused.
