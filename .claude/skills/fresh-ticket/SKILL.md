---
name: fresh-ticket
description: Take one ticket from issue to a ready pull request through separate subagents - behaviour, placement, build, two independent readings, one fix round, a last reading - so the change extends what the code has and the maintainer can hold it in their head. Use when asked to run a fresh ticket through the pipeline, e.g. "/fresh-ticket 1556". Not for a pull request already under review, a one-line fix, or an epic.
---

> **⚠️ Scope:** one Wildflower ticket (`wildflowerhealthio/Wildflower`), one branch, one pull request. You manage: you pass work between stages, settle open questions and check claims. You do not design or write the code.

**🏅 Main objective:** a focused pull request whose idea is easy to state, and whose code has the shape of that idea.

---

## Why it is split up

- **Placement is its own stage** because an agent solving a ticket builds beside the code it should have changed. Telling a builder "add no new layer" does not stop it. Having someone else justify every new name first does.
- **Two readings, asked different things.** One assumes the code works and says where it got lost. The other looks for defects. Each misses most of what the other finds.
- **Every agent is new and short-lived.** A reader who knows the design cannot tell whether the code explains it. A long session that waits more than five minutes also pays to load its whole context again.

## Rules for the manager

- **Don't leak.** Give each stage its files and nothing else: no hunches, no summary of the conversation, no hint of what an earlier stage found hard. If you must step in on the design, tell the user.
- **The ticket decides.** Where a stage argues against something the ticket asks for, build it in a commit of its own that can be dropped, and say so in the pull request.
- **Run to the pull request without stopping,** unless a stage finds the ticket wrong or out of date, or the user asked to see the placement first.
- **One fix round.** A reader told to look for confusion always finds some, and the second one starts to contradict the first. Tell the user what the last reading left.

---

## Step 1 — Set up

1. Read the ticket with its comments, and its epic. Check nobody is on it: open pull requests, branches, assignees. The base is `main`, or the epic branch the ticket names.
2. Make a run folder in your scratchpad and, beside it, a new worktree on a new branch. Install and pack it.
3. Save the ticket's title, body and comments as `ticket.md` in the run folder. Copy [`stages/`](./stages) in beside it.

## Step 2 — Run the stages

Each stage is one Opus subagent, a new one every time. Its whole prompt is:

> Read `<run folder>/stages/<stage>.md` and do what it says. Run folder: `<path>`. Worktree: `<path>`. Base commit: `<sha>`.

| Stage | File | Leaves behind |
| --- | --- | --- |
| Behaviour | [`1-behaviour.md`](./stages/1-behaviour.md) | `behaviour.md` |
| Placement | [`2-placement.md`](./stages/2-placement.md) | `placement.md` |
| Build | [`3-build.md`](./stages/3-build.md) | commits, `build-notes.md` |
| Owner reading | [`4-owner-reading.md`](./stages/4-owner-reading.md) | its report |
| Defect reading | [`4-defect-reading.md`](./stages/4-defect-reading.md) | its report |
| Fixes | [`5-fixes.md`](./stages/5-fixes.md) | the same commits, `pr-body.md` |
| Last owner reading | [`4-owner-reading.md`](./stages/4-owner-reading.md) | its report |

Between stages:

- **After behaviour and placement,** read the file. Settle the open questions, normally as recommended.
- **Build** takes about two commits per agent. Add to the prompt which commits of `placement.md` are its own.
- **Before each reading,** export the change to `review/` in the run folder, replacing the last one: `before/` and `after/` (`git archive` of the base and of the branch) and `change.diff`. The export keeps the readers away from history, notes and the pull request. The two first readings run at the same time.
- **After the first readings,** save the reports unedited as `review-owner.md` and `review-defects.md` in the run folder.

## Step 3 — Open the pull request

1. Read the diff and `pr-body.md` yourself. Check that every claim in the test plan is true.
2. Push and open a draft. When CI is green, mark it ready and assign `ruthmarks151`.
3. Tell the user, briefly: the idea in one line, what they could drop, anything the ticket did not say that you settled, and what is not tested.

Say that the last reading left comments, and offer them once the user has reviewed, so they don't steer the review.
