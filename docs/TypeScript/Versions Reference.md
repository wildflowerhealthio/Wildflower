# TypeScript Versions Reference

The workspace installs two TypeScripts from the catalog in [pnpm-workspace.yaml](../../pnpm-workspace.yaml):

| Catalog entry  | Version                           | What it is                                                                                                  |
| -------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `typescript`   | `5.9.3`                           | The JavaScript compiler, with the JS compiler API (`import ts from 'typescript'`)                           |
| `typescript-7` | `npm:typescript@7.1.1-rc` (alias) | The native (Go) compiler. Its npm package ships a `tsc` binary and its own API, not the 5.x JS compiler API |

## Which tool uses which

| Tool                                                                      | TypeScript                      | Why                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vp check` / `vp lint` type-aware rules and typecheck                     | 7, bundled in `oxlint-tsgolint` | tsgolint compiles TypeScript 7 into its own binary and reads neither package. Its version moves with vite-plus.                                                                                                                                                            |
| `.d.ts` emit in `vp pack` (`dts: tsgoDts`)                                | 7 (`typescript-7`)              | `tsgoDts` in [vite.config.base.ts](../../vite.config.base.ts) hands the dts generator the `typescript-7` package (`tsgo.moduleUrl`); the generator loads its declaration-emit API (`typescript/async`), which needs 7.1. The generator's own default is bare `typescript`. |
| `tsc` in app `build` scripts (`tsc && vp build`)                          | 7 (`node_modules/.bin/tsc`)     | Type-check only (`noEmit`). About 5× faster than 5.9 on these apps.                                                                                                                                                                                                        |
| `lint:comments` (ESLint with `typescript-eslint`, `tsdoc/syntax`)         | 5 (`typescript`)                | The parser calls the JS compiler API. `typescript-eslint` peers on `<6.1.0`.                                                                                                                                                                                               |
| ES5 lowering in [pebble-pkjs](../../global/pebble/pebble-pkjs/src/es5.ts) | 5 (`typescript`)                | Calls `ts.transpileModule` with `target: ES5`. TypeScript 7 has no ES5 target, and neither has rolldown/oxc.                                                                                                                                                               |
| Editor tsserver and `@effect/language-service`                            | 5 (`typescript`)                | The language-service plugin loads into tsserver through the JS API. Point the editor at the workspace's `node_modules/typescript`.                                                                                                                                         |

## How the two copies are laid out

- `node_modules/typescript` is 5.9.3, so every `import 'typescript'` and every `typescript` peer resolves to 5.x.
- `node_modules/typescript-7` is 7.1.1-rc. Only the dts generator loads it, from the URL `tsgoDts` gives it.
- `node_modules/.bin/tsc` is TypeScript 7. Both packages are named `typescript` and ship a `tsc` bin; when two packages of the same name ship one bin, pnpm links the higher version.
- Every package that declares `typescript-7` also declares `typescript`. pnpm can satisfy a `typescript` peer with the aliased 7.1.1-rc when it is the only `typescript` a package declares, which would put TypeScript 7 under `typescript-eslint` and split peer variants.

## Updating

- Dependabot ignores `typescript` majors ([.github/dependabot.yml](../../.github/dependabot.yml)), so bare `typescript` stays on 5.x until the JS-API tools above support something newer.
- `typescript-7` is on the 7.1 release candidate (`7.1.1-rc`, npm's `rc` tag), because vite-plus's `.d.ts` emit needs 7.1 and 7.1 has no stable release yet. When `npm view typescript dist-tags` shows a 7.1 `latest`, move the alias to it by hand: Dependabot doesn't update `npm:` alias entries in the catalog (as with the `vite` alias in [Bumping vite-plus How-To](../Dependencies/Bumping%20vite-plus%20How-To.md)), so nothing will propose it. The bootstrap scripts install the global `typescript` at the version `pnpm-lock.yaml` resolves for it (see [Bumping vite-plus How-To](../Dependencies/Bumping%20vite-plus%20How-To.md)).
- After moving either entry, run `vp run pack` and compare a few packages' `dist/*.d.ts` against the previous build.

## See Also

- [TypeScript CI Build Cache Explanation](./CI%20Build%20Cache%20Explanation.md) — the `vp run pack` cache
- [Version Override Explanation](../Dependencies/Version%20Override%20Explanation.md) — peer variants and the hoisted root slot
