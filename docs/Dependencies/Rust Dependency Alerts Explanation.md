# Rust Dependency Alerts Explanation

Two checks report on the Rust dependency tree. This doc explains how they differ, what holds parts of that tree in place, and each open alert: what the advisory is, whether it reaches us, and what it waits on.

## Two reports, two databases

**cargo-deny** runs on every PR that touches Rust (the `rust-deny` job, "Rust Dependency Check", in `.github/workflows/ci.yml`) against the [RustSec](https://rustsec.org) database. [deny.toml](../../deny.toml) configures it: a matching advisory fails the job unless its id is in `ignore`, and every entry there carries a comment saying why the risk is tolerable and what would let it go. cargo-deny reports `advisory-not-detected` for an ignore that no longer matches anything, which is the cue to delete the entry. It also refuses yanked crates. Run it locally with `cargo deny check advisories` (`cargo install cargo-deny`).

**Dependabot alerts**, on the repository's Security tab, come from the [GitHub Advisory Database](https://github.com/advisories) and match the versions in `Cargo.lock`. That database is broader than RustSec, so the alert list can be longer than the `ignore` list: an advisory RustSec carries as a vulnerability fails cargo-deny, one RustSec carries as informational (an "unsound" entry, say) or not at all leaves cargo-deny green. Nothing in the repo configures alerts; `.github/dependabot.yml` configures version-update PRs only. An alert closes on its own once the lockfile stops matching its range. Until then it stays open, or is dismissed on GitHub with a reason and a comment.

## What holds a crate in place

**The helios crates move together.** The helios crates behind the FHIR server (`helios-rest`, `-persistence`, `-auth`, `-fhir`, `-ui` and `-audit`) are exact-pinned to one release in [fhir-r4-rust](../../apps/host/wildflower-server/fhir-r4-rust/Cargo.toml) and [wildflower-server-rust](../../apps/host/wildflower-server/wildflower-server-rust/Cargo.toml), and depend on each other, and on the rest of the family, at `^` of that same version, so one pin can't move without the others. Their own requirements reach into the rest of the tree:

- `rusqlite` 0.41, which links `libsqlite3-sys` 0.39. A build links one `libsqlite3-sys`, so the workspace's own `rusqlite` and `diesel` (root [Cargo.toml](../../Cargo.toml)) stay on versions that accept the one helios asks for, and move with it.
- `jsonwebtoken` ^9, a second copy beside the authorization server's 10.
- `serde` ^1.0.228 and `serde_json` ^1.0.157, which leave both free to move.

**Tauri moves with its npm packages.** Tauri fails the build when a crate's major.minor differs from its npm package's, so both sides move in one PR (#1072). No manifest holds the crates on their 2.11-era minors: each asks for `tauri = "2"`. [`.github/dependabot.yml`](../../.github/dependabot.yml) does, by ignoring minor updates of `tauri` and `tauri-*` on the cargo side and of `@tauri-apps/*` on the npm side. `wry`, `tao` and the gtk bindings are no crate's direct dependency here, and move only when a Tauri crate asks for a newer one. A `cargo update` run by hand is not held: name the crates it moves with `-p`, since a bare one takes `tauri` 2.13 and everything under it.

The symptom of a hold in the manifests: `cargo update -p <crate>` leaves the crate `Unchanged` although `--verbose` shows a newer version available. `cargo update -p <crate> --precise <version>` then names the requirement that refuses it in its conflict message.

## Open alerts

| Alert                                                                          | Crate in `Cargo.lock`                                                                                | Fixed in | What it waits on                                                                                                                                                                                |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [#26](https://github.com/wildflowerhealthio/Wildflower/security/dependabot/26) | `jsonwebtoken` 10.2.0 (ours, authorization-server-rust) and 9.3.1 (`helios-auth`, `-rest` and `-ui`) | 10.3.0   | Ours is free to move, and waits on a change of its own to the token library. The helios crates ask for `jsonwebtoken ^9`, so their copy, and the alert with it, stays until helios moves to 10. |
| [#51](https://github.com/wildflowerhealthio/Wildflower/security/dependabot/51) | `serde_with` 3.14.1, via `tauri-utils` 2.11 (`tauri` 2.11)                                           | 3.21.0   | Nothing holds it: `tauri-utils` asks for `serde_with ^3`. It waits on a `cargo update -p serde_with`.                                                                                           |
| [#25](https://github.com/wildflowerhealthio/Wildflower/security/dependabot/25) | `glib` 0.18.5, via `gtk` 0.18 (`tauri` and `wry` on Linux)                                           | 0.20.0   | `gtk` 0.18 asks for `glib` 0.18, and `tauri` 2.11 and `wry` 0.55 ask for `gtk` 0.18. It moves with the Tauri crates (#1072).                                                                    |

None of the three reaches us:

- **jsonwebtoken (#26), type confusion in claim validation.** A registered claim given the wrong JSON type (a string `exp`, say) is skipped rather than rejected, unless the claim is in `required_spec_claims`. Our verifier ([access_token/verify.rs](../../apps/host/wildflower-server/authorization-server-rust/src/domain/access_token/verify.rs)) builds `Validation::new(Algorithm::RS256)`, which keeps `exp` required by default, sets issuer and audience, and does not validate `nbf`. Claims are read only from a token whose RS256 signature verifies against one of our own signing keys, and our minting writes numeric claims, so a malformed claim cannot arrive in a token the verifier accepts. The FHIR server hands every bearer to that same verifier ([fhir-r4-rust's Capability Statement](../../apps/host/wildflower-server/fhir-r4-rust/docs/Capability%20Statement.md#auth-is-off-unless-a-verifier-is-given)), so the helios copy validates no token.
- **serde_with (#51), panic in the `KeyValueMap` serializer** on an empty entry. `tauri-utils` is the only dependent, and it uses `serde_with` for `skip_serializing_none` alone; nothing in the tree serializes through `KeyValueMap`.
- **glib (#25), unsound `VariantStrIter`.** A GVariant string-array iterator wrote through a shared reference; in optimised builds the result is a NULL dereference, a crash rather than a usable primitive. Only the Linux desktop build links `glib`, through `gtk` and `webkit2gtk`, and no Wildflower crate calls it directly.

## When another alert cannot move

Check the blocker with `cargo update -p <crate> --precise <fixed version>`, and read the advisory for the path it needs. If the risk is tolerable, dismiss the alert on the Security tab (or with `gh api -X PATCH repos/wildflowerhealthio/Wildflower/dependabot/alerts/<n> -f state=dismissed -f dismissed_reason=tolerable_risk -f dismissed_comment='…'`) with a comment that points here, and add it to the table above. If RustSec carries the advisory too, cargo-deny fails as well: add its id to `ignore` in `deny.toml` with the same reasoning in the comment, and drop the entry when cargo-deny reports `advisory-not-detected`.
