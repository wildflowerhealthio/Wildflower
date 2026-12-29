/**
 * The part of WatchLifts' core the watchapp's PebbleKit JS runs: the settings
 * page's settings decoded and kept, the session sent to the watch, and the
 * finished workouts the watch sends back kept until the page has written
 * them.
 *
 * @remarks
 * Its own entry point because the phone's JavaScript runtime is ES5: nothing
 * reachable from here may import Effect or any other module that needs ES2015
 * at run time, or use an ES2015 library method. Its modules import nothing
 * from the rest of the package, not even types, which keeps the watchapp's
 * type-check against ES5's library small. That build
 * (`apps/watch-lifts/watch-lifts-watchapp/pkjs`) lowers the syntax to ES5 and fails on an ES2015
 * method or global.
 *
 * - {@link PhoneSettings} — what the phone keeps, the page's URL pre-filled
 *   with the settings, and the session they make.
 * - {@link Session} — the session, its caps, the watch's message and the
 *   sessions sent.
 * - {@link FinishedWorkout} — a finished workout from the watch, decoded and
 *   kept beside its session, and the answer the watch waits for.
 *
 * @packageDocumentation
 */
export * as FinishedWorkout from './finished-workout.ts'
export * as PhoneSettings from './phone-settings.ts'
export * as Session from './session.ts'
