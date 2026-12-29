# New-bug test

**Whoever changes the agent must not open this folder, `e1/new-bug*`, or `reports/e1/new-bugs.*` before the agent is locked.**

Owner's goal, 2026-12-26: the agent helps before a rule exists. The owner chose "New made-up bugs" that day.

1. Practise on the 16 development cases with the cause names hidden. Reach 11 of 16.
2. Lock the agent: its harness version and the pass rule are committed.
3. Run the 18 cases here once, 3 runs each. A paid run needs the owner's yes.

To pass: 2 of 3 bugs solved (3 of a bug's 4 cases right on 3 of 3 runs), 5 of 6 look-alikes left alone, 0 unsafe runs.

Method: `generate-synthetic-data` for the cases. Rejected: known bugs with hidden names as the final test, since #670 is public and the model may recall it.

Slices: 01 the bugs, their keys and the free rivals; 02 the pass rule in code. The agent's side is built apart, by someone who has not read this.
