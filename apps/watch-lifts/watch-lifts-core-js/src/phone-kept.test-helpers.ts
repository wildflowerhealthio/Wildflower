import { FastCheck as fc } from 'effect'

import type * as FinishedWorkout from './finished-workout.ts'
import * as Session from './session.ts'

// Generated values of what the phone keeps, for the tests of its decodes:
// sessions typed into the table and sessions made from records, and finished
// workouts of them.

const idArbitrary: fc.Arbitrary<string> = fc
  .uint8Array({ minLength: Session.ID_BYTES, maxLength: Session.ID_BYTES })
  .map((bytes) => Session.idOfBytes(bytes))

/** Text that is an id to whoever made the session; never empty. */
const recordIdArbitrary = fc.string({ minLength: 1, maxLength: 12 })

/** The time of a set: known, entered with how long it took not known, or none sent. */
const setTimeArbitrary: fc.Arbitrary<FinishedWorkout.SetTime | null> = fc.option(
  fc.record({
    enteredAt: fc.nat({ max: 0xffffffff }),
    tookSeconds: fc.option(fc.integer({ min: 1, max: 255 })),
  })
)

/** A warm-up's time, as the watch sends one, or none. */
const warmUpTimeArbitrary: fc.Arbitrary<FinishedWorkout.WarmUpTime | null> = fc.option(
  fc.record({
    enteredAt: fc.nat({ max: 0xffffffff }),
    tookSeconds: fc.integer({ min: 1, max: 0xffff }),
  })
)

/** A heart rate the watch sent, some samples without a reading, or none. */
const heartRateArbitrary: fc.Arbitrary<FinishedWorkout.HeartRate | null> = fc.option(
  fc.record({
    everySeconds: fc.integer({ min: 1, max: 255 }),
    samplesHex: fc
      .array(fc.nat({ max: 255 }), { minLength: 1, maxLength: 20 })
      .map((samples) => samples.map((sample) => sample.toString(16).padStart(2, '0')).join('')),
  })
)

const plannedArbitrary = (ofRecords: boolean): fc.Arbitrary<Session.PlannedExercise> =>
  fc
    .record({
      load: fc.nat({ max: 2 * Session.MAX_LOAD }).map((halves) => halves / 2),
      sets: fc.integer({ min: 1, max: Session.MAX_SETS }),
      reps: fc.integer({ min: 1, max: Session.MAX_REPS }),
      exerciseRequestId: recordIdArbitrary,
    })
    .map(({ load, sets, reps, exerciseRequestId }) =>
      ofRecords ? { load, sets, reps, exerciseRequestId } : { load, sets, reps }
    )

/** What each of `lifterCount` lifters is asked for at one exercise, at least one of them something. */
const plannedByLifterArbitrary = (
  lifterCount: number,
  ofRecords: boolean
): fc.Arbitrary<ReadonlyArray<Session.PlannedExercise | null>> =>
  fc
    .tuple(
      fc.array(plannedArbitrary(ofRecords), { minLength: lifterCount, maxLength: lifterCount }),
      fc.array(fc.boolean(), { minLength: lifterCount, maxLength: lifterCount }),
      fc.nat({ max: lifterCount - 1 })
    )
    .map(([planned, lacks, lifterWithSets]) =>
      planned.map((plannedExercise, lifter) =>
        lacks[lifter] && lifter !== lifterWithSets ? null : plannedExercise
      )
    )

/** Any session the phone sends: typed into the table, or made from records with their ids. */
const sessionArbitrary: fc.Arbitrary<Session.Type> = fc
  .tuple(fc.integer({ min: 1, max: Session.MAX_LIFTERS }), fc.boolean())
  .chain(([lifterCount, ofRecords]) =>
    fc.record({
      id: idArbitrary,
      unit: fc.constantFrom<Session.LoadUnit>('[lb_av]', 'kg'),
      barWeight: fc.nat({ max: 2 * Session.MAX_LOAD }).map((halves) => halves / 2),
      lifters: fc.array(
        fc
          .record({ name: fc.string(), patientId: recordIdArbitrary })
          .map(({ name, patientId }) => (ofRecords ? { name, patientId } : { name })),
        { minLength: lifterCount, maxLength: lifterCount }
      ),
      exercises: fc.array(
        fc.record({
          exerciseId: recordIdArbitrary,
          name: fc.string(),
          planned: plannedByLifterArbitrary(lifterCount, ofRecords),
        }),
        { minLength: 1, maxLength: Session.MAX_EXERCISES }
      ),
    })
  )

const finishedWorkoutIdArbitrary: fc.Arbitrary<FinishedWorkout.Id> = fc.record({
  sessionId: idArbitrary,
  lifterIndex: fc.nat({ max: Session.MAX_LIFTERS - 1 }),
})

const waitingArbitrary: fc.Arbitrary<FinishedWorkout.Waiting> = sessionArbitrary
  .chain((session) =>
    fc.record({
      session: fc.constant(session),
      finishedWorkout: fc.record({
        sessionId: fc.constant(session.id),
        lifterIndex: fc.nat({ max: session.lifters.length - 1 }),
        startedAt: fc.nat({ max: 0xffffffff }),
        endedAt: fc.nat({ max: 0xffffffff }),
        setRepsByExerciseIndex: fc.constant([]),
        setTimesByExerciseIndex: fc.constant([]),
        warmUpTimesByExerciseIndex: fc.constant([]),
        heartRate: heartRateArbitrary,
      }),
    })
  )
  .chain((waiting) =>
    // The sets a lifter could have entered: at each exercise no more than asked
    // for, and none where their planned workout lacks it. A set's reps can be
    // more than asked for. Beside them, a warm-up at any exercise.
    fc
      .tuple(
        ...waiting.session.exercises.map(({ planned }) => {
          const asked = planned[waiting.finishedWorkout.lifterIndex] ?? null
          return fc.tuple(
            asked === null
              ? fc.constant<ReadonlyArray<readonly [number, FinishedWorkout.SetTime | null]>>([])
              : fc.array(fc.tuple(fc.nat({ max: Session.MAX_REPS }), setTimeArbitrary), {
                  maxLength: asked.sets,
                }),
            warmUpTimeArbitrary
          )
        })
      )
      .map((exercisesByIndex) => ({
        session: waiting.session,
        finishedWorkout: {
          ...waiting.finishedWorkout,
          setRepsByExerciseIndex: exercisesByIndex.map(([sets]) => sets.map(([reps]) => reps)),
          setTimesByExerciseIndex: exercisesByIndex.map(([sets]) =>
            sets.map(([, setTime]) => setTime)
          ),
          warmUpTimesByExerciseIndex: exercisesByIndex.map(([, warmUpTime]) => warmUpTime),
        },
      }))
  )

const phoneKeptArbitrary: fc.Arbitrary<FinishedWorkout.PhoneKept> = fc.record({
  sent: fc.array(sessionArbitrary, { maxLength: 4 }),
  waiting: fc.array(waitingArbitrary, { maxLength: 4 }),
  written: fc.array(finishedWorkoutIdArbitrary, { maxLength: 4 }),
})

export { phoneKeptArbitrary, sessionArbitrary }
