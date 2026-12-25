import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import {
  type ExerciseRequest,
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
              setRepsByExerciseId: Object.fromEntries(
                RUTHS_SESSION.exercises.map(({ exerciseId }, exerciseIndex) => [
                  exerciseId,
                  setRepsByExerciseIndex[exerciseIndex] ?? [],
                ])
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
        setRepsByExerciseId: {
          squat: [5, 5, 5, 5, 4],
          'bench-press': [5, 5, 5, 5, 5],
          'barbell-row': [5, 5, 5, 5, 5],
        },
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
