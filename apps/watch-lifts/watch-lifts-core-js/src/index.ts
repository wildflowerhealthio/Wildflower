/**
 * The pure core of WatchLifts' phone side, with no DOM and no platform
 * imports: what the settings page edits — the lifters' names and each one's
 * weight at each exercise — and what the watchapp's PebbleKit JS does with
 * what the page saves. Where the page may hand the settings back to is
 * `pebble-configuration`'s.
 *
 * Every module is a namespace, imported as `* as Name` inside the package and
 * re-exported under that name here:
 *
 * - {@link LiftSettings} — the settings as the page edits and saves them,
 *   Effect Schemas, and their JSON.
 * - {@link Lifts}, {@link PhoneSettings} and {@link Session} — the PebbleKit JS half, also
 *   exported alone, free of Effect, as `watch-lifts-core-js/pkjs`.
 *
 * @packageDocumentation
 */
export * as LiftSettings from './lift-settings.ts'
export { Lifts, PhoneSettings, Session } from './pkjs.ts'
