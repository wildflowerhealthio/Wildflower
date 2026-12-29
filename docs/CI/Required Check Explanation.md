# Required Check Explanation

Why every pull request's checks funnel into one `Required` status check,
how `.github/workflows/ci.yml` decides what runs, and what the merge queue on
`main` adds. To add a new area of checks,
see the [Adding a Check Area How-To](./Adding%20a%20Check%20Area%20How-To.md).

## What `Required` guarantees

The `main` ruleset requires the status check `Required`, which `ci.yml` reports
on every pull request. It passes only when every CI job that applies to the pull
request has passed. A pull request also needs
[`Claude Review`](./Claude%20Review%20Explanation.md) to pass, and the approvals the
branch rules ask for. On `main` a pull request that meets all of these goes
through [the merge queue](#the-merge-queue), and turning on auto-merge queues it
as soon as they hold. Nothing lands on
`main` with a failing TypeScript, Rust, Pebble, Markdown, API Sync, Actions Lint, Shell Lint or Android check.

## The gates

What each area runs, and how to run it locally. `vp run ready` covers the TypeScript side.

- **TS format/lint/typecheck/test** — `vp check` in one job, and `vp test` split over a few parallel jobs, running only the Vitest projects of packages the PR can affect (plus `scripts`), grouped by top-level area (`global`, `scripts`, `slices`, each `apps/<folder>`) and planned by `scripts/ci/test-shards.ts`: [Testing Reference](../Testing/Testing%20Reference.md#test-shards-in-ci). Its `vp run pack` outputs are cached, and `ts-cache-warm.yml` warms that cache on `main`: [TypeScript CI Build Cache Explanation](../TypeScript/CI%20Build%20Cache%20Explanation.md). The enforced lint/format rules are oxlint+oxfmt, configured in `vite.config.ts` under the `lint:`/`fmt:` keys — **not** `eslint.config.mjs`, which runs only the informational TSDoc check (`lint:comments`, `continue-on-error`). Editing eslint config never fixes a lint failure.
- **Package graph rules** — `scripts/package-graph.test.ts` (part of `vp test`) reads every `package.json` and `Cargo.toml` and fails on a `-core` depending on an adapter, anything outside `apps/<name>/` depending on a package inside it, or a dependency cycle; `vp run lint:deps` (knip) keeps the TS manifests honest. See the [Package Graph Rules Explanation](../Dependencies/Package%20Graph%20Rules%20Explanation.md).
- **Rust fmt + clippy (`-D warnings`) + nextest** — `./scripts/checks/rust.sh` is the canonical Rust check; both the git hooks and CI call it. `ci-rust.yml` runs fmt + clippy over the full workspace (incl. the Tauri crates) in one job, and nextest over parallel jobs, one per crate group, only for the groups the PR can affect, planned by `scripts/ci/rust-shards.ts`. It self-skips when `cargo` is absent, so a frontend-only change stays green locally while CI still gates it on PRs.
- **cargo-deny** (licenses/advisories, `deny.toml`) gates new Rust deps.
- **Rust build cache** — each cargo job names its build environment with a
  `cache-shared-key`, and `rust-cache-warm.yml` warms the shared entry on `main`
  (a PR run can only restore its base branch's cache); `ci-android.yml` warms
  its own two on `main` the same way. Keys and constraints:
  [CI Build Cache Explanation](../Rust/CI%20Build%20Cache%20Explanation.md).
- **Pebble apps** (`ci-pebble.yml`) — for `apps/watch-lifts/watch-lifts-watchapp` and `apps/fhir-sync-pebble/fhir-sync-pebble-watchapp`, two parallel jobs: **Lint + Test** runs `fmt:c:check` with a pinned clang-format and the host-side C tests; **Build** runs `pebble build` for both apps, uploading each `.pbw` as an artifact. The SDK install is cached: [Pebble CI Build Cache Explanation](../Pebble/CI%20Build%20Cache%20Explanation.md).
- **Android** (`ci-android.yml`) — `check`: `cargo check` of the host app for `aarch64-linux-android` and a Gradle compile of the app's and plugins' Kotlin, on PRs that touch any crate the host app depends on, `Cargo.lock` or the root `Cargo.toml`. `bundle`: the host app's release `.aab`, unsigned, through the same `.github/actions/build-android-bundle` action the release uses, failing if it carries no native symbol table; on PRs that change the Gradle build files, R8 rules, Tauri config, toolchain or the build's actions, on pushes to `main` that change those or the dependency graph, and on dispatch for any branch: [Android Release Signing Explanation](../Rust/Android%20Release%20Signing%20Explanation.md#how-a-release-reaches-google-play).
- **markdownlint-cli2** on all `.md` — run locally via `vp run lint:docs`.
- **actionlint** (`lint-actions.yml`) on `.github/` — workflow and action wiring, plus shellcheck (warnings and up) over `run:` scripts; settings in `.github/actionlint.yaml`.
- **shellcheck** (`lint-shell.yml`, warnings and up) on every tracked `*.sh` and `.vite-hooks/`, pinned via `shellcheck-py` — run locally with `shellcheck --severity=warning -x <file>`.
- **OpenAPI Rust↔TS drift** (`api-sync.yml`) — a committed snapshot per slice. Regenerate a stale one with `UPDATE_OPENAPI=1 cargo test -p wildflowerhealthio-<slice> openapi_spec_snapshot_is_up_to_date`; the TS half is `vp test openapi-drift`.
- **HFS recordings** — what HFS answers a set of requests, committed under `fhir-r4-in-process-server`'s `src/test/snapshots/hfs/`. The Rust tests fail when HFS answers differently, as after a version bump. Record them again with `UPDATE_HFS_RECORDINGS=1 cargo test -p wildflowerhealthio-fhir-r4 --test hfs_recordings`.

## Why one check and not one per job

The areas' checks are path-gated. A docs-only pull request shouldn't wait on a
workspace-wide Rust build, so each area runs only when the pull request touches
its inputs. GitHub can't require a check that may never start: a required check
whose workflow is filtered out stays "Expected — Waiting for status to be
reported" forever, and the pull request can never merge. Path filters in a
workflow's `on.pull_request.paths` therefore can't coexist with requiring that
workflow's checks.

`ci.yml` moves the filtering inside a workflow that always starts:

1. **`Detect changes`** runs `dorny/paths-filter` with one filter per area, the
   lists that used to be each workflow's trigger `paths`. For the TypeScript
   and Rust areas it also plans the test shards
   ([`scripts/ci/test-shards.ts`](../../scripts/ci/test-shards.ts),
   [`scripts/ci/rust-shards.ts`](../../scripts/ci/rust-shards.ts)) and passes
   each plan to its area's workflow as inputs.
2. **One job per area** calls that area's workflow (`ci-typescript.yml`,
   `ci-rust.yml`, `ci-pebble.yml`, `lint-markdown.yml`, `api-sync.yml`, `lint-actions.yml`, `lint-shell.yml`, `ci-android.yml`) through
   `workflow_call`, gated on its filter. An untouched area's job is skipped.
   Android has two filters, one for its quick check and one for the full App
   Bundle build; either starts the workflow, and the bundle's is passed in as
   an input that gates that job.
3. **`Required`** needs all of them and runs with `if: always()`. It fails when
   any job failed or was cancelled and passes otherwise, so a skipped area counts
   as passing.

Of CI's jobs, the ruleset names only `Required`, so adding, renaming or splitting jobs inside
an area never touches the ruleset. The per-job checks still show in the pull
request, prefixed with the area, such as `CI / Rust / Lint` or
`CI / TypeScript / Test (3/4: apps/strength, apps/synthetic-data, …)`. An area's job in `ci.yml` takes the
result of its whole workflow: one failed job inside it, including one leg of a
matrix such as the TypeScript test shards, fails the area and so `Required`.

`Rust Dependency Check` (`rust-deny` in `ci.yml`) is the one exception: it runs
on Rust pull requests but sits outside `Required`'s `needs`. A new RustSec
advisory or a yanked release lands on unchanged dependencies, so gating on it
would block every Rust pull request until someone triages it. It still reports a
failed check on the pull request, and `advisories-rust.yml` runs the advisory
half weekly.

## The merge queue

A pull request's checks run against `main` as it was when they started. Two
pull requests can each pass alone and break `main` together, say when one moves
a file the other imports. So the `main` ruleset merges through a queue: merging
a pull request adds it to the queue, the queue builds the commit that would
land (the pull request squashed on top of `main` and of the ones queued ahead),
and `main` moves to that commit only once `Required` and `Claude Review` have
passed on it.

- **`ci.yml` also starts on `merge_group`,** GitHub's event for such a commit.
  A workflow that starts only on `pull_request` reports nothing there, and the
  queue drops the pull request when its wait for the checks runs out.
- **A group runs the areas its own pull request touches.** `Detect changes`
  checks the commit out and compares it with the one it is built on, which
  holds the pull requests ahead; a pull request's files come from the GitHub
  API instead. The shard planners compare with `main` either way, so in a group
  they also count what the pull requests ahead changed.
- **Every pull request has to pass in a group of its own** (the queue's
  ALLGREEN setting). The comparison above relies on it: under the other
  setting a failed group could land behind a later one that never ran its areas.
- **Claude reads nothing again.** The group's commit takes its pull request's
  verdict: [Claude Review Explanation](./Claude%20Review%20Explanation.md#in-the-merge-queue).
- **A failed or late check drops the pull request from the queue,** and the
  groups behind it are rebuilt without it. Its timeline says why; fix it and
  merge again.

`epic/*` branches have no queue: a pull request there merges as soon as its
own checks pass.

## Why `always()` and not `!cancelled()`

GitHub treats a skipped required check as passing. If `Required` ran only on
uncancelled runs, cancelling a run on a pull request's head commit would skip
it, and the pull request would look green without having run its checks.
`always()` makes a cancelled run report a failing `Required` instead. The
superseded runs the concurrency group cancels report one too, but only on
commits that are no longer the head, which the ruleset doesn't look at.

## Draft pull requests

Draft pull requests run every check, the same as ready ones: a draft only
marks what isn't ready to read yet, and its author still wants the results.
Marking a draft ready for review doesn't re-run `ci.yml`; the checks on its
head commit already stand.

## Caches

A called workflow runs in the calling `pull_request` run, with that run's ref,
so it restores and saves caches exactly as it did when it was triggered
directly. A merge group's run restores `main`'s caches the same way; what it
saves belongs to the group's temporary branch and is not read again. The [TypeScript](../TypeScript/CI%20Build%20Cache%20Explanation.md),
[Rust](../Rust/CI%20Build%20Cache%20Explanation.md) and
[Pebble](../Pebble/CI%20Build%20Cache%20Explanation.md) CI Build Cache
Explanations cover each cache.
