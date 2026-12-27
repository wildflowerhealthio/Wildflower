# Contributing to Wildflower

This guide covers general development practices for all packages in the Wildflower monorepo.

## Table of Contents

- [Development Setup](#development-setup)
- [Project Structure](#project-structure)
- [Common Commands](#common-commands)
- [Dev-Server Ports](#dev-server-ports)
- [Code Style and Conventions](#code-style-and-conventions)
- [Testing Guidelines](#testing-guidelines)
- [Package-Specific Guidelines](#package-specific-guidelines)

## Development Setup

### Prerequisites

- Node.js 26+ (managed via `vp env`)
- The `vp` global binary (Vite+) — install with `pnpm install -g vite-plus`, then `vp install` in the repo. The devcontainer does this automatically; see [.devcontainer/postCreateCommand.sh](./.devcontainer/postCreateCommand.sh) for the full bootstrap sequence.
- Understanding of TypeScript
- Familiarity with Effect-TS (for slice cores and shared utilities)
- Knowledge of FHIR R4 (for store-related code)

### Initial Setup

```bash
git clone <repo-url> wildflower
cd wildflower
vp install
```

`vp install` wraps the project's underlying package manager (pnpm, declared via the `packageManager` field in `package.json`) — never invoke `pnpm`, `npm`, or `yarn` directly.

## Project Structure

This is a pnpm + Vite+ workspace (a polyglot repo — TS packages plus a Cargo workspace). Top-level directories:

- **`apps/`** — User-facing applications, most in a product folder with the packages only they use: `wildflower-site` (`marketing-site-web`, the homepage at the apex, `wildflowerhealth.io`; every app below is published on GitHub Pages at its own `<slug>.wildflowerhealth.io` origin by `.github/workflows/deploy-github-pages.yml`), `medications` (`medications-web`, the SMART-on-FHIR medications app published at `medications.wildflowerhealth.io`, with the interaction, sponsorship and calendar packages only it uses), `importer-web` (the SMART-on-FHIR Importer published at `importer.wildflowerhealth.io`, over the `importer` and `anonymizer` slices), `plots` (`plots-web`, Plots, the SMART-on-FHIR app published at `plots.wildflowerhealth.io`, with its core, sources and chart), `assistant` (`assistant-web`, the Assistant, a SMART-on-FHIR chat with Claude published at `assistant.wildflowerhealth.io`), `derivation` (`derivation-web`, Derivation, the SMART-on-FHIR app for checking and generating the values worked out of a person's record, published at `derivation.wildflowerhealth.io`), `synthetic-data` (`synthetic-data-web`, the Synthetic Data Loader published at `synthetic-data.wildflowerhealth.io`, with its story model and per-source generators), `server-docs-web` (the static API console published at `server-docs.wildflowerhealth.io`), `ohif-viewer-web` (the OHIF imaging viewer, published at `ohif-viewer.wildflowerhealth.io`), `strength/strength-web` (the SMART-on-FHIR strength-training app, published at `strength.wildflowerhealth.io`), `launcher/launcher-web` (the web app that manages a Wildflower server, published at `launcher.wildflowerhealth.io`), `host` (the Tauri host: `host-app`, with its Rust in `src-tauri`, and what it is built from — `servers` (the install's list of servers), `wildflower-server-rust` (the server it runs), `unit-runner`, `tauri-plugin-native-webview` and `tauri-plugin-native-page-browser`), `relay` (the tunnel relay: `relay-server`, the Rust `wildflowerhealthio-relay-server` binary; `relay-admin-web`, the admin page it embeds and serves at `admin.<domain>`; and `relay-core-js` and `relay-react`, the packages that page is built from), `fhir-sync-pebble` and `watch-lifts` (the Pebble watchapps and their settings pages)
- **`global/`** — Project-agnostic shared utilities, copy-pastable to other projects
- **`slices/`** — Vertical product slices (`authorization`, `branding`, `browser-sniffer`, `fhir`, `scopes`, `shared-structures`, `telemetry`, …). Each is a `<name>-core` plus optional platform adapters (`-react`, `-rust`, `-tauri`/`-tauri-js`, `-node`, `-web`); a slice of one package is that package directly in `slices/` (`navigation-core`, `persistence-rust`, …). The full list is in [slices/AGENTS.md](./slices/AGENTS.md)
- **`scripts/`** — Shared check/build scripts (e.g. `scripts/checks/rust.sh`)
- **`docs/`** — Project documentation ([four-kinds convention](./docs/Documentation/Explanation.md))

Package versions are governed by the pnpm workspace catalog in `pnpm-workspace.yaml` (which is authoritative for workspace membership — the npm `workspaces` field in `package.json` is not used).

See [slices/AGENTS.md](./slices/AGENTS.md) for the slice layering rules.

## Common Commands

All workflow runs through `vp`:

```bash
vp run dev           # Start EVERY package's dev server in parallel (not just marketing-site-web)
vp run ready         # fmt + lint + lint:comments + lint:docs + pack + test:all — full pre-PR check
vp test              # Run Vitest across all packages (Vitest projects mode wired in root vite.config.ts)
vp run test:all      # Run the full Vitest test pass
vp run pack          # Build the monorepo (no root `build` script exists)
vp check             # Format + lint + typecheck
vp install           # Install/sync dependencies
vp fmt               # Format with Oxfmt
vp lint              # Lint with Oxlint (add --type-aware for type-aware rules)
```

All packages use Vitest via Vite+. Run `vp test` from the workspace root (Vitest projects mode honors per-package configs) or from any package directory; `vp run test:all` runs the full Vitest pass.

For the full Vite+ command surface and pitfalls, see the Vite+ block at the bottom of [AGENTS.md](./AGENTS.md).

## Dev-Server Ports

The apps with a debug-only "(Dev)" homescreen tile pin their vite dev server to
a port from `dev-app-ports.json`. `devAppServer(id)` in the root
`vite.config.base.ts` is the **only** TypeScript reader of that file — an app
config spreads it into `server` (or `preview`) rather than parsing the JSON
itself. The Rust side embeds the same file in `apps-rust/src/dev_seed.rs`. See
[apps/AGENTS.md](./apps/AGENTS.md#dev-server-ports).

## Code Style and Conventions

The [Style Guide](./docs/Style/Style%20Guide%20Reference.md) is the full statement of how code, designs and PRs are expected to look, from where a package lives down to how a boolean is named. The rules below are the mechanical subset.

### TypeScript

- **Strict mode enabled**: All packages use TypeScript strict mode
- **Explicit parameter types**: Always type function parameters
- **Infer return types**: Let TypeScript infer return types when obvious
- **Use Effect Schema**: For runtime validation in cross-slice and slice-core packages
- **No `any` / `@ts-ignore` / `@ts-expect-error` / unsafe casts** — see [AGENTS.md](./AGENTS.md) for the narrow exceptions

### Formatting

`vp fmt` runs Oxfmt with project defaults. Run before committing.

- **Format and check from the repo root**, scoping by path (`vp fmt slices/x`). From a package directory `vp` reads that package's `vite.config.ts`, which has no `fmt` rules, so oxfmt falls back to its defaults and rewrites correct files into the wrong style. (`vp test` from a package directory is fine.)
- **A generated single-line data file** (a compact JSON catalog) goes in the root `vite.config.ts`'s `fmt.ignorePatterns`, or formatting explodes it into thousands of lines.
- **Plain `.js` files are type-linted too**, even a browser asset a Rust crate `include_str!`s: type parameters with JSDoc (`@param {string} x`), and load the script as `type="module"` rather than an IIFE so its helpers can sit at top level.

### Naming Conventions

- **PascalCase**: Types, interfaces, classes, React components, Effect Tags
- **camelCase**: Variables, functions, properties
- **PascalCase for files**: Component files (`NavHeader.tsx`)
- **camelCase for files**: Utility files (`clientRuntime.tsx`)
- **npm packages**: scoped `@wildflowerhealthio/<name>`, where `<name>` is the package's folder. Everything else that names a package (folders, `dev-app-ports.json` keys, Sentry tags, DSN variables, Rust crates, prose) uses the unscoped `<name>`

### Import Organization

Order imports as follows:

1. React and React-related libraries
2. Third-party libraries
3. Effect-TS imports
4. Workspace package imports — `global/` shared utilities and other slices' packages, imported by package name (e.g. `@wildflowerhealthio/fhir-r4/http-api-definition`)
5. Current slice's `-core` imports
6. Local utility imports
7. Relative imports
8. Type imports (if using `import type`)

### Test imports

Always import test utilities from `vite-plus/test`, not `vitest`:

```ts
import { describe, expect, it } from 'vite-plus/test'
```

## Testing Guidelines

For comprehensive testing documentation, see [docs/Testing/](./docs/Testing/Testing%20Reference.md).

- [Unit Testing How-To](./docs/Testing/Unit%20Testing%20How-To.md) — Case-based tests, Effect patterns, FHIR schemas
- [Property Testing Reference](./docs/Testing/Property%20Testing%20Reference.md) — Arbitraries, verified mocks, MECE assertions
- [React Testing Reference](./docs/Testing/React%20Testing%20Reference.md) — Components, hooks, mocking
- [Integration Testing How-To](./docs/Testing/Integration%20Testing%20How-To.md) — VCR-style HTTP record/playback

### Quick Summary

- Use **Vitest via Vite+** for all packages. Run `vp test` from the workspace root (Vitest projects mode honors per-package configs) or from any package directory.
- `vp run test:all` runs the full Vitest pass
- Test files alongside source: `*.test.ts`
- **Property-based testing first** with `fast-check` and `Arbitrary.make(Schema)`

## Package-Specific Guidelines

Each top-level directory has its own `AGENTS.md` covering scope and rules:

- [apps/AGENTS.md](./apps/AGENTS.md) — Apps compose slice packages; no business logic
- [global/AGENTS.md](./global/AGENTS.md) — Project-agnostic utilities; no Wildflower-specific assumptions
- [slices/AGENTS.md](./slices/AGENTS.md) — Slice layering: `-core` is pure, platform adapters depend on `-core`

Two `vp pack` traps hold in any package:

- A package may import its own subpath (`import { x } from 'self-name/sub'`): with `platform: 'neutral'` and `exports: false` the pack keeps it external and Node's self-reference resolves it. Ignore the "Could not resolve" warning rather than switching to a relative `../dist` path.
- A `tsconfig.json` `include`/`files`/`references` entry with a `..` path into a sibling package widens the program, and `vp pack`'s tsgo dts then writes stray `.d.ts` into the sibling's `dist`.

## Effect-TS Patterns

See [Effect Patterns Reference](./docs/Effect/Patterns%20Reference.md) for repository pattern, generators, error wrappers, and Layer composition.

## Dependency Management

### Adding Dependencies

1. Run `vp add <package>` from the relevant package directory
2. Use workspace references for internal dependencies
3. Keep dependencies minimal
4. Avoid version conflicts across packages

Never hand-merge a `pnpm-lock.yaml` conflict: take either side (`git checkout --ours pnpm-lock.yaml`), run `vp install` from the root, then `git add` it again.

Dependency versions are governed by the pnpm **catalog** in `pnpm-workspace.yaml` (`catalogMode: prefer`) plus the `overrides:` block in the same file. Prefer `catalog:` references so a version is pinned in one place. See [Version Override Explanation](./docs/Dependencies/Version%20Override%20Explanation.md) for when to add or remove an override.

### Bumping Dependencies

A semver patch can still break, so read the upstream diff. A green Dependabot lockfile is not evidence either way: move lockstep pins together (the helios crates), regenerate the lock (`vp install`, `cargo update -p`), build, and probe the types. A typings file that imports a module missing from the tarball resolves to `any` with no error.

### Peer Dependencies

For shared libraries (React, etc.), use peer dependencies:

```json
{
  "peerDependencies": {
    "react": "^19.1.0"
  }
}
```

## Git Workflow

1. Create a feature branch named `username/description` (e.g., `ruthmarks/add-fhir-server`)
2. Make focused, incremental changes
3. Write descriptive commit messages
4. Run `vp run ready` before committing
5. Open a pull request
6. Address review feedback

### Rebasing and review threads

- After a predecessor landed as a squash merge, replay only the later commits: `git rebase --onto origin/main <dropped-commit> <branch>`.
- Replying to a review comment is REST (`POST /repos/{o}/{r}/pulls/{n}/comments/{id}/replies`); resolving its thread is GraphQL only (`resolveReviewThread`, thread ids from `pullRequest.reviewThreads` joined on `comments.nodes[0].databaseId`).

### Parallel agents sharing one checkout

Run `git worktree list` before a checkout or rebase: the branch may be checked out in another worktree, so work there with `git -C <path>`.

Run parallel agents in **separate worktrees** — one branch each, one index each — via `.devcontainer/wf-worktree.sh new <branch> [<base>]` (see [Parallel Worktrees](./CLAUDE.md#parallel-worktrees-devcontainer) in CLAUDE.md). Isolated indexes make the hazard below impossible.

If parallel workstreams do share a single checkout (and index), commit with an explicit pathspec every time: `git commit -- <your-paths>`. A bare `git add <paths> && git commit` commits the **whole index**, and `git commit -- <paths>` is the only form that restricts a commit to the listed paths. This matters because `git mv` **stages the rename immediately** (unlike content edits, which stay unstaged): a concurrent workstream's already-staged renames ride along in your commit even though you added no path under them. The committed tree then holds renamed files whose `mod` declarations — unstaged content edits — never made it in, so `HEAD` doesn't compile. The tell is renames from a crate you never touched showing up in your commit's file stat.

Recovery, before pushing: `git reset --soft <base>`, `git restore --staged <the-other-workstream's-paths>`, then re-commit with an explicit `git commit -- <your-paths>` pathspec.

### Git Hooks

The `prepare` script installs the hooks via `vp config`, so a plain `git commit` runs real work — don't kill one that looks "hung". The **pre-commit** hook runs `vp run pack; vp staged`, where `vp staged` maps `*` → `vp check --fix`, `*.md` → `lint:docs`, `*.{rs,toml}` → `rust.sh pre-commit`. There is **no pre-push hook** — running tests before a push is the pusher's responsibility.

`vp staged` runs its per-glob tasks concurrently and kills the survivors when one fails, so a failed commit whose summary reads `✖ Task killed: vp check --fix` names the **victim**, not the culprit. When Rust files are staged the real failure is usually `rust.sh pre-commit`'s `cargo fmt --check` printing "Diff in …" blocks further up the output; `vp check --fix` passing on its own while the commit keeps failing is the tell. Run `cargo fmt`, restage, and commit — and scroll up past the kill line for the actual diffs. Two adjacent gotchas: a standalone `vp check --fix` can reformat files after you staged them (restage before retrying), and a background `cargo check` run during a commit contends with the hook's `rust.sh` on the cargo target lock.

## CI/CD

PRs run formatting, linting, type checking, and tests. Ensure `vp run ready` passes locally before opening a PR.

## Questions?

- Check directory-level `AGENTS.md` files for layer-specific guidelines
- Consult the FHIR R4 specification for clinical data models
- Check the [Learnings Inbox](./docs/Agents/Learnings%20Inbox.md) for recent gotchas

## Summary

- **Drive everything through `vp`** — never invoke pnpm/npm/yarn directly
- **Slice cores are pure** — platform adapters depend on `-core`, never the reverse
- **Use Effect-TS** for composable, type-safe operations
- **Test thoroughly** — property-based first, with `fast-check` and `Arbitrary.make(Schema)`
- **Keep it clean** — minimal dependencies, clear separation of concerns
