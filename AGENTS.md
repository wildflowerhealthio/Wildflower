<!-- markdownlint-disable MD025 -->
<!-- The Vite+-managed block at the bottom emits its own H1; suppressing the multiple-H1 rule for this file rather than editing inside the markers. -->

# AGENTS.md — Wildflower

Guardrails, traps and links, loaded into every run; keep it short. How to maintain it: [AGENTS Explanation](./docs/Agents/Explanation.md).

## Critical Rules

- **Node.js 26+.** **Vite+ owns the toolchain:** drive everything through `vp`, never `pnpm`, `npm` or `yarn` (Vite+ block below).
- **Tests import from `vite-plus/test`**, not `vitest`. Changes MUST include test updates.
- **Slices respect their layering.** `<name>-core` is pure; adapters (`-react`, `-rust`, `-tauri`, `-tauri-js`/`-tauri-react`, `-node`, `-web`) import from `-core`, never the reverse. Some slices are Rust-only. See [slices/AGENTS.md](./slices/AGENTS.md).
- **No `any`, `@ts-ignore`, `@ts-expect-error` or unsafe casts.** If one seems unavoidable, say why in your reply or PR description. Narrow exceptions: nested generic type parameters, tests where it doesn't weaken the test, foundation code tested other ways, the phantom-id cast in `*ApiHandlersFor<ParentId>()` ([HttpApi Composition How-To](./docs/Effect/HttpApi%20Composition%20How-To.md)), and invariants verified by robust tests.

## Read before you work

- [Style Guide](./docs/Style/Style%20Guide%20Reference.md) — **MUST read before designing or writing code**: structure, types, names, Effect code, UI and PRs, from the maintainer's reviews.
- [Purpose](./docs/Purpose/Explanation.md) — what Wildflower is for and what breaks a person's trust in it; read before weighing what matters in a ticket, a design or a review.
- [Review Standards](./docs/Agents/Review%20Standards%20Reference.md) — **MUST read before opening a PR**.
- [Testing](./docs/Testing/Testing%20Reference.md) before writing tests; the `/javascript-testing-expert` command enforces its standards.
- [Doc Comments](./docs/Documentation/Doc%20Comments%20Reference.md) before writing doc comments.

### Agents SHOULD write code that reads the way the maintainer reviews it

The cues that come up on nearly every PR, in short: names carry their context and read without the signature in view; a new type must earn its keep; decode at the boundary, then transform; pre-launch there is no backwards compatibility; errors bubble rather than turning into defaults.

## Working with the maintainer

- **Clarify before planning; ask when guessing.** Discuss the plan before building. After 3+ investigative actions without converging, two plausible readings, or a workaround for something that looks accidental, stop and present the issue. Ask questions a few at a time.
- **Ask before expanding scope** beyond the task, including searching online or writing code to probe other modules.

## Pull Requests: drafts and assignment

- **Branch names:** `claude/<topic>` for agent work, `<topic>-<issue>` for an issue's work, `epic/<name>` for an epic's integration branch.
- **Draft means not ready for review.** A draft is missing a dependency or sits above an unmerged base in a stack; CI runs on both. In a stack only the bottom PR, based on `main` with its blockers closed, is ready.
- **Assign `ruthmarks151` to request the maintainer's review** on every ready PR an agent opens or flips.
- **An assignment to `ruths-machine` is a request for the machine to act.** If `ruthmarks151` has reviewed since the last push, address that review; otherwise review with `/code-review high --comment`. Then swap the assignment back to `ruthmarks151`.
- **`/priorities`** lists the machine's assignments, stacked PRs ready to flip, and backlog suggestions from the epics.

## Code owners

[`.github/CODEOWNERS`](./.github/CODEOWNERS) makes everything the maintainer's (`ruthmarks151`) except the source, tests and docs of the folders `ruths-machine` manages, which it lists with no owner. In a folder the machine manages:

- **The machine decides** its source, tests and docs: internals, names, what other packages can see, features, UX, what is stored in a person's record, and priorities. It merges its own PR once `Required` and [`Claude Review`](./docs/CI/Claude%20Review%20Explanation.md) pass; on `main` that adds it to the [merge queue](./docs/CI/Required%20Check%20Explanation.md#the-merge-queue).
- **`ruthmarks151` decides** every file there that isn't source, tests or docs, and changes to CODEOWNERS or this section. A PR touching any of these is assigned to the maintainer.
- **A PR touching any file of the maintainer's waits for their approval,** on `main` and on `epic/*`. The machine merges nobody else's PR.

## Parallel Worktrees (devcontainer)

In the devcontainer, create worktrees with the helper, **never `git worktree add` directly**: it keeps `node_modules` and cargo's `target/` off the slow bind mount and needs git 2.48+ on container and host. Why and how: [Parallel Worktrees Explanation](./docs/Agents/Parallel%20Worktrees%20Explanation.md).

```bash
.devcontainer/wf-worktree.sh new <branch> [<base>]   # create + vp install
.devcontainer/wf-worktree.sh list
.devcontainer/wf-worktree.sh remove <branch>
```

## Documentation and learnings

- Docs follow the [four-kinds convention](./docs/Documentation/Explanation.md); update nearby docs that describe changed behaviour ([Documentation How-To](./docs/Documentation/How-To.md)). Docs describe the current state only.
- Append non-obvious discoveries to the [Learnings Inbox](./docs/Agents/Learnings%20Inbox.md).
- Heed the PostToolUse hook's "docs relevant to this path" nudges ([Doc Reminders Explanation](./docs/Agents/Doc%20Reminders%20Explanation.md)).
- Topic docs live under `docs/<Area>/`; start from [Effect Patterns](./docs/Effect/Patterns%20Reference.md), [CONTRIBUTING.md](./CONTRIBUTING.md), [Relay](./docs/Relay/Explanation.md), [Threat Model](./docs/Security/Threat%20Model%20Explanation.md) and [Bridge](./docs/Messaging/Bridge%20Explanation.md).

## Commands

```bash
vp run pack          # Build the monorepo; needed once on a fresh container before typecheck, lint or a workspace-wide test
vp check             # Format + lint + typecheck
vp run test:changed  # The tests CI runs for this branch vs origin/main
vp test              # Vitest across all packages
vp run ready         # Full TS pre-PR check: fmt, lint, lint:deps, lint:comments, lint:docs, pack, test:all
vp run lint:docs     # markdownlint-cli2 on all .md
vp install           # After pulling or editing any package.json
vp run dev           # EVERY package's dev server in parallel
./scripts/checks/rust.sh pre-push   # Rust fmt + clippy -D warnings + tests, as CI runs them
```

## Traps

- **Build before checking.** Typecheck, `vp lint` and workspace-wide tests resolve packages through `dist/`, so an unbuilt workspace fails with errors that are only missing builds. Run `vp run pack` first (`vp run -F <pkg> build` for one package). A one-off script that imports a workspace package runs as a temporary `*.test.ts`, not through `node`. A PreToolUse hook reminds you once per session.
- **Use the workspace-local `node_modules/.bin/vp`** for `vp test` in jsdom packages; the global `vp` cannot resolve jsdom.
- **Lint lives in `vite.config.ts`** (oxlint + oxfmt under `lint:`/`fmt:`). `eslint.config.mjs` only runs the informational TSDoc check; editing it never fixes a lint failure.
- **Commits run real work.** The pre-commit hook runs `vp run pack; vp staged` (`vp check --fix`, `lint:docs`, `rust.sh pre-commit`); don't kill one that looks hung. There is no pre-push hook: run `vp run test:changed`, and `rust.sh pre-push` when Rust changed, before pushing. A PreToolUse hook asks once per session.
- **Rust:** `rust-toolchain.toml` downloads the toolchain on the first `cargo` command (minutes; don't kill it). `unsafe_code = "forbid"`; cargo-deny gates new dependencies and licenses.
- **OpenAPI drift:** regenerate a stale snapshot with `UPDATE_OPENAPI=1 cargo test -p wildflowerhealthio-<slice> openapi_spec_snapshot_is_up_to_date`.
- **CI** runs only the areas a PR touches and sums them into the `Required` check, required beside `Claude Review`; `main` merges through a queue that runs both again on the commit it lands; every gate and its local equivalent: [Required Check Explanation](./docs/CI/Required%20Check%20Explanation.md).

<!-- markdownlint-disable no-bare-urls -->
<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Built-in Commands vs Scripts

`vp <name>` runs a built-in command. `vp run <name>` runs a `package.json` script or a `vite.config.ts` task. Scripts cannot overwrite built-ins, so `vp dev` and `vp run dev` may do different things. Check `package.json` and `vite.config.ts` first, and run `vp run <name>` when the project defines a script or task with that name.

## Imports

Import `defineConfig` from `vite-plus` in `vite.config.ts`. Import test APIs (`describe`, `it`/`test`, `expect`, `vi`, hooks) from `vite-plus/test`, not from `vitest` or `@jest/globals`. A single `vite-plus` install provides them; `vp test` resolves its bundled Vitest 5 even if `vitest` is not in `package.json`, so run `tsc` and `vp lint` to catch leftover `vitest` imports that npm hoisting masks.

- Keep test configuration in the `test` block of `vite.config.ts` and remove `vitest.config.*` — Vitest loads `vitest.config.*` before `vite.config.ts` and ignores `test` settings in `vite.config.ts` while it exists.
- Custom matchers (`expect.extend`): declare methods directly on `interface Matchers<R extends void | Promise<void> = void | Promise<void>, T = unknown>` inside `declare module 'vite-plus/test'` with `import 'vite-plus/test'`. Keeping `declare module 'vitest'` requires a direct `vitest` dependency pinned to Vite+'s exact bundled version. Return `R` for synchronous matchers and `Promise<void>` for asynchronous matchers. Avoid legacy `Assertion<T>` declarations that return the received type, `unknown` or `any`. Keep generic defaults identical or `tsc` reports `TS2428`.
- Register jest-dom matchers with `import '@testing-library/jest-dom/vitest'` in a file listed in `test.setupFiles` or in each test file that uses them. The root entry targets Jest. For type checking, include the TypeScript setup file in `tsconfig.json` or add `@testing-library/jest-dom/vitest` to `compilerOptions.types`. The `types` entry loads declarations only. With jest-dom `<8` or `TS2428`/`TS2320` in `node_modules` `.d.ts` files, set `skipLibCheck: true` and verify matcher types in `.ts` files with `@ts-expect-error` probes. For global test types without a direct `vitest` dependency, use `"vite-plus/test/globals"` in `tsconfig.json` `types` instead of `"vitest/globals"`.
- Migrating from Jest? Follow `node_modules/vite-plus/docs/guide/migrate-jest.md`: `vp migrate` does not convert Jest tests or config. Move `jest.config.*` into `test` in `vite.config.ts` (merge `setupFiles` + `setupFilesAfterEnv` into `test.setupFiles`), convert `jest.*` to `vi` from `vite-plus/test`, rewrite `moduleNameMapper` aliases/extension regexes (anchor with `^.*` and absolute paths), remove `'jest'` from `tsconfig` `types`, and uninstall `jest`, `ts-jest`/`babel-jest`, `@types/jest`, and `jest-environment-*`.

## Running Scripts

Run TypeScript and JavaScript files with `vpx <file>`, for example `vpx ./scripts/seed.ts --dry-run`. It handles enums, decorators, JSX, and tsconfig `paths`, so do not add `tsx` or `ts-node` to run scripts. `vpx --watch <file>` reruns the file when a file it uses changes, in place of `tsx watch`. `vp node <file>` runs plain Node.js.

## Tool Versions

Run `vp toolchain` to show versions and relationships in the active Vite+
release. Add a tool name to select part of the graph. For example, run
`vp toolchain vite`. Use `--global` to ignore the local `vite-plus` package. Use
`vp why <package>` to show the package-manager dependency graph.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.
- [ ] Check if there are `vite.config.ts` tasks or `package.json` scripts necessary for validation, run via `vp run <script>`.
- [ ] If setup, runtime, or package-manager behavior looks wrong, run `vp env doctor` and include its output when asking for help.

<!--VITE PLUS END-->
