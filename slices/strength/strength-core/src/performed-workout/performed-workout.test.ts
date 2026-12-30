import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, DateTime, Duration, FastCheck as fc, Option, pipe } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as ExerciseSetObservation from '../exercise-set-observation/exercise-set-observation.ts'
import * as ExerciseConcept from '../exercise/exercise-concept.ts'
import * as StrongLifts5x5 from '../plans/strong-lifts.ts'
import {
  afterPacedWorkout,
  afterWorkout,
  inOneWorkout,
  type LifterRecord,
  type PacedSet,
  someOrFail,
  startedLifterRecord,
  submittedSetsOf,
  withSetsTimed,
  withSubmitted,
} from '../test-helpers.ts'
import * as PerformedWorkout from './performed-workout.ts'

const RUNS = numRunsFor({ base: 30 })

describe('PerformedWorkout.forEachCompleted', () => {
  it('should give each timed set of a workout how long it took and the rest before it, and an untimed one neither', () => {
    fc.assert(
      fc.property(pacedLiftsArb({ minRestSeconds: 0 }), (pacedLifts) => {
        const { performedLifts } = performedOnce(afterPacedSquatBenchAndRow(pacedLifts))

        expect(
          performedLifts.map(({ performedSets }) => performedSets.map(timingSummaryOf))
        ).toEqual(expectedTimingsOf(pacedLifts))
      }),
      { numRuns: RUNS }
    )
  })

  it('should give no time before a set that reaches into another set, whatever the spans on the record', () => {
    fc.assert(
      fc.property(pacedLiftsArb({ minRestSeconds: -200 }), (pacedLifts) => {
        const lifterRecord = afterPacedSquatBenchAndRow(pacedLifts)
        const { workoutProcedure, performedLifts } = performedOnce(lifterRecord)
        const spans = Arr.filterMap(lifterRecord.exerciseSetObservations, (set) =>
          ExerciseSetObservation.spanIn(workoutProcedure, set)
        )

        for (const { performedSets } of performedLifts) {
          for (const { timing } of performedSets) {
            for (const { span, timeBefore } of Option.toArray(timing)) {
              for (const since of Option.toArray(Option.map(timeBefore, durationOf))) {
                const from = DateTime.subtractDuration(span.start, since)
                expect(
                  spans.filter(
                    ({ start, end }) =>
                      DateTime.lessThan(start, span.start) && DateTime.greaterThan(end, from)
                  )
                ).toEqual([])
              }
            }
          }
        }
      }),
      { numRuns: RUNS }
    )
  })

  it('should give no rest between the sets of two lifts done in turns', () => {
    // Squat at 2 and 10 minutes and bench press at 6 and 14, each taking a minute.
    const inTurns = afterPacedWorkout({
      lifterRecord: strongLifts,
      pacedSetsByExerciseId: {
        squat: [pacedSet({ restSeconds: 120 }), pacedSet({ restSeconds: 420 })],
        'bench-press': [pacedSet({ restSeconds: -300 }), pacedSet({ restSeconds: 420 })],
      },
    })

    expect(
      performedOnce(inTurns).performedLifts.map(({ performedSets }) =>
        performedSets.map(({ timing }) =>
          Option.flatMap(timing, ({ timeBefore }) => Option.map(timeBefore, durationOf))
        )
      )
    ).toEqual([[Option.none(), Option.none()], [Option.none(), Option.none()], []])
  })

  it('should keep the two ExerciseRequests a workout carried out for one lift apart, the second rested after the first', () => {
    // Another app's one workout: the squat at 45 lb, met, and at 50 lb, its fourth set short.
    const { performedLifts } = performedOnce(
      withSetsTimed(
        inOneWorkout(
          afterWorkout({
            lifterRecord: afterWorkout({
              lifterRecord: strongLifts,
              setRepsByExerciseId: { squat: [5, 5, 5, 5, 5] },
            }),
            setRepsByExerciseId: { squat: [5, 5, 5, 4, 5] },
          })
        ),
        [true]
      )
    )
    const squats = performedLifts.filter(({ performedSets }) => performedSets.length > 0)

    expect(squats.map(({ outcome }) => outcome)).toEqual([
      Option.some('met'),
      Option.some('failed'),
    ])
    expect(new Set(squats.map(({ serviceRequestId }) => serviceRequestId)).size).toBe(2)
    expect(
      squats.map(({ performedSets }) => performedSets.map(({ setNumber }) => setNumber))
    ).toEqual([
      [1, 2, 3, 4, 5],
      [1, 2, 3, 4, 5],
    ])
    expect(squats[1]?.performedSets.slice(0, 2).map(timingSummaryOf)).toEqual([
      Option.some({ took: 60, before: ['RestAfterLift', 60, 'squat'] }),
      Option.some({ took: 60, before: ['RestInLift', 60] }),
    ])
  })

  it('should call short only the sets asked for with fewer reps than asked, never an extra one', () => {
    const outcomeAndShortSetsOf = (reps: readonly number[]): readonly unknown[] => {
      const squat = squatOf(
        afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: { squat: reps } })
      )
      return [
        squat.outcome,
        Arr.filterMap(squat.performedSets, ({ isShort, setNumber }) =>
          isShort ? Option.some(setNumber) : Option.none()
        ),
      ]
    }

    expect(outcomeAndShortSetsOf([5, 7, 5, 5, 5, 3])).toEqual([Option.some('met'), []])
    expect(outcomeAndShortSetsOf([5, 5, 4, 5, 0])).toEqual([Option.some('failed'), [3, 5]])
    expect(outcomeAndShortSetsOf([5, 5])).toEqual([Option.some('failed'), []])
    expect(outcomeAndShortSetsOf([])).toEqual([Option.some('skipped'), []])
  })

  it('should call a lift failed when a set asked for was made in full but not clean, that set not short', () => {
    // Arrange
    const submitted = submittedSetsOf({
      lifterRecord: strongLifts,
      setsByExerciseId: {
        squat: [5, 5, 5, 5, 5].map((reps, setIndex) => ({
          reps,
          isClean: setIndex !== 3,
          span: Option.none(),
        })),
      },
    })

    // Act
    const squat = squatOf(withSubmitted({ lifterRecord: strongLifts, submitted }))

    // Assert
    expect(squat.outcome).toEqual(Option.some('failed'))
    expect(
      squat.performedSets.map((performedSet) => ({
        reps: PerformedWorkout.repsOf(performedSet),
        isShort: performedSet.isShort,
        isClean: PerformedWorkout.isClean(performedSet),
      }))
    ).toEqual(
      [true, true, true, false, true].map((isClean) => ({ reps: 5, isShort: false, isClean }))
    )
  })

  it('should keep a lift whose ExerciseRequest is not passed, with its times and neither outcome nor short sets', () => {
    const lifterRecord = afterPacedWorkout({
      lifterRecord: strongLifts,
      pacedSetsByExerciseId: { squat: [pacedSet({}), pacedSet({ reps: 2, restSeconds: 90 })] },
    })

    const { performedLifts } = performedOnce({ ...lifterRecord, exerciseRequests: [] })

    expect(
      performedLifts.map(({ exercise, exerciseRequest, outcome, performedSets }) => ({
        exerciseId: ExerciseConcept.idOf(exercise),
        exerciseRequest,
        outcome,
        sets: performedSets.map((set) => [set.isShort, timingSummaryOf(set)]),
      }))
    ).toEqual([
      {
        exerciseId: 'squat',
        exerciseRequest: Option.none(),
        outcome: Option.none(),
        sets: [
          [false, Option.some({ took: 60, before: null })],
          [false, Option.some({ took: 60, before: ['RestInLift', 90] })],
        ],
      },
    ])
  })

  it('should give the completed workouts alone, earliest first', () => {
    const lifterRecord = afterWorkout({
      lifterRecord: afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: {} }),
      setRepsByExerciseId: {},
    })
    const [first, second] = lifterRecord.workoutProcedures
    const underWay = {
      ...someOrFail(Option.fromNullable(first)),
      id: 'under-way',
      status: 'in-progress' as const,
    }

    expect(
      PerformedWorkout.forEachCompleted({
        ...lifterRecord,
        workoutProcedures: Arr.filterMap([second, underWay, first], Option.fromNullable),
      }).map(({ workoutProcedure }) => workoutProcedure.id)
    ).toEqual(['workout-0', 'workout-1'])
  })
})

describe('PerformedWorkout.lengthIfTimed', () => {
  it('should be the hour the workout took once one set is timed, and none while none is', () => {
    const lengthWith = (isTimed: boolean): Option.Option<Duration.Duration> =>
      PerformedWorkout.lengthIfTimed(
        performedOnce(
          afterPacedWorkout({
            lifterRecord: strongLifts,
            pacedSetsByExerciseId: {
              squat: [pacedSet({ isTimed: false })],
              'barbell-row': [pacedSet({ isTimed })],
            },
          })
        )
      )

    expect(Option.map(lengthWith(true), Duration.toMinutes)).toEqual(Option.some(60))
    expect(lengthWith(false)).toEqual(Option.none())
  })
})

describe('PerformedWorkout.firstShortSetWithRest', () => {
  it('should pass over a short set after another lift or an untimed set, for the first whose rest is known', () => {
    const benchPress = someOrFail(
      Arr.get(
        performedOnce(
          afterPacedWorkout({
            lifterRecord: strongLifts,
            pacedSetsByExerciseId: {
              squat: [pacedSet({})],
              'bench-press': [
                pacedSet({ reps: 4 }),
                pacedSet({ isTimed: false }),
                pacedSet({ reps: 4 }),
                pacedSet({ reps: 3, restSeconds: 95 }),
                pacedSet({ reps: 2 }),
              ],
            },
          })
        ).performedLifts,
        1
      )
    )

    expect(
      Option.map(PerformedWorkout.firstShortSetWithRest(benchPress), (performedSet) => [
        performedSet.setNumber,
        Option.map(PerformedWorkout.restInLiftBefore(performedSet), Duration.toSeconds),
      ])
    ).toEqual(Option.some([4, Option.some(95)]))
  })
})

// Helpers

const strongLifts = startedLifterRecord({
  trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition('plan-1'),
  startingLoads: StrongLifts5x5.STARTING_LOADS,
})

/** A timed set of five taking a minute, three minutes after the one before, but as given. */
const pacedSet = (given: Partial<PacedSet>): PacedSet => ({
  reps: 5,
  restSeconds: 180,
  tookSeconds: 60,
  isTimed: true,
  ...given,
})

/** The sets of a workout's three lifts, each set resting at least `minRestSeconds`. */
const pacedLiftsArb = ({
  minRestSeconds,
}: {
  readonly minRestSeconds: number
}): fc.Arbitrary<readonly (readonly PacedSet[])[]> =>
  fc.array(
    fc.array(
      fc.record({
        reps: fc.nat({ max: 8 }),
        restSeconds: fc.integer({ min: minRestSeconds, max: 900 }),
        tookSeconds: fc.integer({ min: 1, max: 90 }),
        isTimed: fc.boolean(),
      }),
      { maxLength: 6 }
    ),
    { minLength: 3, maxLength: 3 }
  )

const LIFTS_OF_WORKOUT_A = ['squat', 'bench-press', 'barbell-row']

const afterPacedSquatBenchAndRow = (pacedLifts: readonly (readonly PacedSet[])[]): LifterRecord =>
  afterPacedWorkout({
    lifterRecord: strongLifts,
    pacedSetsByExerciseId: Object.fromEntries(Arr.zip(LIFTS_OF_WORKOUT_A, pacedLifts)),
  })

/** The one workout of a record, as performed, whatever order its sets are passed in. */
const performedOnce = (lifterRecord: LifterRecord): PerformedWorkout.Type => {
  const performedWorkouts = PerformedWorkout.forEachCompleted({
    ...lifterRecord,
    exerciseSetObservations: Arr.reverse(lifterRecord.exerciseSetObservations),
  })
  expect(performedWorkouts).toHaveLength(1)
  return someOrFail(Arr.head(performedWorkouts))
}

const squatOf = (lifterRecord: LifterRecord): PerformedWorkout.PerformedLift =>
  someOrFail(Arr.head(performedOnce(lifterRecord).performedLifts))

const durationOf = PerformedWorkout.TimeBefore.$match({
  RestInLift: ({ rest }) => rest,
  RestAfterLift: ({ rest }) => rest,
  SinceTimedSet: ({ elapsed }) => elapsed,
})

/** A set's seconds taken and the time before it, as the tests compare them. */
interface TimingSummary {
  readonly took: number
  readonly before: readonly (string | number)[] | null
}

const timingSummaryOf = ({ timing }: PerformedWorkout.PerformedSet): Option.Option<TimingSummary> =>
  Option.map(timing, (setTiming) => ({
    took: Duration.toSeconds(PerformedWorkout.tookOf(setTiming)),
    before: pipe(
      setTiming.timeBefore,
      Option.map(
        PerformedWorkout.TimeBefore.$match({
          RestInLift: ({ _tag, rest }) => [_tag, Duration.toSeconds(rest)],
          RestAfterLift: ({ _tag, rest, previousExercise }) => [
            _tag,
            Duration.toSeconds(rest),
            ExerciseConcept.idOf(previousExercise),
          ],
          SinceTimedSet: ({ _tag, elapsed, setNumber }) => [
            _tag,
            Duration.toSeconds(elapsed),
            setNumber,
          ],
        })
      ),
      Option.getOrNull
    ),
  }))

/** What the pace of sets done one after another says of each, read back from it set by set. */
const expectedTimingsOf = (
  pacedLifts: readonly (readonly PacedSet[])[]
): readonly (readonly Option.Option<TimingSummary>[])[] =>
  pacedLifts.map((pacedSets, liftIndex) =>
    pacedSets.map(({ isTimed, tookSeconds, restSeconds }, setIndex) => {
      if (!isTimed) return Option.none()
      const setBefore = pacedSets[setIndex - 1]
      if (setBefore?.isTimed)
        return Option.some({ took: tookSeconds, before: ['RestInLift', restSeconds] })
      if (setBefore !== undefined) {
        const lastTimedIndex = pacedSets.slice(0, setIndex).findLastIndex((set) => set.isTimed)
        const between = pacedSets.slice(lastTimedIndex + 1, setIndex)
        return Option.some({
          took: tookSeconds,
          before:
            lastTimedIndex === -1
              ? null
              : [
                  'SinceTimedSet',
                  between.reduce(
                    (seconds, set) => seconds + set.restSeconds + set.tookSeconds,
                    restSeconds
                  ),
                  lastTimedIndex + 1,
                ],
        })
      }
      const previousLiftIndex = pacedLifts
        .slice(0, liftIndex)
        .findLastIndex((earlierSets) => earlierSets.length > 0)
      return Option.some({
        took: tookSeconds,
        before:
          pacedLifts[previousLiftIndex]?.at(-1)?.isTimed === true
            ? ['RestAfterLift', restSeconds, LIFTS_OF_WORKOUT_A[previousLiftIndex] ?? '']
            : null,
      })
    })
  )
