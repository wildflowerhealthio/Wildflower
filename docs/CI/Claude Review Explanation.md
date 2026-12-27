# Claude Review Explanation

Why `.github/workflows/claude-review.yml` reports a `Claude Review` status on
every pull request and on the commit the merge queue lands, and what each
result means.

## What it gates

The branch rules require `Claude Review` beside
[`Required`](./Required%20Check%20Explanation.md). `Required` says the checks
passed; `Claude Review` says a reader that did not write the change has passed it:
`ruthmarks151` where any file is hers, and Claude where
[CODEOWNERS](../../.github/CODEOWNERS) gives every changed file no owner. Claude
also reads `ruthmarks151`'s own pull requests, which GitHub won't let her approve.

| Status                                 | When                                                                                                                                                                                | What to do                                                                                                  |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Passes                                 | Claude found nothing blocking, or `ruthmarks151` approved the head commit                                                                                                           | Nothing                                                                                                     |
| Pending, "Needs approval"              | A changed file is `ruthmarks151`'s, even if a labelled review found nothing blocking; or someone other than her or `ruths-machine` opened, pushed to or retargeted the pull request | She reviews it; where no file is hers, the `claude-review` label from either account also works             |
| Pending, "Claude is reading"           | A review is running, or was cancelled                                                                                                                                               | Wait, or re-run the job if none is running                                                                  |
| Fails, "Blocking findings"             | Claude named a bug or a weakened test                                                                                                                                               | Fix it and push, or ask `ruthmarks151` to approve; asking again on the same commit and base changes nothing |
| Fails, "No verdict"                    | The review stopped early: a refused sign-in, a usage or cost limit, a timeout, or a source file git reads as binary                                                                 | Re-run the job, or fix the file its log names                                                               |
| Fails, "Another open pull request"     | Another open pull request has the same head commit, and a pass would count for both                                                                                                 | Close one, then re-run the job                                                                              |
| Fails, "The base is no longer"         | The pull request was retargeted, and the run read it against the old base                                                                                                           | Re-run the latest run, not an older one                                                                     |
| Fails, "asked for changes or withdrew" | `ruthmarks151` requested changes on the head commit, or dismissed a review of it                                                                                                    | Push the change, or she approves                                                                            |
| Missing                                | The pull request is a draft, from a fork, or Dependabot's                                                                                                                           | Mark a draft ready; `ruthmarks151` approves Dependabot's; a fork's can't pass                               |

Adding the `claude-review` label has Claude read any pull request once, a draft
or one of `ruthmarks151`'s included. The label comes off by itself, so adding it
again asks for another review. Claude reads even when she has approved or rejected
the head commit, before or while it reads: her word still sets the status, and
Claude's findings are posted beside it, blocking ones included. The label does
nothing only where Claude has already found something blocking in the commit and she
has said nothing of it. Where a file is hers, a clean labelled review leaves the
status pending for her approval.

The findings are posted as a review: inline where the diff shows the line, and
otherwise in the review's summary, which also says how long it took, which model
read it and what it would have cost at API prices. Notes never block.

## Why it is shaped this way

- **It fails closed.** The status is set from Claude's findings, never from the
  job's result. A missing or unreadable verdict fails, and each run starts by
  setting the status to pending, so an earlier pass doesn't outlive a run that breaks.
- **It runs on `ruthmarks151`'s Max plan.** `claude -p`
  [signed in with a plan](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans)
  draws on the plan's usage limits, the same ones her own sessions use, and is
  not billed. A review that finds the limit reached stops with no verdict.
- **The maintainer's approval replaces the review,** except one asked for with the
  label. A change she has read herself doesn't wait for Claude, and a finding she
  disagrees with doesn't block. Only an approval of the head commit counts, given
  since the base was last changed by hand, so a later push or a new base is read
  again.
- **An approval of a draft counts once it is marked ready.** The run that marking
  it ready starts finds the approval and passes without Claude. The approval starts
  no job of its own, because the ready run would cancel it.
- **A cancelled `Review` job is not a verdict.** A new event cancels the run before
  it, unless the label asked for that one, so that a review nobody needs stops and
  can't report late. GitHub lists the cancelled job as failed, beside the newer
  run's, when both are for the same commit: an approval that arrives while a run is
  waiting or reading does this. The branch rules don't require the job, only the
  `Claude Review` status.
- **A labelled review finishes.** Only another label cancels it, so it reports on
  the commit it was asked about even after an approval or a push. It can run beside
  an unasked review of the same commit, which uses the plan's limits twice. A
  blocking finding of either then holds, and an unasked review that finds nothing
  leaves the status for the labelled one to set.
- **A blocking finding is remembered even where it doesn't set the status.** Where
  her word stands, or the base has changed since, the posted review is the record.
  If her approval stops counting, the finding fails the check again for that
  commit and base.
- **It is a commit status, not the job's own check.** Two events start the
  workflow, and each run would report a check of its own. A status has one
  value per commit, and the latest wins.
- **Claude reads only what nobody else has to.** A review uses about $0.40 of
  the plan's limits at API prices, and a pull request with a file of
  `ruthmarks151`'s waits for her in any case.
- **Every push to a ready pull request is a new review,** so keep one a draft
  until it is finished, and answer blocking findings in one push. A review that
  reaches $5 at API prices stops with no verdict.
- **Claude can read the checkout and nothing else.** What it writes is posted
  publicly, so it has no commands and no way to reach other files. It gets the change
  as a file, and the workflow's own steps post the review and the status.
- **The branch rules name GitHub Actions as the status's source,** so an
  account's own token can't report a pass. A workflow can, from any branch and for
  any commit, so the check relies on everyone who can push workflow files acting
  in good faith. The same goes for a workflow that retargets a pull request with
  its `GITHUB_TOKEN`: GitHub starts no run for that, so an earlier pass stays.
- **Only the two accounts can start a review.** The workflow asks Claude for
  nobody else's runs, and GitHub gives the runs Dependabot starts no secrets.
  Their runs still set the status to pending, Dependabot's aside, so a commit's
  earlier pass doesn't carry over to a pull request they open or retarget.
  `ruthmarks151`'s approval passes the check on those.
- **A fork's pull request can't pass.** GitHub gives its runs a read-only token,
  so nothing can set the status, not even after an approval. An admin merges it
  with a bypass.

## In the merge queue

`main` merges through [a merge queue](./Required%20Check%20Explanation.md#the-merge-queue),
which asks for `Claude Review` again on the commit it would land. A review
reads one pull request and costs money, so nothing is read again there. The
`Queue` job gives the commit its pull request's verdict.

- **It passes only on a pass that stands now.** The pull request the group's
  branch names (`gh-readonly-queue/<base>/pr-<number>-…`) has to be open and
  target the queue's branch, and the latest `Claude Review` status on its head
  commit has to be a success that a workflow wrote. So nothing passes in the
  queue that hasn't passed on its pull request.
- **Everything else fails,** a branch name or an API answer the job can't read
  included. A failure drops the pull request from the queue; a missing status
  would hold the queue until its wait runs out. The status says which it was.
- **The pull requests queued ahead answer for themselves.** The commit holds
  them too, and each has a group of its own that must pass. That is the
  queue's ALLGREEN setting, and the job fails every group under any other.
- **A verdict that changes after its group was checked doesn't stop that
  group.** If `ruthmarks151` withdraws an approval or asks for changes while a
  pull request is queued, she also removes it from the queue.
- **The job can read pull requests and write statuses.** It holds no sign-in
  for Claude, checks nothing out and runs nothing from the change.

## How it signs in

The repository secret `CLAUDE_CODE_OAUTH_TOKEN` signs Claude in to
`ruthmarks151`'s Max plan. She makes it with `claude setup-token`, and it lasts a
year: when reviews start failing with a refused sign-in, she makes a new one and
replaces the secret. If it leaks, she revokes it and does the same.

- **Only the `Review with Claude` step holds it,** in its environment. Claude's
  file tools stop at the checkout, and refuse a link in it that leads outside.
- **GitHub gives it to any workflow run a branch of this repository starts,**
  whatever the workflow file or the event, and to none a fork or Dependabot
  starts. Nothing outside the workflow checks who started a run. So, like the
  status itself, it relies on everyone who can push workflow files acting in
  good faith.
- **Whoever holds it can use the plan's limits until it is revoked.**
- **It is one person's plan.** It reads this repository's pull requests for her,
  and is not for other repositories or other people's work.
