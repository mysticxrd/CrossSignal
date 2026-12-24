# Evaluation skills

The owner types `$evals-start` or `/evals-start`; on eval work, agents reach
the same files by path from AGENTS.md, design and pr. The skills stay switched
off for automatic invocation. These instructions guide agents. They do not
enforce access control, reviewer isolation or runtime behavior. Verify actual
protections separately.

CrossSignal adapted [Shreya Shankar and Hamel Husain's evals-skills](https://github.com/ai-evals-course/evals-skills/tree/80d5f7b0127c7572ed9e9339937adbfd7240ffeb)
under [Apache 2.0](LICENSE). [sources.json](sources.json) records upstream
plugin version, Git commit, SHA-256 of original Git blobs and local revision
per method. Each name maps to `skills/<name>/SKILL.md`. The discovery loop
also informed boundaries.md. We retained audit and code-check methods,
made routing advisory, replaced live annotation with blind review, reused
the explorer and limited generation to simulator planning. Wrappers are local.

During the weekly /retro, propose changes in a focused workflow PR.
After owner approval, inspect the candidate commit in a separate checkout.
Compare each source, linked reference, license and attribution with the pin.
Hash original bytes (e.g. Git Bash `git show "$commit:$path" | sha256sum`).
Manually port only approved changes. Never run upstream installers or update
skills-lock.json for adaptations. Refresh sources.json, bump affected local
revisions (all six for shared rules), review the manifest digest in the test
and rerun the offline suite, lint and typecheck. Owner merges.
