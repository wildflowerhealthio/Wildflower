import { Session } from '@wildflowerhealthio/watch-lifts-core-js/pkjs'
import * as fc from 'fast-check'

// Sessions the watch decodes, for the tests that feed its C the bytes
// watch-lifts-core-js's Session.toWatchMessage writes.

const utf8Length = (text: string): number => new TextEncoder().encode(text).length

/** A name the wire carries whole: no NUL, well-formed, at most `maxBytes` of UTF-8. */
const nameArbitrary = (maxBytes: number): fc.Arbitrary<string> =>
  fc.string({ unit: 'grapheme', maxLength: maxBytes }).map((name) => {
    let fitting = ''
    for (const character of name.replaceAll('\u0000', '')) {
      if (utf8Length(fitting + character) > maxBytes) {
        break
      }
      fitting += character
    }
    return fitting
  })

const plannedArbitrary: fc.Arbitrary<Session.PlannedExercise> = fc.record({
  load: fc.nat({ max: 2 * Session.MAX_LOAD }).map((halves) => halves / 2),
  sets: fc.integer({ min: 1, max: Session.MAX_SETS }),
  reps: fc.integer({ min: 1, max: Session.MAX_REPS }),
})

/** What each of `lifterCount` lifters is asked for at one exercise, at least one of them something. */
const plannedByLifterArbitrary = (
  lifterCount: number
): fc.Arbitrary<ReadonlyArray<Session.PlannedExercise | null>> =>
  fc
    .tuple(
      fc.array(plannedArbitrary, { minLength: lifterCount, maxLength: lifterCount }),
      fc.array(fc.boolean(), { minLength: lifterCount, maxLength: lifterCount }),
      fc.nat({ max: lifterCount - 1 })
    )
    .map(([planned, lacks, lifterWithSets]) =>
      planned.map((plannedExercise, lifter) =>
        lacks[lifter] && lifter !== lifterWithSets ? null : plannedExercise
      )
    )

const idArbitrary: fc.Arbitrary<string> = fc
  .uint8Array({ minLength: Session.ID_BYTES, maxLength: Session.ID_BYTES })
  .map((bytes) => Session.idOfBytes(bytes))

/** Any session within the caps, its names within their bytes. */
const sessionArbitrary: fc.Arbitrary<Session.Type> = fc
  .integer({ min: 1, max: Session.MAX_LIFTERS })
  .chain((lifterCount) =>
    fc.record({
      id: idArbitrary,
      unit: fc.constantFrom<Session.LoadUnit>('[lb_av]', 'kg'),
      barWeight: fc.nat({ max: 2 * Session.MAX_LOAD }).map((halves) => halves / 2),
      lifters: fc.array(fc.record({ name: nameArbitrary(Session.LIFTER_NAME_BYTES) }), {
        minLength: lifterCount,
        maxLength: lifterCount,
      }),
      exercises: fc.array(
        fc.record({
          exerciseId: fc.string(),
          name: nameArbitrary(Session.EXERCISE_NAME_BYTES),
          planned: plannedByLifterArbitrary(lifterCount),
        }),
        { minLength: 1, maxLength: Session.MAX_EXERCISES }
      ),
    })
  )

/** The wire bytes of `session`, as a driver's command line takes them. */
const wireText = (session: Session.Type): string =>
  Session.toWatchMessage(session).Session.join(' ')

export { idArbitrary, sessionArbitrary, wireText }
