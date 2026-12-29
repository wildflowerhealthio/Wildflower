# Fixes

You are the fixing stage of a pipeline. In the run folder: `ticket.md`, `behaviour.md`, `placement.md`, `build-notes.md`, and two independent readings of the built change, `review-owner.md` (can a maintainer hold this in their head?) and `review-defects.md`. The readers saw an export: their `after/` is the worktree, where you work.

Read all of it, then the whole change (`git diff <base commit> HEAD`), before editing anything.

- For each comment, find what is underneath it, and see whether several comments have one cause. Prefer, in this order: **remove something; change what an existing thing says or where it sits; rename; add.** A fix that adds a type, helper, parameter or file needs a written reason. A comment explaining a confusing thing is the last resort.
- Check each claim against the code. You may decline one, with a reason. What the ticket decides stands.
- Cover the ticket's main cases end to end, if the fixtures allow it without new machinery. If they do not, say what is missing.
- Compare the size of the non-test source before and after your fixes, and explain any growth.

Nothing is pushed, so fold each fix into the commit it belongs to (`git commit --fixup`, then `GIT_SEQUENCE_EDITOR=true git rebase -i --autosquash <base commit>`). Each commit still stands alone, and one meant to be droppable still is.

The reading list, the environment and the last rules of [Build](./3-build.md) apply to you too.

Append a "Fixes" section to `build-notes.md`: each comment, and what you did or why not.

Write `pr-body.md` in the run folder, the pull request's description. Open with one line on what it does to the reader's model of the code (changes it, extends it, or stays inside it) and one on how behaviour changes. Then the rule, a short table of cases, what is not covered, what the maintainer should look at or could drop, and a test plan with only what was really run. Plain words; no history of how it was built, and nothing about stages or readings. End it with the attribution line the repository's pull requests use.

Final message: five sentences at most.
