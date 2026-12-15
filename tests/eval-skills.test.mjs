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

test("reviewed source pin, reference and Apache license", () => {
  assert.equal(digest(manifest), "6c2be5534d138e0766c86fa8269bdb73b01ec8b2b67815e520c93f8ccd6ca9c3");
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
  const text = rules.replace(/\s+/g, " ");
  for (const phrase of ["never access private reviews", "no live calls", "before trace access",
    "one open-ended review per exact run per reviewer", "never substitute current prompts",
    "sha-256 and utf-8 length", "48h outcomes gated", "no ai categories", "current main"]) {
    assert.ok(text.toLowerCase().includes(phrase), phrase);
  }
});
