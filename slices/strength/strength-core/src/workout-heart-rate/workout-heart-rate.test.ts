import { Observation } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import {
  Array as Arr,
  DateTime,
  Duration,
  Either,
  FastCheck as fc,
  Option,
  Order,
  pipe,
  Schema,
} from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as ExerciseSetObservation from '../exercise-set-observation/exercise-set-observation.ts'
import * as HeartRateObservation from '../heart-rate-observation/heart-rate-observation.ts'
import * as HeartRateTrace from '../heart-rate-trace/heart-rate-trace.ts'
import * as PerformedWorkout from '../performed-workout/performed-workout.ts'
import * as PlannedWorkout from '../planned-workout/planned-workout.ts'
import * as StrongLifts5x5 from '../plans/strong-lifts.ts'
import * as SubmittedWorkout from '../submitted-workout/submitted-workout.ts'
import {
  afterPacedWorkout,
  latestSubmittedWorkoutOf,
  type LifterRecord,
  lifterWorkoutStartAt,
  made,
  someOrFail,
  startedLifterRecord,
} from '../test-helpers.ts'
import * as WorkoutHeartRate from './workout-heart-rate.ts'

const RUNS = numRunsFor({ base: 30 })

describe('WorkoutHeartRate.observationsOf', () => {
  it('should put every reading taken in a set or a rest on exactly one observation, at the time it was taken', () => {
    fc.assert(
      fc.property(pacedSquatsArb, samplesArb, (pacedSets, samples) => {
        const performedWorkout = performedOnce(afterSquats(pacedSets))
        const trace = traceFromStart(samples)
        const spans = performedWorkout.performedLifts.flatMap(({ performedSets }) =>
          performedSets.flatMap(({ timing }) =>
            Option.match(timing, {
              onNone: () => [],
              onSome: (setTiming) => [
                setTiming.span,
                ...Option.toArray(PerformedWorkout.restSpanBefore(setTiming)),
              ],
            })
          )
        )

        const observations = observationsOf(performedWorkout, trace)

        expect(
          observations.flatMap((observation) =>
            HeartRateTrace.readingsOf(HeartRateObservation.traceOf(observation))
          )
        ).toEqual(
          HeartRateTrace.readingsOf(trace).filter(({ at }) =>
            spans.some(
              ({ start, end }) =>
                at.epochMillis >= start.epochMillis && at.epochMillis < end.epochMillis
            )
          )
        )
        expect(new Set(observations.map(({ id }) => id)).size).toBe(observations.length)
      }),
      { numRuns: RUNS }
    )
  })

  it('should decode to the same observation after a trip through the wire', () => {
    fc.assert(
      fc.property(pacedSquatsArb, samplesArb, (pacedSets, samples) => {
        const observations = observationsOf(
          performedOnce(afterSquats(pacedSets)),
          traceFromStart(samples)
        )

        for (const observation of observations) {
          expect(
            pipe(
              observation,
              Schema.encodeSync(Observation.Schema),
              Schema.decodeSync(Observation.Schema),
              Schema.decodeSync(HeartRateObservation.Schema)
            )
          ).toEqual(observation)
        }
      }),
      { numRuns: RUNS }
    )
  })

  it('should store a set and the rest before the next as two sequences of the lifter’s heart rate', () => {
    // A set of 10 seconds from 0:10, a rest of 15, and a set of 10; no reading at 0:25.
    const observations = observationsOf(
      performedOnce(afterSquats([timedSet(10, 10), timedSet(15, 10)])),
      traceFromStart([90, 92, 110, 118, 121, null, 115, 120, 131, 140])
    )

    expect(
      observations.map((observation) => Schema.encodeSync(Observation.Schema)(observation))
    ).toMatchObject([
      {
        id: 'hr-0',
        status: 'final',
        category: [{ coding: [{ code: 'vital-signs' }] }],
        code: {
          coding: [{ code: '8867-4', display: 'Heart rate' }],
          text: 'Heart rate',
        },
        component: [
          {
            code: { coding: [{ code: '73985-4', display: 'Exercise activity' }] },
            valueCodeableConcept: { coding: [{ code: 'squat', display: 'Squat' }] },
          },
        ],
        note: [{ text: 'During a set of Squat' }],
        partOf: [{ reference: 'Procedure/workout-0' }],
        effectivePeriod: { start: '2026-09-21T17:30:10.000Z', end: '2026-09-21T17:30:20.000Z' },
        valueSampledData: {
          origin: { value: 0, unit: 'beats/minute', code: '/min' },
          period: 5000,
          dimensions: 1,
          data: '110 118',
        },
      },
      {
        id: 'hr-1',
        code: { text: 'Heart rate' },
        component: [
          {
            code: { coding: [{ code: 'rest-after' }] },
            valueCodeableConcept: { coding: [{ code: 'squat' }] },
          },
        ],
        note: [{ text: 'Resting after a set of Squat' }],
        effectivePeriod: { start: '2026-09-21T17:30:20.000Z', end: '2026-09-21T17:30:35.000Z' },
        valueSampledData: { data: '121 E 115' },
      },
      { id: 'hr-2', valueSampledData: { data: '120 131' } },
    ])
  })

  it('should name the lift a rest follows, not the one it comes before', () => {
    // A squat, 30 seconds' rest, then a bench press.
    const observations = observationsOf(
      performedOnce(
        afterPacedWorkout({
          lifterRecord: startedStrongLifts(),
          pacedSetsByExerciseId: { squat: [timedSet(10, 10)], 'bench-press': [timedSet(30, 10)] },
        })
      ),
      traceFromStart(Array.from({ length: 20 }, () => 120))
    )

    expect(
      observations.map(({ note, effectivePeriod }) => [
        note.map(({ text }) => text).join(),
        DateTime.distance(effectivePeriod.start, effectivePeriod.end) / 1000,
      ])
    ).toEqual([
      ['During a set of Squat', 10],
      ['Resting after a set of Squat', 30],
      ['During a set of Bench Press', 10],
    ])
  })

  it('should take a sample that is no number of beats for one with no reading, and no time between samples for no heart rate', () => {
    const performedWorkout = performedOnce(afterSquats([timedSet(10, 10)]))
    const trace = traceFromStart([90, 91, Number.NaN, 110])

    expect(
      observationsOf(performedWorkout, trace).map(({ valueSampledData }) => valueSampledData.data)
    ).toEqual(['E 110'])
    expect(observationsOf(performedWorkout, { ...trace, period: Duration.zero })).toEqual([])
  })

  it('should store nothing for a set that is not timed, nor where there is no reading', () => {
    const untimed = performedOnce(afterSquats([{ ...timedSet(10, 10), isTimed: false }]))
    const unread = performedOnce(afterSquats([timedSet(10, 10)]))

    expect(observationsOf(untimed, traceFromStart([90, 91, 92, 93]))).toEqual([])
    expect(observationsOf(unread, traceFromStart([90, 91, null, null]))).toEqual([])
  })
})

describe('WorkoutHeartRate.observationsOf, with a warm-up', () => {
  const everySecondSample = Array.from({ length: 20 }, (_, index) => 100 + index)

  it('should end the rest from the lift before where the warm-up starts, and rest from its end to the first set', () => {
    // Warming up for the bench press from 0:30 to 0:50.
    const observations = observationsOf(squatThenBench(), traceFromStart(everySecondSample), {
      'sr-bench-press': spanFromStart(30, 50),
    })

    expect(notesAndSecondsOf(observations)).toEqual([
      ['During a set of Squat', 10],
      ['Resting after a set of Squat', 10],
      ['Warming up for Bench Press', 20],
      ['Resting after warming up for Bench Press', 10],
      ['During a set of Bench Press', 10],
    ])
    expect(
      observations
        .slice(1, 4)
        .map((observation) => Schema.encodeSync(Observation.Schema)(observation))
    ).toMatchObject([
      { component: [{ code: { coding: [{ code: 'rest-after' }] } }] },
      {
        component: [
          {
            code: {
              coding: [{ code: 'warm-up-for', display: 'Warm-up for exercise' }],
              text: 'Warm-up for exercise',
            },
            valueCodeableConcept: { coding: [{ code: 'bench-press' }] },
          },
        ],
        effectivePeriod: { start: '2026-09-21T17:30:30.000Z', end: '2026-09-21T17:30:50.000Z' },
        valueSampledData: { data: '106 107 108 109' },
      },
      {
        component: [
          {
            code: { coding: [{ code: 'rest-after' }] },
            valueCodeableConcept: { coding: [{ code: 'bench-press' }] },
          },
        ],
      },
    ])
  })

  it('should put no reading on two observations, and lose none it stores without the warm-up, wherever the warm-up is', () => {
    fc.assert(
      fc.property(
        pacedSquatsArb,
        pacedSquatsArb,
        fc.integer({ min: 0, max: 400 }),
        // Some run backwards, as a clock set back can leave one.
        fc.integer({ min: -60, max: 60 }),
        // Ten minutes of readings, past the end of any workout drawn.
        fc.array(fc.integer({ min: 40, max: 220 }), { minLength: 120, maxLength: 120 }),
        (pacedSquats, pacedBenchPresses, warmUpStartSeconds, warmUpSeconds, samples) => {
          const performedWorkout = performedOnce(
            afterPacedWorkout({
              lifterRecord: startedStrongLifts(),
              pacedSetsByExerciseId: { squat: pacedSquats, 'bench-press': pacedBenchPresses },
            })
          )
          const trace = traceFromStart(samples)
          const readingsOf = (
            warmUpSpans: WorkoutHeartRate.WarmUpSpansByServiceRequestId
          ): readonly HeartRateTrace.Reading[] =>
            Arr.sortWith(
              observationsOf(performedWorkout, trace, warmUpSpans).flatMap((observation) =>
                HeartRateTrace.readingsOf(HeartRateObservation.traceOf(observation))
              ),
              ({ at }) => at.epochMillis,
              Order.number
            )
          const instantsOf = (readings: readonly HeartRateTrace.Reading[]): readonly number[] =>
            readings.map(({ at }) => at.epochMillis)

          const withWarmUp = instantsOf(
            readingsOf({
              'sr-bench-press': spanFromStart(
                warmUpStartSeconds,
                warmUpStartSeconds + warmUpSeconds
              ),
            })
          )

          expect(new Set(withWarmUp).size).toBe(withWarmUp.length)
          expect(withWarmUp).toEqual(expect.arrayContaining([...instantsOf(readingsOf({}))]))
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should store nothing of a warm-up lying in another lift’s rest, as after switching back to it', () => {
    // Squats at 0:10 to 0:20 and 1:00 to 1:10, the bench press at 1:40, and a
    // warm-up for it from 0:30 to 0:50, in the squat's rest.
    const trace = traceFromStart(Array.from({ length: 24 }, (_, index) => 100 + index))
    const benchAfterTheSquats = (benchPresses: readonly PacedSet[]): PerformedWorkout.Type =>
      performedOnce(
        afterPacedWorkout({
          lifterRecord: startedStrongLifts(),
          pacedSetsByExerciseId: {
            squat: [timedSet(10, 10), timedSet(40, 10)],
            'bench-press': benchPresses,
          },
        })
      )
    const timedBench = benchAfterTheSquats([timedSet(30, 10)])
    // And with a set of it first that is not timed, at 1:30.
    const untimedFirst = benchAfterTheSquats([
      { ...timedSet(20, 10), isTimed: false },
      timedSet(0, 10),
    ])
    const warmUp = { 'sr-bench-press': spanFromStart(30, 50) }

    expect(notesAndSecondsOf(observationsOf(timedBench, trace, warmUp))).toEqual([
      ['During a set of Squat', 10],
      ['Resting after a set of Squat', 40],
      ['During a set of Squat', 10],
      ['Resting after a set of Squat', 30],
      ['During a set of Bench Press', 10],
    ])
    expect(observationsOf(timedBench, trace, warmUp)).toEqual(observationsOf(timedBench, trace))
    expect(observationsOf(untimedFirst, trace, warmUp)).toEqual(observationsOf(untimedFirst, trace))
  })

  it('should store the warm-up before a workout’s first set, with no rest before it', () => {
    // Warming up for the squat from 0:00 to 0:05, and its set at 0:10.
    const observations = observationsOf(
      performedOnce(afterSquats([timedSet(10, 10)])),
      traceFromStart(everySecondSample),
      { 'sr-squat': spanFromStart(0, 5) }
    )

    expect(notesAndSecondsOf(observations)).toEqual([
      ['Warming up for Squat', 5],
      ['Resting after warming up for Squat', 5],
      ['During a set of Squat', 10],
    ])
  })

  it('should store nothing of a warm-up that ends before it starts', () => {
    const trace = traceFromStart(everySecondSample)

    expect(
      observationsOf(squatThenBench(), trace, { 'sr-bench-press': spanFromStart(50, 30) })
    ).toEqual(observationsOf(squatThenBench(), trace))
  })

  it('should store nothing of a warm-up whose first set is not timed, which no set is known to follow', () => {
    const untimed = performedOnce(afterSquats([{ ...timedSet(10, 10), isTimed: false }]))

    expect(
      observationsOf(untimed, traceFromStart(everySecondSample), {
        'sr-squat': spanFromStart(0, 5),
      })
    ).toEqual([])
  })

  it('should store nothing of a warm-up no set follows, nor of one over a set', () => {
    const squatOnly = performedOnce(afterSquats([timedSet(10, 10)]))
    const trace = traceFromStart(everySecondSample)
    const withoutWarmUp = notesAndSecondsOf(observationsOf(squatOnly, trace))

    // No set of the bench press; then a warm-up over the squat's set, and one after it.
    expect(
      notesAndSecondsOf(
        observationsOf(squatOnly, trace, { 'sr-bench-press': spanFromStart(30, 50) })
      )
    ).toEqual(withoutWarmUp)
    expect(
      notesAndSecondsOf(observationsOf(squatOnly, trace, { 'sr-squat': spanFromStart(5, 15) }))
    ).toEqual(withoutWarmUp)
    expect(
      notesAndSecondsOf(observationsOf(squatOnly, trace, { 'sr-squat': spanFromStart(25, 30) }))
    ).toEqual(withoutWarmUp)
  })
})

describe('WorkoutHeartRate.forEachTimedSet', () => {
  // Sets of 10 seconds at 0:10, 0:35 and 1:00, a rest of 15 between; 100 beats and one more a sample.
  const lifterRecord = afterSquats([timedSet(10, 10), timedSet(15, 10), timedSet(15, 10)])
  const performedWorkout = performedOnce(lifterRecord)
  const stored = observationsOf(
    performedWorkout,
    traceFromStart(Array.from({ length: 20 }, (_, index) => 100 + index))
  )
  const beatsBySet = (
    workout: PerformedWorkout.Type,
    heartRateObservations: readonly HeartRateObservation.Type[] = stored
  ): readonly (readonly (readonly number[])[])[] =>
    [...WorkoutHeartRate.forEachTimedSet(workout, heartRateObservations).values()].map(
      ({ duringSet, restAfter }) =>
        [duringSet, restAfter].map((trace) =>
          Option.toArray(trace)
            .flatMap(HeartRateTrace.readingsOf)
            .map(({ beatsPerMinute }) => beatsPerMinute)
        )
    )

  it('should give each set its own sequence and that of the rest after it', () => {
    expect(beatsBySet(performedWorkout)).toEqual([
      [
        [102, 103],
        [104, 105, 106],
      ],
      [
        [107, 108],
        [109, 110, 111],
      ],
      [[112, 113], []],
    ])
  })

  it('should not lend the heart rate of a set corrected away to the rest before it', () => {
    const withoutSecond = performedOnce({
      ...lifterRecord,
      exerciseSetObservations: lifterRecord.exerciseSetObservations.filter(
        (_, index) => index !== 1
      ),
    })

    expect(beatsBySet(withoutSecond)).toEqual([
      [
        [102, 103],
        [104, 105, 106],
      ],
      [[112, 113], []],
    ])
  })

  it('should not take a set corrected away for the rest before it, when that was too short for a sample', () => {
    // Sets at 0:00 to 0:21, 0:24 to 0:44 and 1:14 to 1:34.
    const shortRest = afterSquats([timedSet(0, 21), timedSet(3, 20), timedSet(30, 20)])
    const measured = observationsOf(
      performedOnce(shortRest),
      traceFromStart(Array.from({ length: 19 }, (_, index) => 100 + index))
    )
    const withoutSecond = performedOnce({
      ...shortRest,
      exerciseSetObservations: shortRest.exerciseSetObservations.filter((_, index) => index !== 1),
    })

    expect(beatsBySet(withoutSecond, measured)).toEqual([
      [[100, 101, 102, 103, 104], []],
      [[115, 116, 117, 118], []],
    ])
  })

  it('should give the rest between two lifts to the set it follows', () => {
    // A squat of 10 seconds at 0:10, a rest of 15, and a bench press of 10.
    const twoLifts = performedOnce(
      afterPacedWorkout({
        lifterRecord: startedStrongLifts(),
        pacedSetsByExerciseId: {
          squat: [timedSet(10, 10)],
          'bench-press': [timedSet(15, 10)],
        },
      })
    )

    expect(
      beatsBySet(
        twoLifts,
        observationsOf(
          twoLifts,
          traceFromStart(Array.from({ length: 20 }, (_, index) => 100 + index))
        )
      )
    ).toEqual([
      [
        [102, 103],
        [104, 105, 106],
      ],
      [[107, 108], []],
    ])
  })

  it('should take a warm-up another writer stored ending as a set does for no set’s', () => {
    const { exercise, performedSets } = someOrFail(Arr.head(performedWorkout.performedLifts))
    const firstSetSpan = someOrFail(
      Option.flatMap(Option.fromNullable(performedSets[0]), ({ timing }) => timing)
    ).span
    const warmUpOverFirstSet = made(
      HeartRateObservation.make({
        observationId: 'other-writer',
        workoutProcedure: performedWorkout.workoutProcedure,
        during: { kind: 'warm-up', exercise },
        trace: someOrFail(
          HeartRateTrace.within(traceFromStart(Array.from({ length: 20 }, () => 60)), firstSetSpan)
        ),
        end: firstSetSpan.end,
      })
    )

    expect(beatsBySet(performedWorkout, [warmUpOverFirstSet, ...stored])).toEqual(
      beatsBySet(performedWorkout)
    )
  })

  it('should take no rest after another lift’s warm-up for a set’s recovery, though it starts within a sample of the set’s end', () => {
    // A squat from 0:11 to 0:21, a warm-up for the bench press from 0:22 to
    // 0:24 and its set at 0:40: the first sample after the squat, at 0:25, is
    // the rest after the warm-up's.
    const squatThenWarmUp = performedOnce(
      afterPacedWorkout({
        lifterRecord: startedStrongLifts(),
        pacedSetsByExerciseId: { squat: [timedSet(11, 10)], 'bench-press': [timedSet(19, 10)] },
      })
    )
    const measured = observationsOf(
      squatThenWarmUp,
      traceFromStart(Array.from({ length: 12 }, (_, index) => 100 + index)),
      { 'sr-bench-press': spanFromStart(22, 24) }
    )

    expect(notesAndSecondsOf(measured).map(([note]) => note)).toEqual([
      'During a set of Squat',
      'Resting after warming up for Bench Press',
      'During a set of Bench Press',
    ])
    expect(beatsBySet(squatThenWarmUp, measured)).toEqual([
      [[103, 104], []],
      [[108, 109], []],
    ])
  })

  it('should end the recovery of a lift’s last set where the warm-up for the next starts, and give the warm-up to no set', () => {
    const twoLifts = squatThenBench()

    expect(
      beatsBySet(
        twoLifts,
        observationsOf(
          twoLifts,
          traceFromStart(Array.from({ length: 20 }, (_, index) => 100 + index)),
          { 'sr-bench-press': spanFromStart(30, 50) }
        )
      )
    ).toEqual([
      [
        [102, 103],
        [104, 105],
      ],
      [[112, 113], []],
    ])
  })

  it('should read the highest over the rest too, and the lowest over the rest alone', () => {
    // It goes on rising for a sample after the set, then falls.
    const [setHeartRate] = WorkoutHeartRate.forEachTimedSet(
      performedWorkout,
      observationsOf(performedWorkout, traceFromStart([90, 91, 120, 140, 146, 130, 111]))
    ).values()

    expect(Option.map(Option.fromNullable(setHeartRate), WorkoutHeartRate.highestOf)).toEqual(
      Option.some(Option.some(146))
    )
    expect(Option.map(Option.fromNullable(setHeartRate), WorkoutHeartRate.lowestAfterOf)).toEqual(
      Option.some(Option.some(111))
    )
  })

  it('should have nothing of another workout', () => {
    const otherWorkouts = stored.map((observation) => ({
      ...observation,
      partOf: [{ ...observation.partOf[0], reference: 'Procedure/other' }],
    }))

    expect(WorkoutHeartRate.forEachTimedSet(performedWorkout, otherWorkouts).size).toBe(0)
  })
})

describe('a workout whose heart rate was measured', () => {
  const recorded = ((): LifterRecord => {
    const lifterRecord = afterSquats([timedSet(10, 10), timedSet(15, 10), timedSet(15, 10)])
    return {
      ...lifterRecord,
      heartRateObservations: observationsOf(
        performedOnce(lifterRecord),
        traceFromStart(Array.from({ length: 20 }, (_, index) => 100 + index))
      ),
    }
  })()

  it('should have its heart rates withdrawn with it when it is removed', () => {
    const removed = made(
      SubmittedWorkout.remove({
        submittedWorkout: latestSubmittedWorkoutOf(recorded),
        workoutProcedures: recorded.workoutProcedures,
      })
    )

    const withdrawnIds = removed.withdrawnObservations.map(({ id }) => id)
    expect(recorded.heartRateObservations).toHaveLength(5)
    expect(withdrawnIds).toEqual(
      expect.arrayContaining(recorded.heartRateObservations.map(({ id }) => id))
    )
    expect(new Set(removed.withdrawnObservations.map(({ status }) => status))).toEqual(
      new Set(['entered-in-error'])
    )
  })

  it('should keep its heart rates untouched when a set is corrected away', () => {
    const submittedWorkout = latestSubmittedWorkoutOf(recorded)
    const { squat = [] } = SubmittedWorkout.performedSetsByExerciseIdOf(submittedWorkout)

    const written = SubmittedWorkout.correctedResourcesOf(
      made(
        SubmittedWorkout.correct({
          submittedWorkout,
          workoutProcedures: recorded.workoutProcedures,
          setsByExerciseId: { squat: squat.filter((_, index) => index !== 1) },
          mintId: () => 'unused',
        })
      )
    ).map(({ id }) => id)

    expect(recorded.heartRateObservations.filter(({ id }) => written.includes(id))).toEqual([])
  })

  it('should have them written with the workout by submitting it', () => {
    const lifterRecord = startedStrongLifts()
    const start = lifterWorkoutStartAt(0)
    const at = (seconds: number): DateTime.Utc => DateTime.add(start, { seconds })
    const submitted = made(
      PlannedWorkout.submit({
        plannedWorkout: made(PlannedWorkout.make(lifterRecord)),
        subject: someOrFail(Arr.head(recorded.workoutProcedures)).subject,
        start,
        end: at(60),
        setsByExerciseId: {
          squat: [{ reps: 5, isClean: true, span: Option.some({ start: at(10), end: at(20) }) }],
        },
        heartRate: Option.some({ trace: traceFromStart([90, 92, 110, 118]), mintId: () => 'hr' }),
        mintId: (idToMint) => JSON.stringify(idToMint),
      })
    )

    expect(PlannedWorkout.resourcesToWriteOf(submitted).map(({ id }) => id)).toContain('hr')
  })

  it('should refuse a warm-up of an exercise the day does not run, as it refuses sets', () => {
    const lifterRecord = startedStrongLifts()
    const start = lifterWorkoutStartAt(0)
    const at = (seconds: number): DateTime.Utc => DateTime.add(start, { seconds })

    const refused = PlannedWorkout.submit({
      plannedWorkout: made(PlannedWorkout.make(lifterRecord)),
      subject: someOrFail(Arr.head(recorded.workoutProcedures)).subject,
      start,
      end: at(60),
      setsByExerciseId: {
        squat: [{ reps: 5, isClean: true, span: Option.some({ start: at(10), end: at(20) }) }],
      },
      warmUpSpansByExerciseId: { deadlift: { start: at(0), end: at(5) } },
      mintId: (idToMint) => JSON.stringify(idToMint),
    })

    expect(Either.getLeft(refused)).toEqual(
      Option.some(
        new PlannedWorkout.ExerciseNotInPlannedWorkout({ exerciseIds: ['deadlift'], dayLabel: 'A' })
      )
    )
  })

  it('should have a warm-up written by its exercise, and none for an exercise with no set', () => {
    const lifterRecord = startedStrongLifts()
    const start = lifterWorkoutStartAt(0)
    const at = (seconds: number): DateTime.Utc => DateTime.add(start, { seconds })
    const submitted = made(
      PlannedWorkout.submit({
        plannedWorkout: made(PlannedWorkout.make(lifterRecord)),
        subject: someOrFail(Arr.head(recorded.workoutProcedures)).subject,
        start,
        end: at(60),
        setsByExerciseId: {
          squat: [{ reps: 5, isClean: true, span: Option.some({ start: at(10), end: at(20) }) }],
        },
        heartRate: Option.some({
          trace: traceFromStart([90, 92, 110, 118]),
          mintId: (index) => `hr-${index}`,
        }),
        warmUpSpansByExerciseId: {
          squat: { start: at(0), end: at(5) },
          'bench-press': { start: at(25), end: at(30) },
        },
        mintId: (idToMint) => JSON.stringify(idToMint),
      })
    )

    expect(notesAndSecondsOf(submitted.heartRateObservations)).toEqual([
      ['Warming up for Squat', 5],
      ['Resting after warming up for Squat', 5],
      ['During a set of Squat', 10],
    ])
  })
})

describe('HeartRateObservation.Schema', () => {
  it('should refuse a set, and tell one from a heart rate', () => {
    const lifterRecord = afterSquats([timedSet(10, 10)])
    const set: Observation.Type = someOrFail(Arr.head(lifterRecord.exerciseSetObservations))
    const [heartRate] = observationsOf(performedOnce(lifterRecord), traceFromStart([1, 2, 110]))

    expect(Either.isLeft(Schema.decodeEither(HeartRateObservation.Schema)(set))).toBe(true)
    expect(HeartRateObservation.isOfHeartRate(set)).toBe(false)
    expect(heartRate).toSatisfy(HeartRateObservation.isOfHeartRate)
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(Schema.typeSchema(ExerciseSetObservation.Schema))(heartRate)
      )
    ).toBe(true)
  })
})

type PacedSet = Parameters<typeof afterPacedWorkout>[0]['pacedSetsByExerciseId'][string][number]

function timedSet(restSeconds: number, tookSeconds: number): PacedSet {
  return { reps: 5, restSeconds, tookSeconds, isTimed: true }
}

const pacedSquatsArb: fc.Arbitrary<readonly PacedSet[]> = fc.array(
  fc.record({
    reps: fc.nat({ max: 5 }),
    restSeconds: fc.integer({ min: 1, max: 60 }),
    tookSeconds: fc.integer({ min: 5, max: 40 }),
    isTimed: fc.boolean(),
  }),
  { minLength: 1, maxLength: 5 }
)

const samplesArb: fc.Arbitrary<readonly (number | null)[]> = fc.array(
  fc.option(fc.integer({ min: 40, max: 220 })),
  { maxLength: 120 }
)

/** `samples` from the start of the first workout, one every 5 seconds. */
function traceFromStart(samples: readonly (number | null)[]): HeartRateTrace.Type {
  return {
    start: lifterWorkoutStartAt(0),
    period: Duration.seconds(5),
    samples: samples.map(Option.fromNullable),
  }
}

function observationsOf(
  performedWorkout: PerformedWorkout.Type,
  trace: HeartRateTrace.Type,
  warmUpSpans: WorkoutHeartRate.WarmUpSpansByServiceRequestId = {}
): readonly HeartRateObservation.Type[] {
  return made(
    WorkoutHeartRate.observationsOf({
      workoutHeartRate: { trace, mintId: (index) => `hr-${index}` },
      performedWorkout,
      warmUpSpans,
    })
  )
}

/** From `startSeconds` to `endSeconds` after the start of the first workout. */
function spanFromStart(startSeconds: number, endSeconds: number): ExerciseSetObservation.Span {
  const start = lifterWorkoutStartAt(0)
  return {
    start: DateTime.add(start, { seconds: startSeconds }),
    end: DateTime.add(start, { seconds: endSeconds }),
  }
}

/** Each observation's note and how many seconds it is over. */
function notesAndSecondsOf(
  observations: readonly HeartRateObservation.Type[]
): readonly (readonly [string, number])[] {
  return observations.map(({ note, effectivePeriod }) => [
    note.map(({ text }) => text).join(),
    DateTime.distance(effectivePeriod.start, effectivePeriod.end) / 1000,
  ])
}

/** A squat of 10 seconds at 0:10, then a bench press of 10 at 1:00. */
function squatThenBench(): PerformedWorkout.Type {
  return performedOnce(
    afterPacedWorkout({
      lifterRecord: startedStrongLifts(),
      pacedSetsByExerciseId: { squat: [timedSet(10, 10)], 'bench-press': [timedSet(40, 10)] },
    })
  )
}

function startedStrongLifts(): LifterRecord {
  return startedLifterRecord({
    trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition('plan-1'),
    startingLoads: StrongLifts5x5.STARTING_LOADS,
  })
}

function afterSquats(squat: readonly PacedSet[]): LifterRecord {
  return afterPacedWorkout({
    lifterRecord: startedStrongLifts(),
    pacedSetsByExerciseId: { squat },
  })
}

function performedOnce(lifterRecord: LifterRecord): PerformedWorkout.Type {
  return someOrFail(Arr.head(PerformedWorkout.forEachCompleted(lifterRecord)))
}
