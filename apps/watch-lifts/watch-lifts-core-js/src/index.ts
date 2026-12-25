/**
 * The pure core of WatchLifts' phone settings, with no DOM and no platform
 * imports: what the settings page edits — every person's weight at every
 * exercise — the session it sends, made from each lifter's Strength record,
 * and what the watchapp's PebbleKit JS does with what the page saves. Where the page may hand the settings back to is
 * `pebble-configuration`'s.
 *
 * Every module is a namespace, imported as `* as Name` inside the package and
 * re-exported under that name here:
 *
 * - {@link LiftSettings} — the weights as the page edits them, an Effect
 *   Schema, and their JSON.
 * - {@link LiftingSession} — who is lifting and the workout due on each
 *   lifter's record, as the page sends it.
 * - {@link WorkoutDue} — what one lifter's record says about the workout due,
 *   and which sessions the chosen lifters can be sent as.
 * - {@link SessionHandoff} — the JSON the page hands back with a session.
 * - {@link Lifts} and {@link PhoneSettings} — the PebbleKit JS half, also
 *   exported alone, free of Effect, as `watch-lifts-core-js/pkjs`.
 *
 * @packageDocumentation
 */
export * as LiftSettings from './lift-settings.ts'
export * as LiftingSession from './lifting-session.ts'
export * as SessionHandoff from './session-handoff.ts'
export * as WorkoutDue from './workout-due.ts'
export { Lifts, PhoneSettings } from './pkjs.ts'
