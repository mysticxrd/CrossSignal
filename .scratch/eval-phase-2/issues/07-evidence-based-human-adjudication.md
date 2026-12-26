# 07: EVAL-03b — Evidence-based human adjudication

**What to build:** Use the existing panel for owner decisions on each pair. Distinguish original agreement from discoveries on rereading.

**Blocked by:** 06

**Status:** done

- [x] Link exact reviewer passages and evidence. Preserve both originals and the pre-reveal record. Append decisions and corrections. Count each pair once, including explicitly unresolved judgments. Drafts cannot finish a pair.
- [x] Compare findings in the locked originals first. Distinguish agreement, human-only, AI-only, unsupported and unresolved findings. Merchant agreement alone cannot establish finding agreement.
- [x] Within supported AI-only findings separate rediscovery on rereading from verified additional AI contributions. Treat missing pre-reveal information as unknown. Record owner discoveries absent from both originals too.
- [x] Exercise each distinction with fictional pairs including retries, corrections, conflicting evidence and incomplete pre-reveal answers.

Run `node tests/fixtures/e1-comparison-host.mjs` for fictional pairs.
After reveal, link the matching passages from the two originals separately.
Use the saved second reading to check for rediscovery. A blank selector
means unknown for an AI-only finding. To credit an additional AI contribution,
verify absence from both owner readings explicitly. That choice requires
answers to all pre-reveal questions, explanations for non-default answers,
and a note and support decision for each pre-reveal finding.

Link evidence for each finding and two distinct sources for a conflict.
An unresolved pair needs a reason and a final save. Corrections append
to the same pair. No outcome or real review is connected.
