# Testing Reference

Vitest across all packages. Property-based testing is the default approach.

## Test Runners

| Runner             | Where it runs | How to invoke                                                                                                 |
| ------------------ | ------------- | ------------------------------------------------------------------------------------------------------------- |
| Vitest (via Vite+) | Every package | `vp test` (Vitest projects mode wired in root `vite.config.ts`; works from the root or any package directory) |

`vp run test:all` runs the full Vitest pass; `vp run ready` includes it. For iterative work, `vp run test:changed` runs what CI runs for the branch — the same project selection and `fast-check` run scale, described below — in one local `vp test run`, over the commits since `origin/main` plus uncommitted and untracked work.

In a cloud session, a workspace-wide `vp run test:changed` can exhaust the container's memory (exit 137, restarted worker). Run the affected packages' suites one at a time from their own directories instead.

### Test shards in CI

CI runs only the Vitest projects a pull request can affect, split over a few parallel runners, the **shards**. `ci.yml`'s `Detect changes` job plans them with [`scripts/ci/test-shards.ts`](../../scripts/ci/test-shards.ts), which asks Vitest for the projects the root `vite.config.ts` defines, with each project's test files, and selects among them by what the pull request changed.

The selection reuses the reverse workspace dependency graph ([`scripts/affected-packages.ts`](../../scripts/affected-packages.ts)): a project runs when its package is one the pull request changes, or one that depends on a changed package through any chain of `dependencies`, `peerDependencies`, `devDependencies` or relative-path imports of a file in another package's folder (such as `apps/host/host-app/tauri-shared-config.json`). A file moved between packages counts as a change to both. It errs toward running more:

- **Every project runs at full scale** when a root config file changed (`vite.config.ts`, `vite.config.base.ts`, the `dev-app-ports.json` it reads, `pnpm-workspace.yaml`, the root `package.json`, `pnpm-lock.yaml`).
- **Every project runs** when a changed file other than Markdown sits outside every package — the CI workflows and actions, the plan's own scripts, Rust crates — since what those reach isn't in the package graph. When none of the changes reach a package, the run is a smoke pass: every property runs at a fifth of its base count (`FC_RUN_SCALE=0.2`, see [Property Testing Reference](./Property%20Testing%20Reference.md)). When a package changed too, everything runs at full scale.
- **Markdown outside every package selects nothing.** A `*.md` file there — docs, `AGENTS.md`, book chapters — is read by no test, so docs beside a package change add nothing to what that change selects. A docs-only pull request starts no TypeScript tests in CI at all, since `ci.yml`'s `typescript` filter matches no `*.md`; locally, `test:changed` runs only `scripts`, the project that always runs. (The preview deploy, which builds the book, still treats it as a change outside every package.)
- **A project outside every package always runs.** That is `scripts`: it holds no package, but its tests check the whole repo (the package graph, the `numRunsFor` convention in every test file).

Every other run is at full scale. A project with no test files is left out, since Vitest fails a run that matches none.

The plan groups the selected projects by top-level area — `global`, `scripts`, `slices`, and each `apps/<folder>` — and packs the groups onto at most `TEST_SHARD_COUNT` shards (four), longest first onto the lightest shard. A group's weight is its area's rough test time from the script's `AREA_TEST_SECONDS` table, times its projects' share of the area's test files. A `slices` group that would set the wall time on its own — heavier than every other group and than an even share of the plan, as all of `slices` is, or what a change to `fhir-r4` reaches — splits into two Vitest `--shard` parts. Every runner spends about a minute on setup before its first test, so a few full runners beat one per group, and they leave room under the account's concurrent-runner limit. A shard's job name numbers it and lists its first groups, with a project count for an area only partly selected, such as `Test (2/4: slices (24 projects) 2/2, apps/launcher (1 project), apps/plots (5 projects))`; which groups share a shard shifts with the selection and the weights, so nothing keys on the names.

A new package with a `vite.config.ts` matched by `test.projects` joins the plan with no other edit; a new `apps/<folder>` is weighted as a typical area until it has a row in `AREA_TEST_SECONDS`. A project under a top-level directory no area claims fails the plan rather than going untested. The other way a test goes untested is a package missing from `test.projects`; a test in `scripts/ci/test-shards.test.ts` fails if any `*.test.*`/`*.spec.*` file in the repo lies outside every project.

A shard runs its unsplit groups together in one `vp test run`, selecting projects by name (`vp test run --project <package name> ...`), not by path: a path filter is a substring match, so `vp test run global` would also run `apps/x/src/global-settings.test.ts`. A `slices` part runs separately with `--shard`, which divides the files of every selected project and so can't share a run with other areas. `node scripts/ci/test-shards.ts` prints the shards your branch selects, each one's runs, and the run scale; pass the same `--project` (and `--shard`) flags, with `FC_RUN_SCALE` set, to reproduce one locally.

The graph sees only manifest dependencies and literal relative `import`/`require` specifiers. A test that builds a path to another package's file at runtime (`join(repoRoot, ...)`, `readFileSync`) is not re-run when only that other package changes; import the file instead, or keep it outside every package — and not in Markdown, which outside every package re-runs nothing.

## When to Use Each Approach

| Approach                                                   | Use When                                                           |
| ---------------------------------------------------------- | ------------------------------------------------------------------ |
| [Property testing](./Property%20Testing%20Reference.md)    | Arbitraries, verified mocks, MECE assertions, algebraic properties |
| [Unit testing](./Unit%20Testing%20How-To.md)               | Testing pure domain logic, schemas, helpers, and Effect-TS code    |
| [React testing](./React%20Testing%20Reference.md)          | Testing React components, hooks, and UI behavior                   |
| [Integration testing](./Integration%20Testing%20How-To.md) | Testing code that calls external HTTP APIs (FHIR, OAuth, etc.)     |

## Key Principles

- **Property-based first**: Default to `fast-check` properties with `Arbitrary.make(Schema)` for data generation. Use example-based tests only for regressions and documentation.
- **MECE structure**: Tests should be Mutually Exclusive and Completely Exhaustive.
- **Concise and high-value**: A single powerful property test beats ten trivial example tests.
- **Colocate tests**: Place `*.test.ts` files next to the source files they test.
- **Shared helpers by reach**: a helper an unrelated project could reuse goes in `kitchen-sink/test`; one that knows Wildflower types goes in its package's `./test-helpers` export.

## Tests Must Be Able to Fail

A test that cannot fail is worse than no test — it reports green while the behaviour it names is unverified. Each of these anti-patterns shipped in real PRs and was caught only in review. Before writing an assertion, ask: _what change to the subject would make this fail?_ If the honest answer is "none," rewrite it.

### Don't guard drift with a hardcoded copy of the thing you're guarding

A cross-boundary parity test (e.g. a TS↔Rust allowlist, an OpenAPI snapshot, two sides of a shared enum) must derive **both** sides from a single source and compare them. Asserting a constant against a hand-copied literal of that same constant pins the literal and can never catch drift — when one side changes, the copy is updated in the same commit and the test stays green.

Real case (PR #239): a `NATIVE_WEBVIEW_DATA_PLANE_TAGS` "drift test" compared the exported list against an inline literal duplicate. It could only ever fail if someone edited the test. Fix: read both sides from their real definitions (import the TS export; parse/emit the Rust side) and assert equality — see the OpenAPI spec-drift harnesses for the shape.

### Don't stub the exact behaviour under test

Never mock the specific thing the test claims to verify. If a test asserts "the client rejects a bare 204," stubbing the transport to resolve deletes the assertion's teeth.

Real case (PR #258): a test stubbed `runAuthed` to resolve successfully, hiding that the real `HttpApiClient` **rejects** a 204 the endpoint actually returns. The test passed; production threw. Mock the collaborators around the subject, not the subject's own decision.

### Round-trip wire boundaries with unhappy shapes and exact status codes

A schema change on either side of an HTTP or FFI boundary needs a test where the **producer serializes** and the **consumer decodes** the same bytes, exercising:

- **Exact status codes** — 200 vs 204 vs 404 are different contracts; assert the specific code, not just "ok".
- **Empty-string vs absent** — an optional field omitted, present-and-empty, and present-and-populated are three cases.
- **Read/write optionality symmetry** — a field optional on write but required on read (or vice versa) is a decode failure waiting to happen.

Two concrete failures: PR #258 (endpoint returns 204, client decoded assuming 200) and PR #241 (a single empty `subtitle` broke decode of the **whole array** — Effect array decode is all-or-nothing, so one malformed element fails every element). Generate the unhappy shapes; a happy-path-only round-trip proves nothing about the boundary.

### Security-critical and lifecycle branches need direct coverage

New auth gates, token/consent checks, teardown/finalizer paths, and other security- or lifecycle-critical branches require a test that drives **that branch directly** — reviewers cite the CLAUDE.md rule ("New security-critical / lifecycle branches require direct coverage"). Incidental coverage through a happy-path test does not count.

## Cross-Language (TS/Rust) Contract Tests

When the same domain grammar is implemented twice — a pure TS `-core` package and a Rust `-rust` crate (e.g. `scopes-core` ↔ `scopes-rust`) — prose "mirrors the Rust side" doc comments do not stop drift. A shared fixture that **both** sides parse does. This is the [derive-both-sides principle](#dont-guard-drift-with-a-hardcoded-copy-of-the-thing-youre-guarding) applied across languages: the fixture is the single source, and each side is checked against it.

Pattern:

- Put the vector file at the **slice root**, above both packages: `slices/scopes/scope-test-vectors.json`.
- Consume it from Rust in a `tests/*.rs` integration test with `include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../scope-test-vectors.json"))`, parsed as `serde_json::Value` — no derive, so no serde `derive`-feature question.
- Consume it from TS with a plain `import vectors from '../../scope-test-vectors.json'` — this works outside the tsconfig `include` seed, and `resolveJsonModule` is on repo-wide.
- Encode both **parse** cases (input → kind + canonical rendering) and **semantics** cases (`allowed`/`requested` → `covers`).
- Where the two sides partition differently (TS splits `fhirV1`/`fhirV2`, Rust has one `FhirResource` variant), keep the finer-grained kind in the fixture and coarsen it in the Rust consumer's match.

Gotcha: the root `vp check` formats JSON files too, so run `vp check --fix` after authoring or editing the fixture or the root check fails on formatting.

## Testing Effect Logging

To assert on `Effect.logWarning`/`Effect.log` output, swap the default logger with a capturing one via `Logger.replace(Logger.defaultLogger, ...)` and provide it as a layer — this is the canonical pattern. `vi.spyOn(console, 'warn')` silently catches nothing, because once a layer overrides the logger, Effect's backend is no longer `console.warn`. The replacement propagates through `FiberRef` into forked dispatch fibers automatically, so there's no runtime-boundary seam to manage.

```typescript
const captureLogs = (sink: { level: string; message: unknown }[]): Layer.Layer<never> =>
  Logger.replace(
    Logger.defaultLogger,
    Logger.make(({ logLevel, message }) => {
      sink.push({ level: logLevel.label, message })
    })
  )
```

Provide `captureLogs(sink)` to the program under test and assert on `sink`. Lift the minimum level (`Logger.withMinimumLogLevel(EffectLogLevel.All)`) when you need `DEBUG` to surface. Generic capture helpers live in `kitchen-sink/test`; see [`browser-sniffer-core/src/bridge.test.ts`](../../slices/browser-sniffer/browser-sniffer-core/src/bridge.test.ts).

## Slice-Level Bridge Tests: Test the Slice's Own Contract

When auditing a slice's `*-bridge.test.ts`, keep tests that exercise contracts **unique to the slice**; drop tests that re-verify library primitives or re-assert invariants already covered one layer down.

- **Keep** — cross-side alignment through the test adapter (`Bridge.Host.send(...)` then `Schema.decodeSync(Bridge.Web.InboundSchemas.X)(sent[0])`), and slice-specific encoding behaviour (e.g. an aggregator honoring a `hostOptionsShape: { initialPath }` through its wiring) that the parent package can't cover.
- **Drop** — per-schema round-trips of `Schema.parseJson(Schema.TaggedStruct(...))` (that's a library primitive tested in `effect-messaging-core`), and shape assertions like `Object.keys(Host.OutboundSchemas)` / `HandlerTag.key === '...'` that duplicate parent-package tests.

A slice bridge test that re-verifies its primitives can run to 16 tests / 151 lines where only two earn their keep. Spend the freed budget on slice-unique behaviour instead.

## Workspace Resolution During `vp test`

Two settings must be set on **every package** (not just root) for tests to see source rather than stale `dist/`:

- **`resolve.conditions: ['source']`** in each package's `vite.config.ts`. Vitest `test.projects` mode does **not** inherit root `resolve` config — each project loads its own `vite.config.ts` independently. Without this per-package setting, sibling-package tests load each other's prebuilt `dist/`, masking source edits.
- **`customConditions: ['source']`** in each package's `tsconfig.json` `compilerOptions` (alongside `moduleResolution`). This is the TS-side mirror: vite's `resolve.conditions` covers runtime resolution, tsconfig's `customConditions` covers type resolution. Without it, type-checking follows the `default` (dist) export and shows stale types during edits.

Set both, on every package, and on root (for `vp dev`/`vp build` from root context).

### New kitchen-sink subpaths need a built dist before `vp check`

Slice `tsconfig.json` files `include: ["src"]` only. `vp check` still type-checks `tests/**/*.test.ts`, but tests sit outside `include` and so don't inherit `customConditions: ['source']` — an import like `import { x } from '@wildflowerhealthio/kitchen-sink/schema'` resolves against the `default` (dist) path, not source. If the new subpath hasn't been built, the test sees the import as `any` and everything downstream collapses (`Property 'Service' does not exist on type ...`), even though `src/` checks pass. After adding a new subpath export to a `global/` package consumed cross-package by tests, run `vp run build` (or `vp run -F @wildflowerhealthio/kitchen-sink build`) once before re-running `vp check`.

The same bite hits a whole freshly bootstrapped container, where nothing is built at all. A Claude PreToolUse hook ([pack-before-check-reminder.mjs](../../.claude/hooks/pack-before-check-reminder.mjs)) holds the session's first typecheck unless a build has already run in that session. What counts as a typecheck: `vp check`, `vp run check`, and also `vp lint` / `vp run lint` — `lint.options.typeCheck` is enabled in `vite.config.ts`, so Oxlint runs the same tsgolint pass — plus `vp run ready`, whose second step is `vp lint`, four steps before it reaches `vp run pack`. What counts as a build: `vp build`, `vp pack`, `vp run pack`, and `vp run build` (including `-r` / `-F <pkg>`); `vp run ready` also counts once it is let through. The hold fires at most once per session, so retrying the command proceeds when checking against the current `dist/` is what you want. Its tests are [scripts/pack-before-check-reminder.test.ts](../../scripts/pack-before-check-reminder.test.ts) — `.claude/hooks/` belongs to no workspace package, so hook tests live with the other repo-tooling tests under `scripts/`.

## Runtime Gotchas

- **A `*.css?raw` (or `?inline`) import is `''` under Vitest.** Vite's CSS plugin answers it with an empty string in the SSR pipeline, so a test parsing it asserts over nothing. Read the file with `readFileSync` (needs `"types": ["node"]` in a React package), as `react-tundraish`'s `colors-custom.test.ts` does.
- **Node 26's global `localStorage` shadows jsdom's.** Node 26 exposes `localStorage`/`sessionStorage` as globals but inert (they read back `undefined` without `--localstorage-file`). Vitest's jsdom environment skips keys already on `globalThis`, so it never installs jsdom's working `localStorage`, and `window.localStorage.clear()` throws `TypeError: Cannot read properties of undefined`. This passes on Node 22/24 and fails only under Node 26 (surfacing in CI, not older local runs). The fix — launching workers with `--no-experimental-webstorage` — lives in `vite.config.base.ts`'s `test.execArgv`. Every jsdom package must opt in by spreading `...base.test`: `test: { ...base.test, environment: 'jsdom', ... }`. Vitest 4 removed `poolOptions.execArgv`, and top-level `test.execArgv` is ignored on the root projects config, so a per-package spread is the only path that works — a new jsdom package that forgets `...base.test` reintroduces the failure.
