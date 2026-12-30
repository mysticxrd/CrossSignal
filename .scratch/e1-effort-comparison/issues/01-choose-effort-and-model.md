# 01: A batch can name its effort and model

**What to build:** A live batch can run at high effort or on DeepSeek V4.1 Flash 1214. Both are saved with the batch and used when its logs are replayed. A summary shows how a batch ran without showing how any run did. A four-run probe of each high arm says whether the full batches are safe to pay for.

**Blocked by:** None

**Status:** done

- [x] `--model` and `--effort` default to today's model at low; both are printed and pinned.
- [x] A high batch asks for high in every investigator request and low in every shortener request, and replays reproduced.
- [x] A replay at another effort does not match, and a start at another effort or model is refused.
- [x] A batch pinned before this change matches a low start only. dev-1, dev-2 and the fixtures replay as before.
- [x] The harness versions do not change.
- [x] The operational summary names no run status and no case.
- [x] The probe's stopping rules and the decision rule are in the experiment log before any run.
