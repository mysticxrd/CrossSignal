# 07: EVAL-03b — Evidence-based human adjudication

**What to build:** Use the existing panel for owner decisions on each pair. Distinguish original agreement from findings only one review held.

**Blocked by:** 06

**Status:** done

- [x] Link exact reviewer passages and evidence. Preserve both originals and the reveal. Append decisions and corrections. Count each pair once, including explicitly unresolved judgments. Drafts cannot finish a pair.
- [x] Compare findings in the locked originals only. Distinguish agreement, human-only, AI-only, unsupported and unresolved findings. Merchant agreement alone cannot establish finding agreement.
- [x] Credit a supported AI-only finding as missing from the owner's locked first review, and nothing more. Record owner discoveries absent from both originals too.
- [x] Exercise each distinction with fictional pairs including retries, corrections and conflicting evidence.

Run `node tests/fixtures/e1-comparison-host.mjs` for fictional pairs.
After reveal, link the matching passages from the two originals separately.
The credit follows from those links and the evidence decision.

Link evidence for each finding and two distinct sources for a conflict.
An unresolved pair needs a reason and a final save. Corrections append
to the same pair. No outcome or real review is connected.
