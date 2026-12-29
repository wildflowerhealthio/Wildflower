/**
 * The pure core of WatchLifts' phone side, with no DOM and no platform
 * imports: what the settings page edits — the lifters' names and each one's
 * weight at each exercise — the workout due on a lifter's Strength record and
 * the session the chosen lifters' workouts make, and what the watchapp's
 * PebbleKit JS does with what the page hands back. Where the page may hand
 * it back to is `pebble-configuration`'s.
 *
 * Every module is a namespace, imported as `* as Name` inside the package and
 * re-exported under that name here:
 *
 * - {@link LiftSettings} — the settings as the page edits and saves them,
 *   Effect Schemas, and their JSON.
 * - {@link WorkoutDue} — what one lifter's record says about the workout due,
 *   and the session the chosen lifters make.
 * - {@link WorkoutSubmission} — a waiting finished workout as Strength submits
 *   one, and what writing it puts on the lifter's record, or why it can't be.
 * - {@link PhoneSettings}, {@link Session} and {@link FinishedWorkout} — the
 *   PebbleKit JS half, also exported alone, free of Effect, as
 *   `watch-lifts-core-js/pkjs`.
 *
 * @packageDocumentation
 */
export * as LiftSettings from './lift-settings.ts'
export { FinishedWorkout, PhoneSettings, Session } from './pkjs.ts'
export * as WorkoutDue from './workout-due.ts'
export * as WorkoutSubmission from './workout-submission.ts'
