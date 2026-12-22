# Claude Review Explanation

Why `.github/workflows/claude-review.yml` reports a `Claude Review` status on
every pull request, and what each result means.

## What it gates

The branch rules require `Claude Review` beside
[`Required`](./Required%20Check%20Explanation.md). `Required` says the checks
passed; `Claude Review` says a reader that did not write the change found
nothing blocking in it.

| Status                     | When                                                                                                      | What to do                                        |
| -------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Passes                     | Claude found nothing blocking, or `ruthmarks151` approved the head commit                                 | Nothing                                           |
| Fails, "Blocking findings" | Claude named a bug, a weakened test, or a change in a machine-managed folder that another package can see | Fix it and push, or ask `ruthmarks151` to approve |
| Fails, "No verdict"        | The review stopped early: no API key, the spending limit, a timeout                                       | Re-run the job                                    |
| Pending, "Needs approval"  | The pull request is from a fork or Dependabot                                                             | `ruthmarks151` reviews it                         |

The findings are posted as a comment on the pull request. Notes never block.

## Why it is shaped this way

- **It fails closed.** The action reports success when it skips a review, so
  the status is set from Claude's findings, never from the job's result. A
  missing or unreadable verdict fails.
- **The maintainer's approval replaces the review.** A change she has read
  herself doesn't wait for Claude, and a finding she disagrees with doesn't
  block. Only an approval of the head commit counts, so a later push is read
  again.
- **It is a commit status, not the job's own check.** Two events start the
  workflow, and each run would report a check of its own. A status has one
  value per commit, and the latest wins.
- **Drafts are not read.** Every push to a ready pull request is a new, billed
  review, so keep one a draft until it is finished. Each run's summary says what
  its review cost.
- **Claude can read and not write.** Its tools are file reads and `git diff`,
  `git log` and `git show`. The workflow's own steps post the comment and the
  status.
- **Forks and Dependabot get no review.** GitHub withholds secrets from their
  runs. Their pull requests need `ruthmarks151`'s approval in any case.

## Setup

`ANTHROPIC_API_KEY` is a repository secret holding a Claude Console API key. The
key belongs to a workspace of its own with a monthly spending limit, so reviews
can't use up credit meant for anything else. Past the limit, reviews end in "No
verdict" and pull requests wait for `ruthmarks151`.
