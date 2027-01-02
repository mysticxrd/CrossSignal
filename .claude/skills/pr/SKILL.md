---
name: pr
description: Review and open the pull request for a built CrossSignal slice, work Codex's findings on it, or clean up after the merge. Use when a slice passes npm test and npm run lint, when a watched PR wakes you, after the owner merges, or when the owner types /pr.
argument-hint: "[PR number]"
---

# Pull request: review, open, answer, clean up

PR: $ARGUMENTS (default: the PR in the T3 wake, or the branch's PR when
invoked manually). Use the T3 PR and CI tools for the operations they
support. The GitHub CLI examples are fallbacks when the corresponding
capability is unavailable.

The PR drives this skill by events. Opening it registers a T3 watch; each
wake (failed checks, passed checks, a new comment or review, a conflict, the
merge or close) re-enters this skill at **On a wake**, which reads the PR's
state from GitHub and runs the one section that state calls for. Between
events the turn ends: the next event wakes you.

Two lines hold in every section: the owner merges, and the owner starts the
next slice. A wake only ever leads to review work, a CI fix, the walkthrough or the
clean-up.

Codex (`chatgpt-codex-connector`) reviews a PR once, when it opens. It
records its latest review in one summary comment whose first lines carry
`<!-- codex-review-state:v1 {...} -->`: `code_review.commit_sha` is the
commit it reviewed and `code_review.status` is `completed` when done.

Some events send no wake: a merge or close done from the CLI, and Codex
editing its summary comment to `completed` without posting a new review. A
manual `$pr` in Codex or `/pr` in Claude covers those events by starting at
**On a wake**. Look up `watch_pull_request` in the current session. When it
is available, use the same watch workflow in Codex and Claude. When it is
unavailable, use the manual invocation after Codex reviews and after the
merge. Call `unwatch_pull_request` only when the session has it and a watch
exists.

## No PR yet: review it, then open it

1. Run `git fetch origin` and `git log --oneline origin/main..HEAD`. The list
   must hold this slice's commits only. If it shows another slice or an
   unmerged branch, stop and say so: the slice is rebuilt on `origin/main`
   before it gets a PR, because a PR stacked on another branch merges into
   that branch and never reaches main.
2. Review the diff locally. Claude: run the built-in `/code-review` on this
   branch. Codex: read `git diff origin/main...HEAD` as a strict reviewer
   hunting bugs. Fix each real finding. Remove dead code, unused exports,
   debug output, comments that repeat the code and changes outside the slice.
   Compare the diff and proof with the agreed purpose. Flag scope drift or
   missing evidence and move unrelated ideas to Not in this PR.
   If the diff is eval work (`AGENTS.md`, Eval work), read its method and check
   the diff against it.
3. If the slice has a ticket in `.scratch/<slug>/issues/`, tick its acceptance
   criteria and set its `Status:` to `done`.
4. Run `npm test`, `npm run lint` and `npm run typecheck`, the three checks CI
   runs; commit any fixes.
5. Write the PR body to a scratch file, in five sections:
   - **Why**: the problem, in two or three sentences.
   - **Decision**: the owner's decision and the alternatives they can
     overrule.
   - **Proof**: test and lint results; for prompt, tool or schema changes, the
     numbers from the benchmark the change touches (B01, or the
     order-recovery reports) with run id, date and model; what the runs read
     as well as what they scored; the prediction written before the runs; how
     to see the change. For eval work, add `Eval methods: <names>; from: <the
     confirmed failure or written rule>; unmet: <prerequisites, or none>`.
   - **Assumptions**: what the proof depends on, one line each, with the one
     that no test or run checks marked "untested". Reviewers check these, not
     only the diff.
   - **Not in this PR**: what was deferred.

   Under Proof, list what the local review found and what was fixed.
6. Open the PR against `main` with `pull_request_create` using the slice
   branch as `head`. It pushes and links the PR. Without that tool, run
   `git push -u origin HEAD`, then
   `gh pr create --base main --title "<what changes>" --body-file <file>`.
   If available, call `link_pull_request` immediately after opening by CLI.
   Title a ticketed slice with its ticket title.
7. With `watch_pull_request` available, call it with the PR URL and
   `until: "merged"` so the thread stays live through review, CI and the
   owner's merge. Report the link and end the turn. If the watch is
   unavailable or registration fails, report that manual `$pr` or `/pr`
   is needed after review and merge.

## On a wake

Read current GitHub state with `pull_request_read` and request `comments`
and `checks`. Read additional pages if needed to find Codex's summary and
the handled marker. T3 returns `headSha` for the head commit and
`baseBranch` for the base. Match the PR state and mergeability
case-insensitively. Before editing or cleaning up, use the PR's head
branch to identify the slice's worktree. Without the T3 read tool, use:

```bash
gh pr view <PR> --json state,baseRefName,headRefOid,mergeable,comments --jq '.state, .baseRefName, .headRefOid, .mergeable, (.comments[] | select(.author.login == "chatgpt-codex-connector" or (.body | contains("crosssignal-review-handled"))) | .body[0:600])'
gh pr checks <PR>
```

Then take the first branch that matches:

1. `MERGED`: **PR merged: clean up**.
2. `CLOSED`: call `unwatch_pull_request`, report that the PR closed
   unmerged, and end the turn.
3. The Codex state shows `status` `completed` for a `commit_sha`, and no
   comment carries `<!-- crosssignal-review-handled:v1 <that sha> -->`:
   **Work Codex's review**. The handled marker makes this run once per
   review, however many wakes follow. The reviewed commit is normally
   `headRefOid`; when a CI fix has moved the head past it, the review still
   runs, and each finding is checked against the head first.
4. The review is handled, and an unresolved thread's latest comment is newer
   than the marker and written by someone else (a reviewer answering a
   reply, or the owner): **Work Codex's review** steps 1-4 for those threads
   only, with no new marker. A PR comment from the owner asking for a change
   is worked the same way; a request to merge is refused, since the owner
   merges.
5. `gh pr checks` shows a failed check whose run and attempt this thread has
   not already fixed, rerun or reported: **Fix CI**. A rerun is a new attempt,
   so its failure is worked afresh.
6. `mergeable` is `CONFLICTING`: report the conflict and end the turn; the
   owner chooses between a rebase and a fresh slice.
7. Anything else (Codex still reviewing, checks still running, nothing new):
   report in one line where Codex's review and CI stand, and end the turn.

The watch stays on through every wake; register it once, at opening.

## Work Codex's review

1. List unresolved review threads with `pull_request_read` and
   `include: ["threads"]`. Read additional pages if results are truncated.
   Without the T3 read tool, use:

   ```bash
   gh api graphql -F owner='{owner}' -F repo='{repo}' -F number=<PR> -f query='
   query($owner: String!, $repo: String!, $number: Int!) {
     repository(owner: $owner, name: $repo) {
       pullRequest(number: $number) {
         reviewThreads(first: 100) {
           nodes {
             id isResolved path line
             finding: comments(first: 1) { nodes { author { login } body url } }
             latest: comments(last: 1) { nodes { author { login } body url createdAt } }
           }
         }
       }
     }
   }' --jq '.data.repository.pullRequest.reviewThreads.nodes[] | select(.isResolved | not)'
   ```

   A finding is open while its thread is unresolved and someone other than you
   (the reviewer, or the owner) wrote the latest comment. Work from that
   latest comment: when it isn't the first, the reviewer has answered a reply
   or the owner has changed the call, and the owner's word wins.
2. Fix each open finding, or decide to answer it with a one-line reason.
   Answer instead of fixing when a finding contradicts the owner's decision.
3. If anything was fixed, run `npm test`, `npm run lint` and
   `npm run typecheck`, then commit and push. A round that only answers has
   nothing to commit.
4. Reply on each thread with `pull_request_respond` and its
   `reviewThreadId`. Pass `resolved: true` for a fixed finding and leave
   the thread unresolved for an answered finding. Without the T3 tool, use
   this command for a fixed finding:

   ```bash
   gh api graphql -f id=<thread id> -f body='Fixed in <sha>: <what changed>' -f query='
   mutation($id: ID!, $body: String!) {
     addPullRequestReviewThreadReply(input: {pullRequestReviewThreadId: $id, body: $body}) { comment { url } }
     resolveReviewThread(input: {threadId: $id}) { thread { isResolved } }
   }'
   ```

   For an answered finding, send the reply without `resolveReviewThread` and
   leave the thread open for the owner. Keep each reply to one line with no
   quotes or apostrophes, so it survives both Bash and PowerShell.
5. Mark the review handled with a PR-level `pull_request_respond` comment
   using the body below, naming the commit Codex reviewed. Without the
   T3 tool, use:

   ```bash
   gh pr comment <PR> --body '<!-- crosssignal-review-handled:v1 <reviewed sha> --> Codex review of <short sha> handled: <n> fixed, <n> answered'
   ```

6. Report what was fixed, what was answered and what is still open, and end
   the turn. Codex reviews once. Post an `@codex review` PR comment only
   when the owner asks for another review.

   On the last slice of a product task, run `/walkthrough` next. The owner
   merges with "Squash and merge".

## Fix CI

1. Read the failed job's log: T3's `ci_logs`, or
   `gh run view <run id> --log-failed`.
2. A failure the diff explains (a test, lint or typecheck error): fix it,
   run the three checks, then commit and push. Codex's review is unaffected:
   **On a wake** works it by the commit it names.
3. A failure outside the diff (a runner, network or service error): rerun it
   once, with T3's `ci_rerun` or `gh run rerun <run id> --failed`. When
   `gh run view <run id> --json attempt` already shows attempt 2 or more,
   report the failure instead.
4. Report what failed and what you did, and end the turn.

## PR merged: clean up

1. Confirm the merge reached main: the wake's read shows `MERGED` and base
   `main`. For any other base, say that the work is not on main yet, call
   `unwatch_pull_request`, and end the turn.
2. In the worktree, run `git status --short` and
   `git log --oneline origin/<branch>..HEAD`. If either lists work that isn't
   in the PR, call `unwatch_pull_request`, say what is left and that `/pr`
   finishes the clean-up once it is settled, and end the turn with the
   worktree in place.
3. Copy a batch a report cites, under `outputs/`, to the home checkout
   (`CONTEXT.md`, Local only).
4. If the worktree's `node_modules` is a link to another checkout's, unlink it
   first, or deleting the folder empties the shared copy:
   `cmd /c rmdir <worktree>\node_modules`.
5. From the home checkout, run `git worktree remove <worktree>`, then
   `git branch -D <branch>`; a squash merge leaves the branch looking
   unmerged, so `-d` refuses it.
6. Bring the home checkout up to main, so the next session started there
   loads the merged `AGENTS.md` and skills. In it, run `git fetch origin` and
   `git rev-list --count origin/main..HEAD`. At 0, run
   `git merge --ff-only origin/main`. Above 0 its branch holds unmerged work:
   leave it and report how many commits it is behind main.
7. Call `unwatch_pull_request`. Report what was removed and, for a task with
   tickets, the title of the next ticket whose blockers are done, and end the
   turn; the next slice starts on the owner's word.
