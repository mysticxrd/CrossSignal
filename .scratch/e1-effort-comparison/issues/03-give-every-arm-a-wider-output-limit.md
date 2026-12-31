# 03: Give every arm a wider output limit

**What to build:** A live batch can run with 32,768 output tokens a reply instead of 8,192, so high effort is not cut off while it reasons. The limit is saved with the batch and used when its logs are replayed.

**Blocked by:** 01

**Status:** done

- [x] `--output-limit 8192|32768` defaults to 8,192; it is printed, pinned and shown by `--estimate`.
- [x] A wide batch asks for 32,768 tokens in every investigator request and allows 270 s a send; the shortener keeps 2,048.
- [x] The wide limit is its own harness version. The versions at 8,192 do not change, and dev-1, dev-2 and the fixtures replay as before.
- [x] A start under the other limit is refused, and a replay under it never reads as reproduced.
- [x] The discovery viewer rebuilds requests sent under the wide limit.
- [x] The probe stops on more than one reply cut off or send timed out, and the rule is in the experiment log before any new run.
