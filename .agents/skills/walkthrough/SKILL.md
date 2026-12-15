---
name: walkthrough
description: "Teach a CrossSignal build on one artifact page: recap, plain words, how it works, and the engineering principle it applies. Four principle questions, prepared before the lesson, wait until the owner asks (two rounds at most). Use on the last slice of a product task, after /pr and before merging, or when the owner types /walkthrough."
---

Read and follow `.claude/skills/walkthrough/SKILL.md` in this repository.
Use the text after `$walkthrough` or `/walkthrough` as its arguments in place of
`$ARGUMENTS`. Ignore Claude-only frontmatter; invocation policy is in
`agents/openai.yaml` here. Follow `AGENTS.md` for nested skill calls and overrides.
Resolve relative references from the shared skill's folder, not this wrapper.
