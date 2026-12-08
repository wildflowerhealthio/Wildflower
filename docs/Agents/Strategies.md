# Agent Strategies

Lessons for working in this codebase that belong to no one area. Read this at the start of a session if you're picking up in-progress work or tackling a large task.

Agents SHOULD NOT edit this file directly. Record new learnings in the [Learnings Inbox](./Learnings%20Inbox.md) instead — the human promotes entries here during periodic review.

## Context is your scarcest resource

- **Read 2–3 representative files, not 30.** One example of a mechanical pattern is enough; infer its siblings rather than reading them.
- **Ask explore agents narrow questions.** Each one's output can eat 5–10% of your context.
- **Plan architecture, not mechanics.** A mechanical refactor needs the pattern, then execution; an architectural decision needs a thorough plan. If the fifth file you read teaches nothing new, start doing.
- **Delegate proven bulk work.** Once a pattern works on 2–3 files, hand batches of the same edit to subagents; keep files with special cases and anything needing design judgment in your own context.
- **Say the size early.** If a change touches 30 files, or you are 40% through context and 20% through the work, tell the user.

## Handoffs and plans

- **Document where a pattern breaks**, not just how it works: "drop the annotation — _unless_ the const has circular inference" is what the next agent needs.
- **Record a gotcha in the handoff doc when you find it**, not in a cleanup pass.
- **Build file lists with grep**, never from memory.
- **Keep the plan current.** At each phase's end, replace plan sections with what was built, and drop links to superseded files.

## Design and debugging

- **Check for a working code path before blaming support.** When some inputs work and others don't, see whether the working ones share a path the failing ones skip (Cornerstone decoded one transfer syntax on the main thread, so a broken worker looked like missing codecs).
- **Classify why a tool failed before naming a cause.** A usage error that prints `--password` is not an auth failure.
- **A custom flow that feels ad hoc may be a partial RFC.** A bespoke PIN flow was OAuth Device Authorization (RFC 8628) line for line.
- **List the use cases before naming an abstraction**, and let the human name it after seeing them.

## Dependency bumps

A semver patch can still break: read the upstream diff. A green Dependabot lockfile is not evidence either way, so move lockstep pins together (the helios crates), regenerate the lock (`vp install`, `cargo update -p`), build, and probe the types: a typings file importing a module missing from the tarball resolves to `any` with no error.

## Git

- `git stash push --include-untracked` for a truly clean baseline.
- After a predecessor landed as a squash merge, replay only the later commits: `git rebase --onto origin/main <dropped-commit> <branch>`.
- Run `git worktree list` before checkout or rebase; the branch may be checked out elsewhere, so use `git -C <path>`.
- Replying to a review comment is REST (`POST /repos/{o}/{r}/pulls/{n}/comments/{id}/replies`); resolving its thread is GraphQL only (`resolveReviewThread`, thread ids from `pullRequest.reviewThreads` joined on `comments.nodes[0].databaseId`).

## Cloud sessions and tools

- A workspace-wide `vp run test:changed` can exhaust a cloud container's memory (exit 137, restarted worker). Run the affected packages' suites one at a time from their own directories.
- If Write refuses a file as "not read yet" after compaction, re-read a few lines and retry. One failed call in a parallel batch fails its siblings, so parallelize only calls likely to succeed.
