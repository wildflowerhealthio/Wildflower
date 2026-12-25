import { decodeWebviewResponse } from '@wildflowerhealthio/pebble-configuration/pkjs'

import * as FinishedWorkout from './finished-workout.ts'
import * as Session from './session.ts'

/**
 * What the watchapp's PebbleKit JS holds: the settings, the two lifters'
 * names and each one's weight at each exercise, the sessions it has sent the
 * watch and the finished workouts that came back, decoded from the settings
 * page's `webviewclosed` response or from `localStorage`; the page's URL that
 * opens pre-filled with the settings and handed the waiting workouts; and the session the settings make for
 * the watch.
 *
 * @remarks
 * A namespace module — consumers speak `PhoneSettings.afterResponse`,
 * `PhoneSettings.toStored`, `PhoneSettings.decodeStored`,
 * `PhoneSettings.configurationUrl`, `PhoneSettings.toSession`.
 *
 * The page hands back one of two things. Saved from its table of weights:
 * the settings and a session id ({@link Saved}), and PebbleKit JS makes the
 * session ({@link toSession}). Sent by a signed-in page: the session itself,
 * made from the lifters' records ({@link toSessionResponse}), which PebbleKit
 * JS could not make. Either way the session is kept whole, the last of
 * {@link Kept.sent}, and sent the watch. A signed-in page also names the
 * waiting workouts it wrote, with a session or alone
 * ({@link toWrittenResponse}).
 *
 * {@link Settings} and {@link Saved} are the shapes the settings page's
 * `LiftSettings.toJson` and `LiftSettings.toSavedJson` write:
 * `LiftSettings.Schema` and `LiftSettings.SavedSchema` are pinned to them. The
 * decode is hand-written rather than those Schemas because PebbleKit JS
 * bundles it and the phone's runtime is ES5, which Effect does not run on;
 * `phone-settings.test.ts` round-trips generated settings through the page's
 * JSON and this decode to hold the two together. This module imports nothing
 * of `LiftSettings`, not even its types, so type-checking the phone's bundle
 * never loads Effect.
 *
 * @packageDocumentation
 */

/** One exercise of the program the settings are for, as every lifter is asked for it. */
interface ProgramExercise {
  readonly exerciseId: string
  readonly name: string
  readonly sets: number
  readonly reps: number
}

/** The exercises, in the order the page lists them and the session performs them. */
const EXERCISES: ReadonlyArray<ProgramExercise> = [
  { exerciseId: 'squat', name: 'Squat', sets: 5, reps: 5 },
  { exerciseId: 'bench-press', name: 'Bench Press', sets: 5, reps: 5 },
  { exerciseId: 'bent-over-row', name: 'Bent Over Row', sets: 5, reps: 5 },
  { exerciseId: 'overhead-press', name: 'Overhead Press', sets: 5, reps: 5 },
  { exerciseId: 'deadlift', name: 'Deadlift', sets: 1, reps: 5 },
]

/** How many lifters the settings hold. */
const LIFTER_COUNT = 2

/** The heaviest weight, in whole pounds, the settings accept: three digits. */
const MAX_WEIGHT = 999

/** The empty bar every weight is loaded onto. */
const BAR_WEIGHT: Session.LoadWithUnit = { value: 45, unit: '[lb_av]' }

/** The lifters' names and each one's weight at each exercise. */
interface Settings {
  /** The name the watch shows for each lifter, trimmed and not empty; {@link LIFTER_COUNT} of them. */
  readonly lifterNames: ReadonlyArray<string>
  /**
   * Whole pounds from 0 to {@link MAX_WEIGHT}, lifter-major:
   * `weights[lifter][exercise]`, one row per {@link lifterNames} entry and one
   * column per {@link EXERCISES} entry, in their order.
   */
  readonly weights: ReadonlyArray<ReadonlyArray<number>>
}

/** The settings as the page saves them: with the id it minted for the session they make. */
interface Saved extends Settings {
  /** A `Session.Type.id`, new at every save. */
  readonly sessionId: string
}

/**
 * What PebbleKit JS keeps in `localStorage`, one value: the settings the
 * page opens pre-filled with, every session it has sent the watch, and the
 * finished workouts that came back (`FinishedWorkout.PhoneKept`). The last
 * of `sent` is the session the page last saved or sent. A session made from
 * the lifters' records holds their Patient and `ExerciseRequest` ids
 * (`Session.OfRecords`), which never leave the phone.
 */
interface Kept extends Settings, FinishedWorkout.PhoneKept {}

/** The settings before the page has saved any. */
const DEFAULT: Settings = {
  lifterNames: ['Lifter 1', 'Lifter 2'],
  weights: [
    [60, 50, 50, 50, 85],
    [65, 55, 55, 45, 85],
  ],
}

/** What is kept before the page has saved anything. */
const NOTHING_SAVED: Kept = {
  lifterNames: DEFAULT.lifterNames,
  weights: DEFAULT.weights,
  sent: FinishedWorkout.NOTHING_KEPT.sent,
  waiting: FinishedWorkout.NOTHING_KEPT.waiting,
  written: FinishedWorkout.NOTHING_KEPT.written,
}

/**
 * The query parameter the settings page reads the current settings from, as
 * the JSON `LiftSettings.toJson` writes.
 */
const PARAM = 'weights'

/**
 * The parameter the settings page reads the waiting workouts from, as the
 * JSON `FinishedWorkout.toWaitingJson` writes, in the URL's fragment: a
 * browser keeps a fragment to itself, so the lifters' ids and reps are never
 * sent to the site the page is served from.
 */
const WAITING_PARAM = 'waiting'

/** Whether `value` is a whole number of pounds the settings accept. */
const isWeight = (value: unknown): value is number =>
  typeof value === 'number' && value % 1 === 0 && value >= 0 && value <= MAX_WEIGHT

/** Whether `value` is a name the settings accept. */
const isLifterName = (value: unknown): value is string =>
  typeof value === 'string' && value !== '' && value.trim() === value

/** `row` checked as one lifter's weights, one per exercise; throws otherwise. */
const decodeRow = (row: unknown, lifter: number): ReadonlyArray<number> => {
  if (!Array.isArray(row) || row.length !== EXERCISES.length) {
    throw new Error(`Settings field weights[${lifter}] must hold ${EXERCISES.length} weights`)
  }
  const weights: Array<number> = []
  for (let exercise = 0; exercise < row.length; exercise++) {
    const weight: unknown = row[exercise]
    if (!isWeight(weight)) {
      throw new Error(
        `Settings field weights[${lifter}][${exercise}] must be a whole number from 0 to ${MAX_WEIGHT}`
      )
    }
    weights.push(weight)
  }
  return weights
}

/** `weights` checked as a row of weights for each lifter; throws otherwise. */
const decodeWeights = (weights: unknown): ReadonlyArray<ReadonlyArray<number>> => {
  if (!Array.isArray(weights) || weights.length !== LIFTER_COUNT) {
    throw new Error(`Settings field weights must hold a row for each of ${LIFTER_COUNT} lifters`)
  }
  const rows: Array<ReadonlyArray<number>> = []
  for (let lifter = 0; lifter < weights.length; lifter++) {
    rows.push(decodeRow(weights[lifter], lifter))
  }
  return rows
}

/** `lifterNames` checked as a name for each lifter; throws otherwise. */
const decodeLifterNames = (lifterNames: unknown): ReadonlyArray<string> => {
  if (!Array.isArray(lifterNames) || lifterNames.length !== LIFTER_COUNT) {
    throw new Error(`Settings field lifterNames must hold ${LIFTER_COUNT} names`)
  }
  const names: Array<string> = []
  for (let lifter = 0; lifter < lifterNames.length; lifter++) {
    const name: unknown = lifterNames[lifter]
    if (!isLifterName(name)) {
      throw new Error(`Settings field lifterNames[${lifter}] must be a name, trimmed and not empty`)
    }
    names.push(name)
  }
  return names
}

/** `value` checked as a JSON object; throws otherwise. */
const decodeObject = (value: unknown): object => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Settings must be a JSON object')
  }
  return value
}

/** `fields` checked as the settings, keeping only the fields they carry; throws otherwise. */
const decodeSettings = (fields: object): Settings => ({
  lifterNames: decodeLifterNames('lifterNames' in fields ? fields.lifterNames : undefined),
  weights: decodeWeights('weights' in fields ? fields.weights : undefined),
})

/**
 * Decodes the settings page's `webviewclosed` response — the JSON
 * `LiftSettings.toSavedJson` writes, URI-encoded (`pebble-configuration`'s
 * `decodeWebviewResponse`) — keeping only the fields {@link Saved} carries.
 * Throws when the response is not that shape.
 */
const decodeResponse = (response: string): Saved => {
  const fields = decodeObject(decodeWebviewResponse(response))
  const { lifterNames, weights } = decodeSettings(fields)
  const sessionId: unknown = 'sessionId' in fields ? fields.sessionId : undefined
  if (!Session.isId(sessionId)) {
    throw new Error(`Settings field sessionId must be ${2 * Session.ID_BYTES} hex digits`)
  }
  return { lifterNames, weights, sessionId }
}

/**
 * The session `settings` make under the id the page minted for it: both
 * lifters at every one of {@link EXERCISES}, at their weight in pounds on
 * {@link BAR_WEIGHT}. `Session.make` refuses none of what
 * {@link decodeResponse} and {@link decodeStored} accept; its refusal is
 * returned all the same.
 */
const toSession = (settings: Settings, sessionId: string): Session.Type | Session.NotOneSession =>
  Session.make({
    id: sessionId,
    barWeight: BAR_WEIGHT,
    lifters: settings.lifterNames.map((lifterName, lifter) => ({
      lifter: { name: lifterName },
      plannedExercises: EXERCISES.map(({ exerciseId, name, sets, reps }, exercise) => ({
        exerciseId,
        name,
        load: { value: settings.weights[lifter]?.[exercise] ?? 0, unit: BAR_WEIGHT.unit },
        sets,
        reps,
      })),
    })),
  })

/**
 * The response a signed-in page hands back to send `session`, made from the
 * lifters' records: JSON with the session whole in its `session` field and
 * the ids of `written` in its `written` field, which {@link afterResponse}
 * reads.
 *
 * @param written - The waiting workouts the phone can forget: on the
 *   lifters' records, or removed by the user
 */
const toSessionResponse = (
  session: Session.OfRecords,
  written: ReadonlyArray<FinishedWorkout.Id>
): string => JSON.stringify({ session, written: written.map(FinishedWorkout.idOf) })

/** {@link toSessionResponse} for a page that sends no session. */
const toWrittenResponse = (written: ReadonlyArray<FinishedWorkout.Id>): string =>
  JSON.stringify({ written: written.map(FinishedWorkout.idOf) })

/** `kept` with `settings` in place of its own, and `session` the last sent (`Session.rememberSent`). */
const withSessionSent = (kept: Kept, settings: Settings, session: Session.Type): Kept => ({
  lifterNames: settings.lifterNames,
  weights: settings.weights,
  sent: Session.rememberSent(kept.sent, session),
  waiting: kept.waiting,
  written: kept.written,
})

/**
 * `kept` with `workouts` in place of its sessions sent and finished
 * workouts: what `FinishedWorkout.receive` and `FinishedWorkout.markWritten`
 * give back, kept beside the settings.
 */
const withWorkouts = (kept: Kept, workouts: FinishedWorkout.PhoneKept): Kept => ({
  lifterNames: kept.lifterNames,
  weights: kept.weights,
  sent: workouts.sent,
  waiting: workouts.waiting,
  written: workouts.written,
})

/**
 * What the phone keeps once the page has handed `response` back, the
 * `webviewclosed` response, URI-encoded (`pebble-configuration`'s
 * `decodeWebviewResponse`):
 *
 * - {@link toSessionResponse}'s, from a signed-in page: the settings as they
 *   were, that session the last sent, and the workouts it names as written no
 *   longer waiting (`FinishedWorkout.markWritten`).
 * - {@link toWrittenResponse}'s: the same with no session.
 * - `LiftSettings.toSavedJson`'s, from the table of weights
 *   ({@link decodeResponse}): those settings, and the session they make the
 *   last sent.
 *
 * The sessions sent before, and the other finished workouts, stay. Throws
 * when the response is none of these.
 */
const afterResponse = (kept: Kept, response: string): Kept => {
  const fields = decodeObject(decodeWebviewResponse(response))
  if ('session' in fields || 'written' in fields) {
    const written =
      'written' in fields ? FinishedWorkout.decodeIds(fields.written, 'Response field written') : []
    const afterWriting = withWorkouts(
      kept,
      written.reduce<FinishedWorkout.PhoneKept>(FinishedWorkout.markWritten, kept)
    )
    return 'session' in fields
      ? withSessionSent(afterWriting, afterWriting, Session.decode(fields.session))
      : afterWriting
  }
  const saved = decodeResponse(response)
  const session = toSession(saved, saved.sessionId)
  if ('kind' in session) {
    throw new Error(`The settings don't make a session: ${JSON.stringify(session)}`)
  }
  return withSessionSent(kept, saved, session)
}

/** The `localStorage` text keeping `kept`. */
const toStored = (kept: Kept): string =>
  JSON.stringify({
    lifterNames: kept.lifterNames,
    weights: kept.weights,
    sent: kept.sent,
    waiting: kept.waiting,
    written: kept.written,
  })

/**
 * The one session `fields`, a record stored before every session sent was
 * kept, hold for `settings`: `null` when it holds none. Throws on one that is
 * not a session.
 */
const decodeSessionOfEarlierBuild = (fields: object, settings: Settings): Session.Type | null => {
  if ('session' in fields) {
    return fields.session === null ? null : Session.decode(fields.session)
  }
  // The build before sessions were kept whole kept the id of the one the settings make.
  const sessionId: unknown = 'sessionId' in fields ? fields.sessionId : null
  if (sessionId === null) {
    return null
  }
  if (!Session.isId(sessionId)) {
    throw new Error(`Stored field sessionId must be ${2 * Session.ID_BYTES} hex digits`)
  }
  const session = toSession(settings, sessionId)
  return 'kind' in session ? null : session
}

/** What a stored record gave of {@link Kept}: everything of it that decodes, and which parts did not. */
interface Decoded {
  readonly kept: Kept
  /**
   * Each part left out, as `waiting[1]` or `the settings`; empty when all of
   * it decoded. The caller keeps the stored text aside before it overwrites
   * a record with parts left out.
   */
  readonly undecodable: ReadonlyArray<string>
}

/** The settings `fields`, a stored record, hold; `null` when they are not settings. */
const decodeStoredSettings = (fields: object): Settings | null => {
  try {
    return {
      // The build before lifters had names kept the weights alone.
      lifterNames:
        'lifterNames' in fields ? decodeLifterNames(fields.lifterNames) : DEFAULT.lifterNames,
      weights: decodeWeights('weights' in fields ? fields.weights : undefined),
    }
  } catch {
    return null
  }
}

/**
 * What `fields`, a stored record, hold of sessions and finished workouts:
 * {@link toStored}'s three lists, read item by item; or, from a build that
 * kept only the session last sent, that session as the one sent, with no
 * finished workout. The session an earlier build kept by its id alone is
 * made from `settings`, so it is lost with them.
 */
const decodeStoredWorkouts = (
  fields: object,
  settings: Settings | null
): FinishedWorkout.DecodedKept => {
  if ('sent' in fields) {
    return FinishedWorkout.decodeKept(fields)
  }
  try {
    const session = decodeSessionOfEarlierBuild(fields, settings ?? DEFAULT)
    const isMadeOfLostSettings = settings === null && !('session' in fields) && session !== null
    return {
      kept: {
        sent: session === null || isMadeOfLostSettings ? [] : [session],
        waiting: FinishedWorkout.NOTHING_KEPT.waiting,
        written: FinishedWorkout.NOTHING_KEPT.written,
      },
      undecodable: isMadeOfLostSettings ? ['sessionId'] : [],
    }
  } catch {
    return { kept: FinishedWorkout.NOTHING_KEPT, undecodable: ['session'] }
  }
}

/**
 * Decodes what {@link toStored} wrote, or what an earlier build wrote: the
 * settings with the one session last sent, whole; the settings with the id
 * of the session they make, which is made again here; or, from before
 * lifters had names, weights alone, which keep the default names and have no
 * session.
 *
 * Never throws, and gives back every part that decodes: settings that don't
 * are {@link DEFAULT}, and a session or finished workout that doesn't is
 * left out, each named in `undecodable`. The stored value holds the phone's
 * only copy of the finished workouts, so one part this build can't read
 * never costs the rest.
 *
 * @param stored - What `localStorage.getItem` returned for it, when not `null`
 */
const decodeStored = (stored: string): Decoded => {
  let fields: object
  try {
    fields = decodeObject(JSON.parse(stored))
  } catch {
    return { kept: NOTHING_SAVED, undecodable: ['the record'] }
  }
  const settings = decodeStoredSettings(fields)
  const workouts = decodeStoredWorkouts(fields, settings)
  return {
    kept: withWorkouts(
      {
        lifterNames: (settings ?? DEFAULT).lifterNames,
        weights: (settings ?? DEFAULT).weights,
        sent: [],
        waiting: [],
        written: [],
      },
      workouts.kept
    ),
    undecodable: (settings === null ? ['the settings'] : []).concat(workouts.undecodable),
  }
}

/**
 * The settings page's URL, opened pre-filled with `settings` and handed the
 * `waiting` workouts to write: `pageUrl` with {@link PARAM} in its query and,
 * when any wait, {@link WAITING_PARAM} in its fragment, each URI-encoded
 * JSON.
 *
 * @param pageUrl - The page's address, without a query or fragment
 */
const configurationUrl = (
  pageUrl: string,
  settings: Settings,
  waiting: ReadonlyArray<FinishedWorkout.Waiting>
): string => {
  const settingsJson = JSON.stringify({
    lifterNames: settings.lifterNames,
    weights: settings.weights,
  })
  const url = `${pageUrl}?${PARAM}=${encodeURIComponent(settingsJson)}`
  return waiting.length === 0
    ? url
    : `${url}#${WAITING_PARAM}=${encodeURIComponent(FinishedWorkout.toWaitingJson(waiting))}`
}

export {
  afterResponse,
  BAR_WEIGHT,
  configurationUrl,
  decodeResponse,
  decodeStored,
  DEFAULT,
  EXERCISES,
  LIFTER_COUNT,
  MAX_WEIGHT,
  NOTHING_SAVED,
  PARAM,
  toSession,
  toSessionResponse,
  toStored,
  toWrittenResponse,
  WAITING_PARAM,
  withWorkouts,
}
export type { Decoded, Kept, ProgramExercise, Saved, Settings }
