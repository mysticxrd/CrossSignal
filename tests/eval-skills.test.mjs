import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const root = ".claude/skills/evals-start";
const read = path => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
const digest = text => createHash("sha256").update(text).digest("hex");
const manifest = read(`${root}/sources.json`);
const { adaptations, sha256 } = JSON.parse(manifest);
const rules = read(`${root}/boundaries.md`);
const flat = text => text.replace(/\s+/g, " ");

test("reviewed source pin, reference and Apache license", () => {
  assert.equal(digest(manifest), "ccf457bddb0ceacb94b4a0e018a01b7e8da4a64d8ac5a9ca65d1f7611482191b");
  assert.equal(digest(read(`${root}/LICENSE`)), sha256.LICENSE);
  assert.ok(sha256["skills/error-discovery/review-loop.md"]);
  assert.equal(Object.keys(adaptations).length, 6);
});

test("each explicit entry reaches one shared method and its boundaries", () => {
  const router = read(`${root}/SKILL.md`);
  for (const name of Object.keys(adaptations)) {
    const path = `skills/${name}/SKILL.md`;
    const method = read(`.claude/${path}`);
    const wrapper = read(`.agents/${path}`);
    const policy = read(`.agents/skills/${name}/agents/openai.yaml`);
    assert.ok(sha256[path] && router.includes(name));
    for (const entry of [method, wrapper]) assert.ok(entry.startsWith(`---\nname: ${name}\n`));
    assert.match(method.split("---")[1], /^disable-model-invocation: true$/m);
    assert.ok(method.includes("../evals-start/boundaries.md"));
    assert.ok(method.includes("Modified by CrossSignal"));
    assert.equal(wrapper.split("`")[1], `.claude/${path}`);
    assert.ok(policy.endsWith("\npolicy:\n  allow_implicit_invocation: false\n"));
    assert.ok(policy.includes(`Use $${name} `));
  }
  for (const dir of [".agents/skills", ".claude/skills"]) {
    for (const name of ["write-judge-prompt", "validate-evaluator", "evaluate-rag"]) {
      assert.ok(!readdirSync(dir).includes(name));
    }
  }
});

test("fictional review states have exactly one documented action", () => {
  const rows = rules.split("\n").filter(line => /^\| (yes|no|any) /.test(line))
    .map(line => line.split("|").slice(1, -1).map(cell => cell.trim()));
  for (let mask = 0; mask < 8; mask++) {
    const state = [1, 2, 4].map(bit => mask & bit ? "yes" : "no");
    const matches = rows.filter(row => state.every((value, i) => [value, "any"].includes(row[i])));
    assert.deepEqual(matches.map(row => row[3]), [mask === 7 ? "analyze sanitized extract" : "wait"]);
  }
  const text = flat(rules);
  for (const phrase of ["never access private reviews", "no live calls", "before trace access",
    "one open-ended review per exact run per reviewer", "never substitute current prompts",
    "sha-256 and utf-8 length", "48h outcomes gated", "no ai categories", "current main"]) {
    assert.ok(text.toLowerCase().includes(phrase), phrase);
  }
});

// These check that the instructions exist and connect. They can't show that an agent followed them.
test("eval work reaches the router from AGENTS.md, design and pr", () => {
  const section = flat(read("AGENTS.md").split("### Eval work\n")[1].split("\n### ")[0]);
  assert.ok(section.includes(`${root}/SKILL.md`));
  assert.ok(section.includes("The evidence explorer, the merchant demo and that agent's prompt or tools are not eval work"));
  assert.ok(section.includes("Reading a method grants no permission"));
  for (const name of ["design", "pr"]) {
    assert.ok(flat(read(`.claude/skills/${name}/SKILL.md`)).includes("eval work (`AGENTS.md`, Eval work), read its method"), name);
  }
  assert.ok(read(".claude/skills/pr/SKILL.md").includes("`Eval methods: <names>;"));

  const router = read(`${root}/SKILL.md`);
  assert.ok(router.includes("open `.claude/skills/<name>/SKILL.md` as a file"));
  const routes = router.split("\nRoutes:\n")[1].split("\n- ").slice(1).map(flat);
  for (const name of Object.keys(adaptations).filter(name => name !== "evals-start")) {
    assert.ok(routes.some(route => route.split("→")[1]?.includes(name)), `no route to ${name}`);
  }
  assert.ok(routes.some(route => /^Judge work.*→ the review boundaries alone/.test(route)));
  assert.ok(routes.some(route => /^Any check to write in code, whatever prompted it → write-code-eval/.test(route)));
});

test("build unlocks only the named change, never protected evidence or spend", () => {
  const paragraphs = rules.split("\n\n").map(flat);
  const lifts = paragraphs.find(text => text.startsWith('A "build" the owner gives in the current thread'));
  const never = paragraphs.find(text => text.startsWith('"build" never lifts these'));
  assert.ok(lifts.includes("nothing wider") && lifts.includes("not the owner's word"));
  assert.ok(lifts.includes("For that change it lifts the bans above on evaluator, product and judge changes, " +
    "and each method's limit to guidance, a specification or no dataset writes."));
  assert.ok(never.startsWith('"build" never lifts these; each needs its own explicit owner yes: live or paid calls'));
  for (const item of ["live or paid calls", "private reviews", "held-out or one-time cases", "saved runs or reviews",
    "reveals", "deployment", "failure categories"]) {
    assert.ok(never.includes(item), item);
    assert.ok(!lifts.includes(item), item);
  }
});

test("a code check cites a confirmed failure or a written rule, or stops", () => {
  const method = flat(read(".claude/skills/write-code-eval/SKILL.md"));
  for (const phrase of ["**Confirmed failure:**", "**Written rule:**", "With neither, stop and ask the owner",
    "known failure (planted, for a written rule)", "counterexample that defeats a shortcut"]) {
    assert.ok(method.includes(phrase), phrase);
  }
});
