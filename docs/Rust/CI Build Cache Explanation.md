# CI Build Cache Explanation

Why every GitHub Actions job that runs cargo names its build environment with a
`cache-shared-key`, which jobs share one cache entry, and why the rest can't, plus
how the GTK/webkit system packages those jobs install are cached.

## What the cache key is made of

Each cargo job sets up its toolchain with `actions-rust-lang/setup-rust-toolchain`,
which wraps `Swatinem/rust-cache`. That action caches `~/.cargo/registry`,
`~/.cargo/git`, `~/.cargo/bin` and the workspace `target/` under a key built from:

```text
v0-rust-<cache-shared-key>-<os type>-<os arch>-<env hash>-<lock hash>
```

- **env hash** — `rustc -vV` plus every `CARGO*`, `CC*`, `CFLAGS*`, `CXX*`,
  `CMAKE*` and `RUST*` environment variable. Differing `rustflags` fork the key
  on their own.
- **lock hash** — the root `Cargo.lock`, every workspace manifest, and
  `rust-toolchain.toml`.
- **restore key** — everything up to and including the env hash. A lockfile bump
  therefore still restores the previous entry and recompiles only what moved.

Two things the key does **not** capture, both of which the scheme has to handle
by hand:

- **The runner image version.** `ubuntu-latest` and `ubuntu-22.04` both record
  `Linux`, so two jobs on different Ubuntu images must not share a key or they
  mix artifacts linked against different glibc versions.
- **Which jobs are allowed to reuse each other's artifacts.** That is exactly
  what `cache-shared-key` decides: jobs sharing a value share an entry.

## The shared keys

| Key                   | Jobs                                                                                              | Environment                                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `workspace-linux-dev` | `ci-rust.yml` → `lint`, `test`; `rust-cache-warm.yml` → `warm`                                    | Full workspace, `ubuntu-latest`, dev profile, default rustflags                                                              |
| `release-macos`       | `tauri-release-publish.yml` → `build` (macOS)                                                     | Release profile, `x86_64`/`aarch64-apple-darwin` for the universal app                                                       |
| `release-windows`     | `tauri-release-publish.yml` → `build` (Windows)                                                   | Release profile, `windows-latest`                                                                                            |
| `release-linux`       | `tauri-release-publish.yml` → `build` (Linux)                                                     | Release profile, `ubuntu-22.04` — a different image from CI's                                                                |
| `release-ios`         | `tauri-release-publish.yml` → `build-ios`                                                         | Release profile, `aarch64-apple-ios`                                                                                         |
| `release-android`     | `tauri-release-publish.yml` → `build-android`; `ci-android.yml` → `bundle` (saves on `main` only) | Release profile, `aarch64-linux-android`/`armv7-linux-androideabi`                                                           |
| `check-android`       | `ci-android.yml` → `check` (saves on `main` only)                                                 | `cargo check` of `host-app`, dev profile, `aarch64-linux-android`, the NDK's clang, clang++ and `llvm-ar` as `CC`/`CXX`/`AR` |
| `release-relay`       | `deploy-relay.yml` → `build`                                                                      | Release profile, `wildflowerhealthio-relay-server` only, `ubuntu-24.04`                                                      |
| `registry-linux`      | `tauri-release-prepare.yml` → `prepare`                                                           | No compile at all; `cache-targets: false`, registry and git only                                                             |

Every one of them pins `cache-on-failure: true` — also the action's own default,
stated outright because the scheme depends on it: a red run still saves the
dependency layer instead of making the next run recompile the world to reach the
same failure.

The release keys stay separate because their artifacts genuinely aren't
interchangeable — release profile rather than dev, per-platform rustflags, extra
target triples, and for Linux a different runner image. `check-android` is
separate from both `release-android` and `workspace-linux-dev`: dev profile
like the latter, but an Android target, and check-only metadata rather than
built libraries. Its `CC_aarch64_linux_android` names the NDK by its pinned
version, so a new NDK pin starts a new entry. iOS keeps its own key
even though it shares `macos-latest` with the desktop macOS build: its
`aarch64-apple-ios` artifacts are disjoint from that job's `*-apple-darwin`
ones, and the two jobs run concurrently, so one key would make them race to save
mutually incomplete target directories.

`registry-linux` exists because `cargo set-version` rewrites manifests and
re-resolves the lockfile without compiling anything. It needs the registry
index, not a multi-GB `target/` download.

The `rust-deny` job in `ci.yml` and `advisories-rust.yml` configure no cache at
all: `cargo-deny-action` runs in its own container and compiles nothing.

## Why the default branch has to warm the cache

GitHub scopes Actions caches per ref. A run on a pull request can **restore** a
cache saved on its base branch, but never one saved by another pull request, and
its own saves land in that pull request's scope.

`ci-rust.yml` is a pre-merge gate that runs on `pull_request` only. Nothing else
writes to `main`'s scope, so without help every new pull request pays a cold
dependency compile. `rust-cache-warm.yml` closes that: it runs on `main`
whenever the dependency graph moves (`Cargo.lock`, any workspace manifest,
`rust-toolchain.toml`) and saves under `workspace-linux-dev`. Its `paths` list
the root `Cargo.toml` both bare and under `**/`: a `**/`-prefixed pattern is not
guaranteed to match a root-level file, and that manifest's `[workspace.lints]`
and `[workspace.dependencies]` feature lists fork the lock hash without
necessarily moving `Cargo.lock`. `ci.yml`'s `rust` filter lists both spellings
for the same reason.

It reproduces `ci-rust.yml`'s environment exactly — same runner image, same
toolchain action with no extra `CARGO*`/`RUST*` env or rustflags, same
GTK/webkit libs, same stubbed bundles — because anything that differs there
would fork the env hash and leave the two jobs with separate entries anyway.
It compiles through `scripts/checks/rust.sh build-all`, which reuses
`clippy-all`'s `--workspace --all-targets --all-features` selection — a superset
of the targets the `test-shard` runs build: feature unification and target
selection are part of an artifact's fingerprint, so a warm-up that differed on
either would cache artifacts CI then rebuilds. That is also why each test shard
builds the whole workspace and narrows only which tests run: a `-p` subset
unifies dependency features differently and would recompile them.

`build-all` runs twice over that selection, `cargo build` then `cargo clippy`,
because CI reads two kinds of dependency artifact. The test shards link
against `cargo build`'s; clippy reads the check-only metadata a build never
writes. Without the clippy pass, the lint job would re-check every dependency
(about three minutes) on every run.

Within a run, only `ci-rust.yml`'s `lint` job saves; the parallel test shards
restore only (`cache-save-if: false`), so they don't race for the same
write-once key.

Two things drop the warm entry: GitHub evicts any entry untouched for 7 days,
and it evicts least-recently-used entries once the repository passes its 10 GB
cache budget. Pull-request runs save under this key into their own scopes, which
is what consumes that budget — but they are the cold entries, because every pull
request _reads_ main's, so main's stays the most-recently-used and survives.
When it does go, a `workflow_dispatch` on Rust Cache Warm rebuilds it.

A dispatch cannot _replace_ an entry, though: cache keys are write-once, and
rust-cache skips saving on an exact-key hit. So the one case a re-warm can't fix
is a stale entry under a live key — `ubuntu-latest` moving to a new image, which
the key records only as `Linux`. If restored dependency artifacts ever fail to
link after such a bump, change the `cache-shared-key` value itself (a new key
means a new entry).

The desktop and iOS release builds are deliberately not warmed. Three
release-profile Tauri builds per lockfile bump would cost far more than the
handful of cold release builds it would save. A `workflow_dispatch` publish run
from `main` does save into main's scope, so back-to-back dispatched rebuilds
hit; a run triggered by the merged release PR saves into that PR's merge-ref
scope, which no later run can read.

Android's release build is the one that is warmed: its cold build is the
slowest in CI, pull requests that change how the bundle is packaged build it,
and the release restores the same entry. `ci-android.yml` warms it itself
rather than through a separate warm-up: it also runs on pushes to `main` that
move the lock hash's inputs or the Android build's (the Gradle files, the Tauri
config, the NDK and bundle actions), and on a dispatch from `main`. Both its
jobs save there and only there (`cache-save-if: github.ref ==
'refs/heads/main'`), so pull requests restore without saving. Running the same
jobs rather than a copy keeps the environment, and so the key, identical by
construction, and the bundle built on `main` catches a merge to those inputs
that breaks packaging, linking or R8 before the next release does. The publish
run keeps its own dispatch-only save.

Both jobs also cache Gradle's downloads, the wrapper's distribution and the
plugins and dependencies its build resolves, through `actions/setup-java`'s
`cache: gradle`. Its key is a hash of every `*.gradle*` and
`gradle-wrapper.properties` file, nothing Rust. Unlike the Rust cache it saves
on any branch whose key has no entry yet, but a pull request that leaves the
Gradle files alone restores `main`'s entry exactly and so saves nothing. The
two jobs keep separate Gradle caches: the bundle job also hashes
`.github/actions/build-android-bundle/action.yml`, since it downloads more than
`check` does (lintVital, bundletool) and a shared key would keep only whichever
job saved first, usually `check`.

## The Tauri system packages

The Tauri crates link against GTK and webkit, so every Linux job that compiles
them first installs the `-dev` packages through
`.github/actions/setup-tauri-linux-deps`. That is about 70 MB of `.deb` files
from the Ubuntu mirror, which usually takes half a minute but can stall for
10–15 minutes when the mirror is slow. The action caches the downloaded `.deb`
files, not the installed result, under:

```text
tauri-apt-<image os>-<image version>-<runner arch>-<package list hash>
```

- **Image version** — `ImageVersion` from the runner, such as `20260927.320`.
  The cached files are exactly the packages the saving runner lacked, at the
  versions its package index named at download time. A different image could have other
  packages preinstalled, so it gets its own entry. A new image is a cold install.
- **Package list hash** — the list lives only in the action, so adding a package
  forks the key.

The cold install downloads straight into the cached directory (`apt-get
install -o Dir::Cache::Archives=…`), with a short HTTP timeout and retries so a
stalled download is cut off rather than waited on. The action saves straight
afterwards, so a failing compile doesn't lose the entry. A hit installs the
cached files with `apt-get install --no-download` and no `apt-get update`, so it
usually touches no mirror at all. It passes the same `Dir::Cache::Archives` as
the cold install: for a local `.deb` whose version the image's package index
also names, apt takes the index's copy and looks for it in the archives
directory, so without the option it finds nothing there and `--no-download`
fails.

Runners of one image version do not all have the same packages installed. Some
lack `libjson-glib-1.0-0` and `libjson-glib-1.0-common`, which the runner that
saved the entry already had, so the entry does not hold them. On such a runner
`--no-download` stops with "Unable to fetch some archives" before it installs
anything. The action then runs `apt-get update` and the same install with the
mirror allowed, under the cold install's timeout and retries, which downloads
only the packages the entry lacks. The entry itself stays as it was saved.

The same scoping applies as for the build cache. `rust-cache-warm.yml` runs the
action on `main`, so pull requests restore main's entry while its image is
current. When the warm entry is missing, or the image has moved on, a pull
request's first run installs cold and its later runs hit. The release build on
`ubuntu-22.04` uses the same action under its own image's key.

## See Also

- [TypeScript CI Build Cache Explanation](../TypeScript/CI%20Build%20Cache%20Explanation.md)
  — the same default-branch warming for the `vp run pack` outputs

- [AGENTS.md](../../AGENTS.md) — the CI gate list this scheme belongs to
- [CONTRIBUTING.md](../../CONTRIBUTING.md) — git hooks and the local checks that
  share `scripts/checks/rust.sh` with CI
