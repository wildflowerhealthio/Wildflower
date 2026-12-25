import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import {
  type ExerciseRequest,
  ExerciseSetObservation,
  type HeartRateObservation,
  PlannedWorkout,
  SubmittedWorkout,
} from '@wildflowerhealthio/strength-core'
import { made, SUBJECT } from '@wildflowerhealthio/strength-core/test-helpers'
import { Arbitrary, Array as Arr, DateTime, Either, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as FinishedWorkout from './finished-workout.ts'
import * as PhoneSettings from './phone-settings.ts'
import * as Session from './session.ts'
import {
  afterWorkoutDue,
  CHLOE,
  type CurrentTraining,
  RUTH,
  startedStrongLifts,
} from './workout-due.test-helpers.ts'
import * as WorkoutDue from './workout-due.ts'
import * as WorkoutSubmission from './workout-submission.ts'

const SESSION_ID = '0123456789abcdef'
const STARTED_AT = Date.UTC(2026, 8, 20, 17, 30) / 1000

/** The session of `patients`' workouts due, each from their own record. */
const sessionOf = (
  lifters: Arr.NonEmptyReadonlyArray<readonly [WorkoutDue.Patient, CurrentTraining]>
): Session.OfRecords => {
  const planned = Arr.map(lifters, ([patient, current]) => {
    const workoutDue = WorkoutDue.make(patient, {
      current: Option.some(current),
      missingTrainingPlanDefinitionUrl: Option.none(),
    })
    if (workoutDue._tag !== 'Planned') throw new Error(`No workout: ${workoutDue._tag}`)
    return workoutDue
  })
  const session = WorkoutDue.toSession(planned, SESSION_ID)
  if ('kind' in session) throw new Error(`Not a session: ${session.kind}`)
  return session
}

const waitingOf = (
  session: Session.Type,
  finishedWorkout: Partial<FinishedWorkout.Type> = {}
): FinishedWorkout.Waiting => ({
  session,
  finishedWorkout: {
    sessionId: session.id,
    lifterIndex: 0,
    startedAt: STARTED_AT,
    endedAt: STARTED_AT + 3600,
    setRepsByExerciseIndex: session.exercises.map(() => [5, 5, 5, 5, 5]),
    setTimesByExerciseIndex: [],
    heartRate: null,
    ...finishedWorkout,
  },
})

const submissionOf = (waiting: FinishedWorkout.Waiting): WorkoutSubmission.Type =>
  Option.getOrThrow(WorkoutSubmission.fromWaiting(waiting))

const submitOn = (
  waiting: FinishedWorkout.Waiting,
  current: Option.Option<CurrentTraining>
): ReturnType<typeof WorkoutSubmission.submit> =>
  WorkoutSubmission.submit({
    submission: submissionOf(waiting),
    subject: SUBJECT,
    trainingRead: { current },
  })

const RUTHS_TRAINING = startedStrongLifts(RUTH)
const RUTHS_SESSION = sessionOf([[RUTH, RUTHS_TRAINING]])

describe('submit', () => {
  it('should write what Strength writes for the same sets', () => {
    fc.assert(
      fc.property(
        fc.array(fc.array(fc.integer({ min: 0, max: Session.MAX_REPS }), { maxLength: 5 }), {
          minLength: RUTHS_SESSION.exercises.length,
          maxLength: RUTHS_SESSION.exercises.length,
        }),
        (setRepsByExerciseIndex) => {
          // Arrange
          const waiting = waitingOf(RUTHS_SESSION, { setRepsByExerciseIndex })
          const { mintId } = submissionOf(waiting)

          // Act
          const submitted = submitOn(waiting, Option.some(RUTHS_TRAINING))

          // Assert
          expect(submitted).toStrictEqual(
            PlannedWorkout.submit({
              plannedWorkout: made(PlannedWorkout.make(RUTHS_TRAINING)),
              subject: SUBJECT,
              start: DateTime.unsafeMake(STARTED_AT * 1000),
              end: DateTime.unsafeMake((STARTED_AT + 3600) * 1000),
              setsByExerciseId: PlannedWorkout.untimedSetsOf(
                Object.fromEntries(
                  RUTHS_SESSION.exercises.map(({ exerciseId }, exerciseIndex) => [
                    exerciseId,
                    setRepsByExerciseIndex[exerciseIndex] ?? [],
                  ])
                )
              ),
              mintId,
            })
          )
          expect(Either.isRight(submitted)).toBe(true)
        }
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('should write each lifter of a pair by their own requests and ids', () => {
    // Arrange
    const chloesTraining = startedStrongLifts(CHLOE)
    const session = sessionOf([
      [RUTH, RUTHS_TRAINING],
      [CHLOE, chloesTraining],
    ])
    const chloes = waitingOf(session, { lifterIndex: 1 })

    // Act
    const submitted = made(submitOn(chloes, Option.some(chloesTraining)))

    // Assert
    expect(submissionOf(chloes).patientId).toBe('chloe')
    expect(submitted.workoutProcedure.id).toBe(`wl-${SESSION_ID}-1`)
    expect(submitted.exerciseRequestProgresses.map(({ current }) => current.id)).toStrictEqual(
      chloesDayARequestIds
    )
    expect(submitOn(chloes, Option.some(RUTHS_TRAINING))).toStrictEqual(
      Either.left(WorkoutSubmission.Refusal.PlanChanged())
    )
  })

  const chloesDayARequestIds = ['sr-chloe-squat', 'sr-chloe-bench-press', 'sr-chloe-barbell-row']

  it('should name every resource the same on every write, each its own FHIR id, sets in order', () => {
    // Arrange
    const idsWritten = (): readonly string[] =>
      PlannedWorkout.resourcesToWriteOf(
        made(submitOn(waitingOf(RUTHS_SESSION), Option.some(RUTHS_TRAINING)))
      ).map(({ id }) => id)

    // Act
    const ids = idsWritten()

    // Assert
    expect(idsWritten()).toStrictEqual(ids)
    expect(new Set(ids).size).toBe(ids.length)
    const ofThisWorkout = ids.filter((id) => id.startsWith('wl-'))
    expect(ofThisWorkout.slice(0, 7)).toStrictEqual([
      `wl-${SESSION_ID}-0`,
      `wl-${SESSION_ID}-0-0-00`,
      `wl-${SESSION_ID}-0-0-01`,
      `wl-${SESSION_ID}-0-0-02`,
      `wl-${SESSION_ID}-0-0-03`,
      `wl-${SESSION_ID}-0-0-04`,
      `wl-${SESSION_ID}-0-1-00`,
    ])
    expect(ofThisWorkout).toContain(`wl-${SESSION_ID}-0-0-next`)
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9\-.]{1,64}$/)
  })

  // finished-workout-wire.h's bytes, as the watch sends them, to what is
  // written.
  it("should write a set of more reps than asked for as performed, from the watch's bytes, and count it as met", () => {
    // Arrange
    const secondsBytes = (seconds: number): ReadonlyArray<number> =>
      [0, 8, 16, 24].map((shift) => (seconds >>> shift) % 256)
    const squat = [5, 6, 8, 5, Session.MAX_REPS]
    const others = [5, 5, 5, 5, 5]
    const bytes = [
      1,
      ...Session.bytesOfId(SESSION_ID),
      0,
      ...secondsBytes(STARTED_AT),
      ...secondsBytes(STARTED_AT + 3600),
      ...[squat, others, others, [], [], []].flatMap((setReps) => [
        setReps.length,
        ...setReps,
        ...Array.from({ length: Session.MAX_SETS - setReps.length }, () => 0),
      ]),
    ]

    // Act: to the phone, to the page, to the record.
    const finishedWorkout = FinishedWorkout.decodeWatchMessage(bytes)
    if (finishedWorkout === null) throw new Error('The bytes do not decode')
    const received = FinishedWorkout.receive(
      { ...FinishedWorkout.NOTHING_KEPT, sent: [RUTHS_SESSION] },
      finishedWorkout
    )
    if (received.kind !== 'Kept') throw new Error(`Not kept: ${received.kind}`)
    const {
      waiting: [waiting],
    } = FinishedWorkout.decodeWaitingJson(FinishedWorkout.toWaitingJson(received.kept.waiting))
    if (waiting === undefined) throw new Error('The page is handed no workout')
    const submitted = made(submitOn(waiting, Option.some(RUTHS_TRAINING)))

    // Assert
    expect(
      submitted.exerciseSetObservations
        .filter(({ id }) => id.startsWith(`wl-${SESSION_ID}-0-0-`))
        .map(({ valueInteger }) => valueInteger)
    ).toStrictEqual(squat)
    expect(submitted.exerciseRequestProgresses.map(({ decision }) => decision)).toStrictEqual([
      'increment',
      'increment',
      'increment',
    ])
  })

  /** The start and end of each set written of `waiting`, in the order done, in seconds after the workout started. */
  const spansWritten = (waiting: FinishedWorkout.Waiting): readonly (readonly number[])[] =>
    made(submitOn(waiting, Option.some(RUTHS_TRAINING))).exerciseSetObservations.map(
      (exerciseSetObservation) =>
        [
          ExerciseSetObservation.startOf(exerciseSetObservation),
          ExerciseSetObservation.endOf(exerciseSetObservation),
        ].map((instant) => DateTime.toEpochMillis(instant) / 1000 - STARTED_AT)
    )

  const WHOLE_WORKOUT = [0, 3600]

  it('should write a set over the seconds it took up to its entry, and one whose time is not known over the whole workout', () => {
    expect(
      spansWritten(
        waitingOf(RUTHS_SESSION, {
          setRepsByExerciseIndex: [[5, 5, 5], [5]],
          setTimesByExerciseIndex: [
            [
              { enteredAt: STARTED_AT + 60, tookSeconds: 40 },
              { enteredAt: STARTED_AT + 300, tookSeconds: null },
              null,
            ],
            [{ enteredAt: STARTED_AT + 3600, tookSeconds: 255 }],
          ],
        })
      )
    ).toEqual([[20, 60], WHOLE_WORKOUT, WHOLE_WORKOUT, [3345, 3600]])
  })

  // Sets a build kept before a clock set back made their time not known: each
  // is entered after the one before, so what it took can reach back past the
  // start.
  it('should make up no time for a set the times put outside the workout, and write it all the same', () => {
    expect(
      spansWritten(
        waitingOf(RUTHS_SESSION, {
          setRepsByExerciseIndex: [[5, 5, 5, 5]],
          setTimesByExerciseIndex: [
            [
              { enteredAt: STARTED_AT + 30, tookSeconds: 31 },
              { enteredAt: STARTED_AT + 40, tookSeconds: 40 },
              { enteredAt: STARTED_AT + 3600, tookSeconds: 40 },
              { enteredAt: STARTED_AT + 3601, tookSeconds: 40 },
            ],
          ],
        })
      )
    ).toEqual([WHOLE_WORKOUT, [0, 40], [3560, 3600], WHOLE_WORKOUT])
  })

  it('should write the heart rate of each timed set and each rest between two under ids of their own, the same on every write', () => {
    // Arrange — squats at 10 to 20 and 30 to 40 seconds; 101 to 109 beats, a sample every 5, none at 25
    const waiting = waitingOf(RUTHS_SESSION, {
      setRepsByExerciseIndex: [[5, 5, 5]],
      setTimesByExerciseIndex: [
        [
          { enteredAt: STARTED_AT + 20, tookSeconds: 10 },
          { enteredAt: STARTED_AT + 40, tookSeconds: 10 },
          null,
        ],
      ],
      heartRate: { everySeconds: 5, samplesHex: '6566676869006b6c6d' },
    })
    const write = (): readonly HeartRateObservation.Type[] =>
      made(submitOn(waiting, Option.some(RUTHS_TRAINING))).heartRateObservations

    // Act
    const written = write()

    // Assert
    expect(
      written.map(({ id, code, valueSampledData }) => [id, code.text, valueSampledData.data])
    ).toStrictEqual([
      [`wl-${SESSION_ID}-0-hr-000`, 'Heart rate during a set of Squat', '103 104'],
      [`wl-${SESSION_ID}-0-hr-001`, 'Heart rate between sets, before a set of Squat', '105 E'],
      [`wl-${SESSION_ID}-0-hr-002`, 'Heart rate during a set of Squat', '107 108'],
    ])
    expect(write()).toStrictEqual(written)
  })

  it('should write every set within the workout whatever its time, each exercise read back in the order done', () => {
    const setsArb = fc.array(
      fc.record({
        reps: fc.integer({ min: 0, max: Session.MAX_REPS }),
        // From a second after the entry before, as the watch enters them.
        secondsLater: fc.integer({ min: 1, max: 600 }),
        tookSeconds: fc.option(fc.integer({ min: 1, max: 255 })),
      }),
      { maxLength: 5 }
    )
    fc.assert(
      fc.property(fc.tuple(setsArb, setsArb, setsArb), (setsByExerciseIndex) => {
        // Arrange
        let enteredAt = STARTED_AT
        const timesByExerciseIndex = setsByExerciseIndex.map((sets) =>
          sets.map(({ secondsLater, tookSeconds }) => {
            enteredAt += secondsLater
            return { enteredAt, tookSeconds }
          })
        )
        const waiting = waitingOf(RUTHS_SESSION, {
          endedAt: enteredAt,
          setRepsByExerciseIndex: setsByExerciseIndex.map((sets) => sets.map(({ reps }) => reps)),
          setTimesByExerciseIndex: timesByExerciseIndex,
        })

        // Act
        const { workoutProcedure, exerciseSetObservations } = made(
          submitOn(waiting, Option.some(RUTHS_TRAINING))
        )

        // Assert
        for (const [start = NaN, end = NaN] of spansWritten(waiting)) {
          expect(start).toBeGreaterThanOrEqual(0)
          expect(end).toBeLessThanOrEqual(enteredAt - STARTED_AT)
        }
        expect(
          RUTHS_SESSION.exercises.map(({ planned }) =>
            ExerciseSetObservation.performedIn(
              {
                workoutProcedure,
                serviceRequestId: planned[0]?.exerciseRequestId ?? '',
              },
              exerciseSetObservations.toReversed()
            ).map(ExerciseSetObservation.repsOf)
          )
        ).toEqual(waiting.finishedWorkout.setRepsByExerciseIndex)
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('should refuse a record that has no program any more', () => {
    expect(submitOn(waitingOf(RUTHS_SESSION), Option.none())).toStrictEqual(
      Either.left(WorkoutSubmission.Refusal.NoProgramOnServer())
    )
  })

  it('should refuse when the load of one exercise was changed since', () => {
    // Arrange
    const [first, ...others] = RUTHS_TRAINING.exerciseRequests
    if (first === undefined) throw new Error('no request')
    const reissued: ExerciseRequest.Type = { ...first, id: 'sr-changed-by-hand' }

    // Act
    const submitted = submitOn(
      waitingOf(RUTHS_SESSION),
      Option.some({ ...RUTHS_TRAINING, exerciseRequests: [reissued, ...others] })
    )

    // Assert
    expect(submitted).toStrictEqual(Either.left(WorkoutSubmission.Refusal.PlanChanged()))
  })

  it('should refuse when another day is due, a workout from before this one having been entered', () => {
    expect(
      submitOn(waitingOf(RUTHS_SESSION), Option.some(afterWorkoutDue(RUTH, RUTHS_TRAINING)))
    ).toStrictEqual(Either.left(WorkoutSubmission.Refusal.PlanChanged()))
  })

  // Two workouts of all holds bring the same day due again under the same requests.
  it('should refuse when the record has a later workout, though the same requests are due again', () => {
    // Arrange
    const twoWorkoutsLater = afterWorkoutDue(RUTH, afterWorkoutDue(RUTH, RUTHS_TRAINING))
    const dayAAgain = sessionOf([[RUTH, twoWorkoutsLater]])
    expect(dayAAgain.exercises).toStrictEqual(RUTHS_SESSION.exercises)

    // Act
    const performedBefore = submitOn(
      waitingOf(RUTHS_SESSION, {
        startedAt: Date.UTC(2026, 8, 1, 17, 30) / 1000,
        endedAt: Date.UTC(2026, 8, 1, 18, 30) / 1000,
      }),
      Option.some(twoWorkoutsLater)
    )

    // Assert
    expect(performedBefore).toStrictEqual(
      Either.left(WorkoutSubmission.Refusal.LaterWorkoutOnRecord())
    )
    expect(Either.isRight(submitOn(waitingOf(dayAAgain), Option.some(twoWorkoutsLater)))).toBe(true)
  })

  it('should refuse an end before the start', () => {
    expect(
      Either.mapLeft(
        submitOn(
          waitingOf(RUTHS_SESSION, { endedAt: STARTED_AT - 1 }),
          Option.some(RUTHS_TRAINING)
        ),
        ({ _tag }) => _tag
      )
    ).toStrictEqual(Either.left('NotSubmittable'))
  })
})

describe('a workout written from the watch, in Strength', () => {
  const written = made(submitOn(waitingOf(RUTHS_SESSION), Option.some(RUTHS_TRAINING)))
  const progressed = written.exerciseRequestProgresses.flatMap(({ current, next }) => [
    current,
    ...Option.toArray(next),
  ])
  const untouched = RUTHS_TRAINING.exerciseRequests.filter(
    ({ id }) => !progressed.some((exerciseRequest) => exerciseRequest.id === id)
  )
  const record = {
    trainingPlanDefinition: RUTHS_TRAINING.trainingPlanDefinition,
    exerciseRequests: [...untouched, ...progressed],
    workoutProcedures: [written.workoutProcedure],
    exerciseSetObservations: written.exerciseSetObservations,
    heartRateObservations: written.heartRateObservations,
  }
  const submittedWorkout = Option.getOrThrow(made(SubmittedWorkout.latest(record)))

  it('should come off the record, its requests as they were', () => {
    // Act
    const removed = made(
      SubmittedWorkout.remove({ submittedWorkout, workoutProcedures: record.workoutProcedures })
    )

    // Assert
    expect(removed.withdrawnProcedure.id).toBe(`wl-${SESSION_ID}-0`)
    expect(removed.withdrawnObservations).toHaveLength(written.exerciseSetObservations.length)
    expect(removed.reopenedExerciseRequests.map(({ id }) => id)).toStrictEqual(
      RUTHS_SESSION.exercises.map(({ planned }) => planned[0]?.exerciseRequestId)
    )
    expect(removed.withdrawnExerciseRequests.map(({ id }) => id)).toStrictEqual([
      `wl-${SESSION_ID}-0-0-next`,
      `wl-${SESSION_ID}-0-1-next`,
      `wl-${SESSION_ID}-0-2-next`,
    ])
  })

  it('should take corrected reps under the ids of the sets it was written with', () => {
    // Act — the squat's last set was a rep short
    const corrected = made(
      SubmittedWorkout.correct({
        submittedWorkout,
        workoutProcedures: record.workoutProcedures,
        setsByExerciseId: PlannedWorkout.untimedSetsOf({
          squat: [5, 5, 5, 5, 4],
          'bench-press': [5, 5, 5, 5, 5],
          'barbell-row': [5, 5, 5, 5, 5],
        }),
        mintId: (idToMint) => {
          throw new Error(`nothing new to name: ${JSON.stringify(idToMint)}`)
        },
      })
    )

    // Assert
    expect(corrected.submitted.exerciseSetObservations.map(({ id }) => id)).toStrictEqual(
      written.exerciseSetObservations.map(({ id }) => id)
    )
    expect(
      corrected.submitted.exerciseRequestProgresses.map(({ decision }) => decision)
    ).toStrictEqual(['hold', 'increment', 'increment'])
    expect(corrected.withdrawnExerciseRequests.map(({ id }) => id)).toStrictEqual([
      `wl-${SESSION_ID}-0-0-next`,
    ])
  })
})

describe('fromWaiting', () => {
  it('should have no record to go on for a session typed into the table', () => {
    const typed = PhoneSettings.toSession(PhoneSettings.DEFAULT, SESSION_ID)
    if ('kind' in typed) throw new Error(`Not a session: ${typed.kind}`)
    expect(WorkoutSubmission.fromWaiting(waitingOf(typed))).toStrictEqual(Option.none())
  })
})

describe('inOrderPerformed', () => {
  it('should put the earliest started first', () => {
    fc.assert(
      fc.property(fc.array(Arbitrary.make(Schema.NonNegativeInt)), (starts) => {
        const inOrder = WorkoutSubmission.inOrderPerformed(
          starts.map((startedAt) => waitingOf(RUTHS_SESSION, { startedAt }))
        )
        expect(inOrder.map(({ finishedWorkout }) => finishedWorkout.startedAt)).toStrictEqual(
          starts.toSorted((left, right) => left - right)
        )
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})
