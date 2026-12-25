# AGENTS.md — apps/watch-lifts/watch-lifts-web

The settings page of the [WatchLifts](../watch-lifts-watchapp/README.md) Pebble
watchapp: the two lifters' names, a table of each one's weight at every
exercise, and a save that sends them to the watch as a new session. It is served from its own origin on GitHub Pages
(<https://watch-lifts.wildflowerhealth.io/>). The Pebble phone app opens it; there is no sign-in.

`apps/fhir-sync-pebble/fhir-sync-pebble-web` is the template for the shape (a relative `base`,
one `index.html` entry, a build into the package's own `dist/`). What differs:
no SMART, no router, no TanStack Query, and no `ReturnTargetStore`, because
nothing navigates away before the save.

## Layout

- `main.tsx` — restores a GitHub Pages 404 redirect, reads the page's inputs
  from its URL (`page-url.ts`) and mounts the page.
- `page-url.ts` — `readPageUrl`: the names and weights in the `weights` query
  parameter (`LiftSettings.fromJson`), else `LiftSettings.DEFAULT`, and `return_to` as a
  `ReturnTarget` (`pebble-configuration`), else the guide's `pebblejs://close#`.
- `weights-page.tsx` — the page: the table, one row per exercise and one column
  per lifter, headed by a text input for the lifter's name, each cell a text
  input labelled with its lifter and exercise; or, for a foreign `return_to`,
  a refusal banner and no save.
- The decisions live in [`watch-lifts-core-js`](../AGENTS.md)
  (`PhoneSettings`, the exercises, the bar and the maximum weight;
  `LiftSettings`, the settings' Schemas and JSON; `Session`, the session id)
  and
  [`pebble-configuration`](../../../global/pebble/pebble-configuration/README.md)
  (`ReturnTarget`).

The npm package is `watch-lifts-web`, and its slug is `watch-lifts`
(`APP_SLUGS.watchLifts`). It is not a SMART app, so it has no
nav link, no app description, no OAuth client and no homescreen tile.

## The Pebble configuration handoff

1. The watchapp's PebbleKit JS opens the page with the current names and
   weights as `?weights=<JSON>` (`PhoneSettings.configurationUrl`), and the
   phone app adds `return_to`.
2. Save checks the names and the whole table against `LiftSettings.Schema`,
   mints the session's id (`Session.idOfBytes` over `crypto.getRandomValues`)
   and navigates to `ReturnTarget.handoffUrl(returnTarget,
   LiftSettings.toSavedJson(...))`. Every save is a new session to the watch.

## Traps

- **`return_to` is allow-listed.** Only the `pebblejs:` scheme and loopback
  `http(s)` (the `pebble` tool's emulator configuration server) decode as a
  `ReturnTarget`. Anything else shows a refusal and offers no save.
- **A cell is text until Save.** The inputs are `type="text"` with
  `inputMode="numeric"`, so a half-typed value is never rewritten. Save reads
  only digits as a number; anything else, a decimal included, fails the Schema,
  and the banner names every failing cell.
- **A name is trimmed at Save, and must not be blank.** The watch shows the
  first 11 bytes of its UTF-8 (`Session.LIFTER_NAME_BYTES`), cut at a
  character; the page says so and refuses no length.
- **A bad `?weights=` falls back to the defaults** without a message: the
  PebbleKit JS only ever writes valid settings. Weights without names, as an
  installed earlier watchapp writes them, are such a value.

## Development

`vp run -F @wildflowerhealthio/watch-lifts-web dev` serves on the port
`dev-app-ports.json` pins for `watch-lifts-dev` (5197). Append
`?return_to=http://localhost:<port>/` to try the handoff without a phone. For
`pebble emu-app-config` against it, point `CONFIGURATION_URL` in
`apps/watch-lifts/watch-lifts-watchapp/pkjs/src/index.ts` at the dev server.

`vp test` for this package needs the workspace-local binary
(`node_modules/.bin/vp`) — the global `vp`'s bundled vitest cannot resolve
jsdom.

## References

- [apps/watch-lifts/watch-lifts-watchapp README](../watch-lifts-watchapp/README.md) — the watchapp and the
  settings hand-off
- [apps/watch-lifts AGENTS.md](../AGENTS.md) — the umbrella, and the core
- [apps/fhir-sync-pebble/fhir-sync-pebble-web AGENTS.md](../../fhir-sync-pebble/fhir-sync-pebble-web/AGENTS.md) —
  the template app
- [apps/wildflower-site AGENTS.md](../../wildflower-site/AGENTS.md) — how the sites are
  published
