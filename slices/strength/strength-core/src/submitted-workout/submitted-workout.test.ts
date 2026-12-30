import { type FhirResourceWithId, Observation } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import {
  Array as Arr,
  DateTime,
  Either,
  FastCheck as fc,
  Option,
  Order,
  Record as EffectRecord,
  Schema,
} from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as ExerciseRequest from '../exercise-request/exercise-request.ts'
import * as ExerciseSetObservation from '../exercise-set-observation/exercise-set-observation.ts'
import * as ExerciseConcept from '../exercise/exercise-concept.ts'
import * as Load from '../load/load.ts'
import * as PlannedWorkout from '../planned-workout/planned-workout.ts'
import * as StrongLifts5x5 from '../plans/strong-lifts.ts'
import {
  afterLoadChange,
  afterTrainingPlanDefinitionChange,
  afterWorkout,
  cleanUntimedSetsOf,
  editedInPlace,
  type InPlaceEdit,
  latestSubmittedWorkoutOf,
  type LifterRecord,
  made,
  plannedWorkoutOf,
  type SetRepsByExerciseId,
  someOrFail,
  startedLifterRecord,
  SUBJECT,
  submittedOf,
  withCorrected,
  withRemoved,
  withSetsTimed,
  withSubmitted,
} from '../test-helpers.ts'
import * as TrainingPlanDefinition from '../training-plan-definition/training-plan-definition.ts'
import * as WorkoutProcedure from '../workout-procedure/workout-procedure.ts'
import * as SubmittedWorkout from './submitted-workout.ts'

// Each case builds a lifter's record workout by workout through
// `PlannedWorkout.submit`, so a property runs fewer iterations than one over
// a single value.
const RUNS = numRunsFor({ base: 40 })

const strongLifts = StrongLifts5x5.trainingPlanDefinition('plan-1')

/** Every lift of StrongLifts 5×5, by exercise id. */
const EXERCISE_IDS = TrainingPlanDefinition.exercisesOf(strongLifts).map(
  TrainingPlanDefinition.Exercise.exerciseIdOf
)

/** 200 lb at every lift: far enough above the 45 lb floor for a deload to lower it. */
const STARTING_LOADS: ExerciseRequest.StartingLoads = Object.fromEntries(
  EXERCISE_IDS.map((exerciseId) => [exerciseId, made(Load.make({ value: 200, unit: '[lb_av]' }))])
)

/** A lifter who has just started StrongLifts 5×5 at {@link STARTING_LOADS}. */
const startedRecord = startedLifterRecord({
  trainingPlanDefinition: strongLifts,
  startingLoads: STARTING_LOADS,
})

/** What a lifter enters at one lift: every set asked for met, or the reps of each set (none: skipped). */
type SetsEntered = 'met' | readonly number[]

/** What a lifter enters at every lift of the program; a workout takes those of its day. */
type WorkoutEntered = EffectRecord.ReadonlyRecord<string, SetsEntered>

/** Sets entered at one lift, weighted towards a failure so three in a row, and so a deload, turn up. */
const setsEnteredArb: fc.Arbitrary<SetsEntered> = fc.oneof(
  { weight: 2, arbitrary: fc.constant<SetsEntered>('met') },
  { weight: 4, arbitrary: fc.constant<SetsEntered>([4]) },
  { weight: 1, arbitrary: fc.constant<SetsEntered>([]) },
  { weight: 2, arbitrary: fc.array(fc.integer({ min: 0, max: 5 }), { maxLength: 6 }) },
  { weight: 1, arbitrary: fc.array(fc.integer({ min: 0, max: 99 }), { maxLength: 6 }) }
)

const workoutEnteredArb: fc.Arbitrary<WorkoutEntered> = fc.record(
  Object.fromEntries(EXERCISE_IDS.map((exerciseId) => [exerciseId, setsEnteredArb]))
)

/** The reps `PlannedWorkout.submit` takes for the workout due, from what the lifter enters at each lift. */
const setRepsFor = (
  lifterRecord: LifterRecord,
  workoutEntered: WorkoutEntered
): SetRepsByExerciseId =>
  Object.fromEntries(
    plannedWorkoutOf(lifterRecord).plannedWorkoutExercises.flatMap((plannedWorkoutExercise) => {
      const exerciseId = PlannedWorkout.exerciseIdOf(plannedWorkoutExercise)
      const setsEntered = workoutEntered[exerciseId] ?? []
      const setReps =
        setsEntered === 'met'
          ? Arr.replicate(
              ExerciseRequest.repsOf(plannedWorkoutExercise.exerciseRequest),
              ExerciseRequest.setsOf(plannedWorkoutExercise.exerciseRequest)
            )
          : setsEntered
      return setReps.length === 0 ? [] : [[exerciseId, setReps] as const]
    })
  )

/** The lifter's record after each of `workoutsEntered`, in order. */
const recordAfter = (workoutsEntered: readonly WorkoutEntered[]): LifterRecord =>
  workoutsEntered.reduce(
    (lifterRecord, workoutEntered) =>
      afterWorkout({
        lifterRecord,
        setRepsByExerciseId: setRepsFor(lifterRecord, workoutEntered),
      }),
    startedRecord
  )

/** A lifter's record before a workout, and what they enter in it. */
const recordAndWorkoutArb = fc.record({
  before: fc.array(workoutEnteredArb, { maxLength: 6 }).map(recordAfter),
  workoutEntered: workoutEnteredArb,
})

/** The record once the workout due is submitted with `workoutEntered`. */
const afterEntered = (before: LifterRecord, workoutEntered: WorkoutEntered): LifterRecord =>
  afterWorkout({ lifterRecord: before, setRepsByExerciseId: setRepsFor(before, workoutEntered) })

/**
 * A record as it was written with no set timed; the same with some timed on
 * their own, its sets read back last first; and the record before
 * the latest workout.
 */
const recordPartlyTimedArb = fc
  .record({
    recordAndWorkout: recordAndWorkoutArb,
    isTimed: fc.array(fc.boolean(), { minLength: 1, maxLength: 7 }),
  })
  .map(({ recordAndWorkout: { before, workoutEntered }, isTimed }) => {
    const untimed = afterEntered(before, workoutEntered)
    const partlyTimed = withSetsTimed(untimed, isTimed)
    return {
      before,
      untimed,
      partlyTimed: {
        ...partlyTimed,
        exerciseSetObservations: partlyTimed.exerciseSetObservations.toReversed(),
      },
    }
  })

/** What a correction does to one recorded set: nothing, other reps clean or not, or leaves it out. */
const setEditArb: fc.Arbitrary<
  'as recorded' | 'not done' | Pick<PlannedWorkout.PerformedSet, 'reps' | 'isClean'>
> = fc.oneof(
  fc.constant('as recorded' as const),
  fc.constant('not done' as const),
  fc.record({ reps: fc.nat({ max: 9 }), isClean: fc.boolean() })
)

/** The latest submitted workout of a record that has one. */
const latestOf = (lifterRecord: LifterRecord): SubmittedWorkout.Type =>
  latestSubmittedWorkoutOf(lifterRecord)

/**
 * The ids a correction of the workout submitted over `before` mints: those
 * `submittedOf` would mint for the same resource of that workout.
 */
const mintIdAfter =
  (before: LifterRecord) =>
  (idToMint: SubmittedWorkout.IdToMint): string => {
    const index = before.workoutProcedures.length
    return idToMint.resourceType === 'Observation'
      ? `set-${index}-${idToMint.exerciseId}-${idToMint.setIndex}`
      : `sr-${index}-${idToMint.exerciseId}`
  }

/** The latest workout of `after` corrected to what `workoutEntered` enters over `before`, no set timed. */
const correctedTo = ({
  before,
  after,
  workoutEntered,
}: {
  readonly before: LifterRecord
  readonly after: LifterRecord
  readonly workoutEntered: WorkoutEntered
}): SubmittedWorkout.Corrected =>
  made(
    SubmittedWorkout.correct({
      submittedWorkout: latestOf(after),
      workoutProcedures: after.workoutProcedures,
      setsByExerciseId: cleanUntimedSetsOf(setRepsFor(before, workoutEntered)),
      mintId: mintIdAfter(before),
    })
  )

const byId = Order.mapInput(Order.string, ({ id }: { readonly id: string }) => id)

/**
 * A record in one order, each set `final`: two records that hold the same
 * resources compare equal however they were written, and whether or not a
 * set's reps were put right on the way.
 */
const comparable = (lifterRecord: LifterRecord): LifterRecord => ({
  ...lifterRecord,
  exerciseRequests: Arr.sort(lifterRecord.exerciseRequests, byId),
  workoutProcedures: Arr.sort(lifterRecord.workoutProcedures, byId),
  exerciseSetObservations: Arr.sort(lifterRecord.exerciseSetObservations, byId).map(
    (exerciseSetObservation) => ({ ...exerciseSetObservation, status: 'final' as const })
  ),
})

/** A server's store after `writes`, each a `PUT` of a whole resource to its id, in order. */
const storeAfter = (
  writes: readonly FhirResourceWithId[]
): ReadonlyMap<string, FhirResourceWithId> =>
  new Map(writes.map((resource) => [`${resource.resourceType}/${resource.id}`, resource]))

/** Everything a submission writes: the workout, its sets, and each moved request with its next one. */
const submittedResourcesOf = (
  submitted: PlannedWorkout.Submitted
): readonly FhirResourceWithId[] => [
  submitted.workoutProcedure,
  ...submitted.exerciseSetObservations,
  ...submitted.exerciseRequestProgresses.flatMap(({ decision, current, next }) =>
    decision === 'hold' ? [] : [current, ...Option.toArray(next)]
  ),
]

const idsOf = (resources: readonly { readonly id: string }[]): readonly string[] =>
  resources.map(({ id }) => id).toSorted()

/** The latest workout of `after` removed. */
const removedFrom = (after: LifterRecord): SubmittedWorkout.Removed =>
  made(
    SubmittedWorkout.remove({
      submittedWorkout: latestOf(after),
      workoutProcedures: after.workoutProcedures,
    })
  )

/** A workout under way, started the day after the latest workout of `lifterRecord`. */
const startedSince = (lifterRecord: LifterRecord): WorkoutProcedure.Type => {
  const plannedWorkout = plannedWorkoutOf(lifterRecord)
  return made(
    WorkoutProcedure.make({
      procedureId: 'workout-under-way',
      subject: SUBJECT,
      trainingPlanDefinition: plannedWorkout.trainingPlanDefinition,
      trainingPlanDefinitionDay: plannedWorkout.trainingPlanDefinitionDay,
      exerciseRequests: plannedWorkout.plannedWorkoutExercises.map(
        ({ exerciseRequest }) => exerciseRequest
      ),
      start: DateTime.addDuration(
        WorkoutProcedure.startOf(latestOf(lifterRecord).workoutProcedure),
        '1 day'
      ),
    })
  )
}

/** A record whose latest workout another has started after, and the id of that later workout. */
const recordWithLaterWorkoutArb = fc
  .record({
    recordAndWorkout: recordAndWorkoutArb,
    laterWorkout: fc.oneof(
      fc.constant({ kind: 'in-progress' as const }),
      fc.record({ kind: fc.constant('completed' as const), workoutEntered: workoutEnteredArb })
    ),
  })
  .map(({ recordAndWorkout: { before, workoutEntered }, laterWorkout }) => {
    const after = afterEntered(before, workoutEntered)
    const laterWorkoutProcedures =
      laterWorkout.kind === 'in-progress'
        ? [...after.workoutProcedures, startedSince(after)]
        : afterEntered(after, laterWorkout.workoutEntered).workoutProcedures
    return {
      before,
      after,
      workoutEntered,
      laterWorkoutProcedures,
      laterProcedureId: someOrFail(Arr.last(laterWorkoutProcedures)).id,
    }
  })

/**
 * A record whose latest workout was followed by a restart of the program
 * with the weight of some lifts changed, and the refusal that names each of
 * the workout's lifts among them (`None` when it has none of them).
 */
const recordWithLiftsChangedArb = fc
  .record({
    recordAndWorkout: recordAndWorkoutArb,
    changedExerciseIds: fc.subarray([...EXERCISE_IDS], { minLength: 1 }),
  })
  .map(({ recordAndWorkout: { before, workoutEntered }, changedExerciseIds }) => {
    const after = afterEntered(before, workoutEntered)
    const changed = afterTrainingPlanDefinitionChange({
      lifterRecord: after,
      trainingPlanDefinition: strongLifts,
      startingLoads: Object.fromEntries(
        after.exerciseRequests
          .filter(({ status }) => status === 'active')
          .map((exerciseRequest) => {
            const exerciseId = ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest))
            const load = ExerciseRequest.loadOf(exerciseRequest)
            return [
              exerciseId,
              changedExerciseIds.includes(exerciseId)
                ? made(Load.withValue(load, Load.valueOf(load) + 5))
                : load,
            ]
          })
      ),
    })
    const submittedWorkout = latestOf(after)
    const exercises = submittedWorkout.submittedWorkoutExercises.flatMap(
      (submittedWorkoutExercise): readonly SubmittedWorkout.ExerciseAndChange[] => {
        const exerciseId = SubmittedWorkout.exerciseIdOf(submittedWorkoutExercise)
        if (!changedExerciseIds.includes(exerciseId)) return []
        return [
          {
            exerciseId,
            change: Arr.isEmptyReadonlyArray(submittedWorkoutExercise.nextExerciseRequests)
              ? 'request-closed-otherwise'
              : 'next-request-not-active',
          },
        ]
      }
    )
    return {
      before,
      workoutEntered,
      changed,
      refusal: Arr.isNonEmptyReadonlyArray(exercises)
        ? Option.some(
            new SubmittedWorkout.ExerciseChangedSinceSubmitted({
              exercises,
              procedureId: submittedWorkout.workoutProcedure.id,
            })
          )
        : Option.none(),
    }
  })

/** A set as the wire carries it: an `Observation`, decoded and then narrowed. */
const WireExerciseSetObservation = Schema.compose(Observation.Schema, ExerciseSetObservation.Schema)

/** The record as it reads once each of its sets has been to a server and back. */
const withSetsReadBack = (lifterRecord: LifterRecord): LifterRecord => ({
  ...lifterRecord,
  exerciseSetObservations: lifterRecord.exerciseSetObservations.map((exerciseSetObservation) =>
    Schema.decodeUnknownSync(WireExerciseSetObservation)(
      JSON.parse(
        JSON.stringify(Schema.encodeSync(WireExerciseSetObservation)(exerciseSetObservation))
      )
    )
  ),
})

/** The reps the record's latest workout reads back with at the squat, which every day runs first. */
const latestSquatRepsOf = (lifterRecord: LifterRecord): readonly number[] =>
  someOrFail(
    Arr.head(latestOf(lifterRecord).submittedWorkoutExercises)
  ).exerciseSetObservations.map(ExerciseSetObservation.repsOf)

/** The reps of five squat sets, each from none to 99: short of the five asked for, met, or past them. */
const squatRepsArb = fc.array(fc.integer({ min: 0, max: 99 }), { minLength: 5, maxLength: 5 })

/** A record before a workout, what was entered in it, and what it is corrected to. */
const correctionArb = fc.record({
  recordAndWorkout: recordAndWorkoutArb,
  correctedEntered: workoutEnteredArb,
})

describe('a record with some of its sets timed on their own', () => {
  const idAndReps = (
    exerciseSetObservation: ExerciseSetObservation.Type
  ): readonly [string, number] => [
    exerciseSetObservation.id,
    ExerciseSetObservation.repsOf(exerciseSetObservation),
  ]

  it('should be planned from and read back as with none timed, every set in the order entered', () => {
    fc.assert(
      fc.property(recordPartlyTimedArb, ({ untimed, partlyTimed }) => {
        const setsOfEach = (lifterRecord: LifterRecord): unknown => ({
          submitted: latestOf(lifterRecord).submittedWorkoutExercises.map(
            ({ exerciseSetObservations, earlierAttempts }) => [
              exerciseSetObservations.map(idAndReps),
              earlierAttempts.map((attempt) => attempt.exerciseSetObservations.map(idAndReps)),
            ]
          ),
          planned: plannedWorkoutOf(lifterRecord).plannedWorkoutExercises.map(
            ({ exerciseRequest, attempts }) =>
              attempts.map((attempt) => [
                attempt.exerciseSetObservations.map(idAndReps),
                ExerciseRequest.isMetBy(exerciseRequest, attempt),
              ])
          ),
        })

        expect(setsOfEach(partlyTimed)).toEqual(setsOfEach(untimed))
      }),
      { numRuns: RUNS }
    )
  })

  it('should hold, once corrected, the sets as entered: each one kept with its own span, whichever were left out, and each one added with none', () => {
    fc.assert(
      fc.property(
        recordPartlyTimedArb,
        fc.array(setEditArb, { minLength: 6, maxLength: 6 }),
        fc.array(fc.record({ reps: fc.nat({ max: 9 }), isClean: fc.boolean() }), { maxLength: 2 }),
        ({ before, untimed, partlyTimed }, setEdits, setsAdded) => {
          // Arrange
          const setsByExerciseId = EffectRecord.map(
            SubmittedWorkout.performedSetsByExerciseIdOf(latestOf(partlyTimed)),
            (recordedSets): readonly PlannedWorkout.PerformedSet[] => [
              ...recordedSets.flatMap((recordedSet, setIndex) => {
                const setEdit = setEdits[setIndex] ?? 'as recorded'
                if (setEdit === 'not done') return []
                return [setEdit === 'as recorded' ? recordedSet : { ...recordedSet, ...setEdit }]
              }),
              ...setsAdded.map((setAdded) => ({ ...setAdded, span: Option.none() })),
            ]
          )
          const correct = (
            after: LifterRecord,
            setsCorrected: PlannedWorkout.SetsByExerciseId = setsByExerciseId
          ): SubmittedWorkout.Corrected =>
            made(
              SubmittedWorkout.correct({
                submittedWorkout: latestOf(after),
                workoutProcedures: after.workoutProcedures,
                setsByExerciseId: setsCorrected,
                mintId: mintIdAfter(before),
              })
            )

          // Act
          const corrected = correct(partlyTimed)
          const lifterRecord = withCorrected({ lifterRecord: partlyTimed, corrected })

          // Assert
          expect(SubmittedWorkout.performedSetsByExerciseIdOf(latestOf(lifterRecord))).toEqual(
            setsByExerciseId
          )
          // The next loads are decided by the reps and whether each set was clean, whatever is timed.
          const correctedUntimed = correct(
            untimed,
            EffectRecord.map(setsByExerciseId, (sets) =>
              sets.map((set) => ({ ...set, span: Option.none() }))
            )
          )
          expect(corrected.submitted.exerciseRequestProgresses).toEqual(
            correctedUntimed.submitted.exerciseRequestProgresses
          )
          // Saved again after its answer was lost, it finds every set as it left it.
          const savedAgain = correct(lifterRecord)
          expect(savedAgain.submitted.exerciseSetObservations).toEqual(
            corrected.submitted.exerciseSetObservations
          )
          expect(savedAgain.withdrawnObservations).toEqual([])
          // Corrected again with every set clean, each one that was not is clean on the record.
          const everySetClean = EffectRecord.map(setsByExerciseId, (sets) =>
            sets.map((set) => ({ ...set, isClean: true }))
          )
          const cleaned = withCorrected({
            lifterRecord,
            corrected: correct(lifterRecord, everySetClean),
          })
          expect(SubmittedWorkout.performedSetsByExerciseIdOf(latestOf(cleaned))).toEqual(
            everySetClean
          )
        }
      ),
      { numRuns: RUNS }
    )
  })

  describe('with five squat sets, each timed', () => {
    const spanFrom = (minutes: number): Option.Option<ExerciseSetObservation.Span> => {
      const start = DateTime.addDuration(START, `${minutes} minutes`)
      return Option.some({ start, end: DateTime.addDuration(start, '1 minutes') })
    }
    const START = WorkoutProcedure.startOf(
      latestOf(afterEntered(startedRecord, { squat: 'met' })).workoutProcedure
    )

    /** What correcting the squat's `recorded` sets to `entered` writes. */
    const correctionOfSquat = (
      recorded: readonly PlannedWorkout.PerformedSet[],
      entered: readonly PlannedWorkout.PerformedSet[]
    ): SubmittedWorkout.Corrected => {
      const submitted = made(
        PlannedWorkout.submit({
          plannedWorkout: plannedWorkoutOf(startedRecord),
          subject: SUBJECT,
          start: START,
          end: DateTime.addDuration(START, '1 hour'),
          setsByExerciseId: { squat: recorded },
          mintId: (idToMint) =>
            idToMint.resourceType === 'Procedure'
              ? 'workout-0'
              : mintIdAfter(startedRecord)(idToMint),
        })
      )
      const after = withSubmitted({ lifterRecord: startedRecord, submitted })
      return made(
        SubmittedWorkout.correct({
          submittedWorkout: latestOf(after),
          workoutProcedures: after.workoutProcedures,
          setsByExerciseId: { squat: entered },
          mintId: mintIdAfter(startedRecord),
        })
      )
    }

    /** The squat's sets once `recorded` is corrected to `entered`, each by its id. */
    const squatCorrected = (
      recorded: readonly PlannedWorkout.PerformedSet[],
      entered: readonly PlannedWorkout.PerformedSet[]
    ): readonly (readonly [string, PlannedWorkout.PerformedSet])[] => {
      const corrected = correctionOfSquat(recorded, entered)
      return corrected.submitted.exerciseSetObservations.map((exerciseSetObservation) => [
        exerciseSetObservation.id,
        {
          reps: ExerciseSetObservation.repsOf(exerciseSetObservation),
          isClean: ExerciseSetObservation.isClean(exerciseSetObservation),
          span: ExerciseSetObservation.spanIn(
            corrected.submitted.workoutProcedure,
            exerciseSetObservation
          ),
        },
      ])
    }

    it('should keep the time of each set after one left out', () => {
      const first = { reps: 5, isClean: true, span: spanFrom(2) }
      const second = { reps: 5, isClean: true, span: spanFrom(4) }
      const third = { reps: 5, isClean: true, span: spanFrom(6) }
      const fourth = { reps: 4, isClean: true, span: spanFrom(8) }
      const fifth = { reps: 3, isClean: true, span: spanFrom(10) }

      expect(
        squatCorrected([first, second, third, fourth, fifth], [first, second, fourth, fifth])
      ).toEqual([
        ['set-0-squat-0', first],
        ['set-0-squat-1', second],
        ['set-0-squat-2', fourth],
        ['set-0-squat-3', fifth],
      ])
    })

    it('should correct a set made in full to not clean alone, and hold the squat the workout had moved up', () => {
      // Arrange
      const fives = [2, 4, 6, 8, 10].map((minutes) => ({
        reps: 5,
        isClean: true,
        span: spanFrom(minutes),
      }))
      const withThirdNotClean = fives.map((set, setIndex) =>
        setIndex === 2 ? { ...set, isClean: false } : set
      )

      // Act
      const corrected = correctionOfSquat(fives, withThirdNotClean)

      // Assert
      expect(
        corrected.submitted.exerciseSetObservations.map((exerciseSetObservation) => [
          ExerciseSetObservation.repsOf(exerciseSetObservation),
          ExerciseSetObservation.isClean(exerciseSetObservation),
          exerciseSetObservation.status,
        ])
      ).toEqual([
        [5, true, 'final'],
        [5, true, 'final'],
        [5, false, 'corrected'],
        [5, true, 'final'],
        [5, true, 'final'],
      ])
      expect(corrected.submitted.exerciseRequestProgresses.map(({ decision }) => decision)).toEqual(
        ['hold', 'hold', 'hold']
      )
      expect(corrected.reopenedExerciseRequests.map(({ id, status }) => [id, status])).toEqual([
        ['sr-squat', 'active'],
      ])
      expect(corrected.withdrawnExerciseRequests).toHaveLength(1)
      expect(corrected.withdrawnObservations).toEqual([])
    })

    it('should give a set added no time, not that of one left out in the same save', () => {
      const first = { reps: 5, isClean: true, span: spanFrom(2) }
      const second = { reps: 5, isClean: true, span: spanFrom(4) }
      const third = { reps: 4, isClean: true, span: spanFrom(6) }
      const fourth = { reps: 3, isClean: true, span: spanFrom(8) }
      const added = { reps: 5, isClean: true, span: Option.none() }

      expect(squatCorrected([first, second, third, fourth], [first, third, fourth, added])).toEqual(
        [
          ['set-0-squat-0', first],
          ['set-0-squat-1', third],
          ['set-0-squat-2', fourth],
          ['set-0-squat-3', added],
        ]
      )
    })
  })
})

describe('SubmittedWorkout.latest', () => {
  it('should be None for a record with no completed workout', () => {
    expect(SubmittedWorkout.latest(startedRecord)).toEqual(Either.right(Option.none()))
  })

  it('should read back, for any workout just submitted, the Procedure, the sets and each progression PlannedWorkout.submit returned', () => {
    fc.assert(
      fc.property(recordAndWorkoutArb, ({ before, workoutEntered }) => {
        const plannedWorkout = plannedWorkoutOf(before)
        const submitted = submittedOf({
          lifterRecord: before,
          setRepsByExerciseId: setRepsFor(before, workoutEntered),
        })

        const submittedWorkout = latestOf(withSubmitted({ lifterRecord: before, submitted }))

        expect(submittedWorkout.workoutProcedure).toEqual(submitted.workoutProcedure)
        expect(submittedWorkout.trainingPlanDefinitionDay).toBe(
          plannedWorkout.trainingPlanDefinitionDay
        )
        expect(
          submittedWorkout.submittedWorkoutExercises.map(
            ({ exerciseRequest, nextExerciseRequests, exerciseSetObservations }) => ({
              current: exerciseRequest,
              next: Arr.head(nextExerciseRequests),
              nextCount: nextExerciseRequests.length,
              exerciseSetObservations,
            })
          )
        ).toEqual(
          submitted.exerciseRequestProgresses.map(({ current, next }) => ({
            current,
            next,
            nextCount: Option.isSome(next) ? 1 : 0,
            exerciseSetObservations: submitted.exerciseSetObservations.filter(
              (exerciseSetObservation) =>
                ExerciseSetObservation.serviceRequestIdOf(exerciseSetObservation) === current.id
            ),
          }))
        )
        expect(submittedWorkout.submittedWorkoutExercises.map(SubmittedWorkout.decisionOf)).toEqual(
          submitted.exerciseRequestProgresses.map(({ decision }) => decision)
        )
        expect(SubmittedWorkout.plannedWorkoutBefore(submittedWorkout)).toEqual(plannedWorkout)
      }),
      { numRuns: RUNS }
    )
  })
})

describe('SubmittedWorkout.remove', () => {
  it('should leave a record that plans the same workout as before the workout was submitted: the same day, requests, attempts and failure counts', () => {
    fc.assert(
      fc.property(recordAndWorkoutArb, ({ before, workoutEntered }) => {
        const after = afterEntered(before, workoutEntered)

        const removed = removedFrom(after)

        const lifterRecord = withRemoved({ lifterRecord: after, removed })
        expect(plannedWorkoutOf(lifterRecord)).toEqual(plannedWorkoutOf(before))
        expect(comparable(lifterRecord)).toEqual(comparable(before))
      }),
      { numRuns: RUNS }
    )
  })

  it('should leave nothing of the workout that decodes as a live lifting resource', () => {
    fc.assert(
      fc.property(recordAndWorkoutArb, ({ before, workoutEntered }) => {
        const after = afterEntered(before, workoutEntered)
        const submittedWorkout = latestOf(after)

        const removed = removedFrom(after)

        expect(
          Either.isLeft(Schema.decodeEither(WorkoutProcedure.Schema)(removed.withdrawnProcedure))
        ).toBe(true)
        expect(idsOf(removed.withdrawnObservations)).toEqual(
          idsOf(
            after.exerciseSetObservations.filter(
              (exerciseSetObservation) =>
                ExerciseSetObservation.procedureIdOf(exerciseSetObservation) ===
                submittedWorkout.workoutProcedure.id
            )
          )
        )
        expect(
          removed.withdrawnObservations.map((observation) =>
            Either.isLeft(Schema.decodeEither(ExerciseSetObservation.Schema)(observation))
          )
        ).toEqual(removed.withdrawnObservations.map(() => true))
        expect(removed.withdrawnExerciseRequests.map(({ status }) => status)).toEqual(
          removed.withdrawnExerciseRequests.map(() => ExerciseRequest.WITHDRAWN_STATUS)
        )
      }),
      { numRuns: RUNS }
    )
  })

  it('should write only resources the workout wrote, each under its own id, and mint none', () => {
    fc.assert(
      fc.property(recordAndWorkoutArb, ({ before, workoutEntered }) => {
        const submitted = submittedOf({
          lifterRecord: before,
          setRepsByExerciseId: setRepsFor(before, workoutEntered),
        })
        const after = withSubmitted({ lifterRecord: before, submitted })

        const removed = removedFrom(after)

        expect(
          [...storeAfter(SubmittedWorkout.removedResourcesOf(removed)).keys()].toSorted()
        ).toEqual([...storeAfter(submittedResourcesOf(submitted)).keys()].toSorted())
      }),
      { numRuns: RUNS }
    )
  })

  it('should write resources that writing again leaves as they are: a reopened request reopens to itself and a withdrawn one withdraws to itself', () => {
    fc.assert(
      fc.property(recordAndWorkoutArb, ({ before, workoutEntered }) => {
        const removed = removedFrom(afterEntered(before, workoutEntered))
        const resources = SubmittedWorkout.removedResourcesOf(removed)

        expect(storeAfter([...resources, ...resources])).toEqual(storeAfter(resources))
        expect(removed.reopenedExerciseRequests.map(ExerciseRequest.reopen)).toEqual(
          removed.reopenedExerciseRequests
        )
        expect(removed.withdrawnExerciseRequests.map(ExerciseRequest.withdraw)).toEqual(
          removed.withdrawnExerciseRequests
        )
      }),
      { numRuns: RUNS }
    )
  })

  it('should refuse with WorkoutStartedSinceSubmitted once another workout has started, completed or in progress', () => {
    fc.assert(
      fc.property(
        recordWithLaterWorkoutArb,
        ({ after, laterWorkoutProcedures, laterProcedureId }) => {
          const submittedWorkout = latestOf(after)

          const removed = SubmittedWorkout.remove({
            submittedWorkout,
            workoutProcedures: laterWorkoutProcedures,
          })

          expect(removed).toEqual(
            Either.left(
              new SubmittedWorkout.WorkoutStartedSinceSubmitted({
                procedureId: submittedWorkout.workoutProcedure.id,
                laterProcedureIds: [laterProcedureId],
              })
            )
          )
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should refuse with ExerciseChangedSinceSubmitted, naming every exercise, once the program or a lift’s weight has changed since', () => {
    fc.assert(
      fc.property(recordWithLiftsChangedArb, ({ changed, refusal }) => {
        const removed = SubmittedWorkout.remove({
          submittedWorkout: latestOf(changed),
          workoutProcedures: changed.workoutProcedures,
        })

        expect(Either.getLeft(removed)).toEqual(refusal)
      }),
      { numRuns: RUNS }
    )
  })

  it('should refuse a workout whose next request another workout carries out', () => {
    // Arrange: a workout that moved every lift of day A, then another record
    // of the same instant that carries out the squat request it issued
    const after = afterEntered(startedRecord, { squat: 'met' })
    const submittedWorkout = latestOf(after)
    const sameInstantWorkout = made(
      WorkoutProcedure.make({
        procedureId: 'workout-same-instant',
        subject: SUBJECT,
        trainingPlanDefinition: strongLifts,
        trainingPlanDefinitionDay: submittedWorkout.trainingPlanDefinitionDay,
        exerciseRequests: submittedWorkout.submittedWorkoutExercises.flatMap(
          ({ nextExerciseRequests }) => nextExerciseRequests
        ),
        start: WorkoutProcedure.startOf(submittedWorkout.workoutProcedure),
      })
    )

    // Act
    const removed = SubmittedWorkout.remove({
      submittedWorkout,
      workoutProcedures: [...after.workoutProcedures, sameInstantWorkout],
    })

    // Assert
    expect(removed).toEqual(
      Either.left(
        new SubmittedWorkout.ExerciseChangedSinceSubmitted({
          exercises: [{ exerciseId: 'squat', change: 'next-request-attempted' }],
          procedureId: submittedWorkout.workoutProcedure.id,
        })
      )
    )
  })

  it('should refuse a workout that held a lift whose weight was changed by hand since, though the change replaces its request as a deload would', () => {
    // Arrange: the squat failed and held at 200 lb, then the lifter set it to 150 lb
    const after = afterEntered(startedRecord, { squat: [4], 'bench-press': 'met' })
    const changed = afterLoadChange({ lifterRecord: after, exerciseId: 'squat', value: 150 })

    // Act
    const removed = SubmittedWorkout.remove({
      submittedWorkout: latestOf(changed),
      workoutProcedures: changed.workoutProcedures,
    })

    // Assert
    expect(removed).toEqual(
      Either.left(
        new SubmittedWorkout.ExerciseChangedSinceSubmitted({
          exercises: [{ exerciseId: 'squat', change: 'request-closed-otherwise' }],
          procedureId: 'workout-0',
        })
      )
    )
  })

  it('should refuse a workout that moved a lift whose weight was changed by hand since', () => {
    // Arrange: the squat was met and moved to 205 lb, then the lifter set it to 150 lb
    const after = afterEntered(startedRecord, { squat: 'met' })
    const changed = afterLoadChange({ lifterRecord: after, exerciseId: 'squat', value: 150 })

    // Act
    const removed = SubmittedWorkout.remove({
      submittedWorkout: latestOf(changed),
      workoutProcedures: changed.workoutProcedures,
    })

    // Assert
    expect(removed).toEqual(
      Either.left(
        new SubmittedWorkout.ExerciseChangedSinceSubmitted({
          exercises: [{ exerciseId: 'squat', change: 'next-request-not-active' }],
          procedureId: 'workout-0',
        })
      )
    )
  })

  it('should still remove a workout whose other lift’s weight was changed by hand since', () => {
    // Arrange: workouts A and B done; then the bench press, which B did not run, set to 150 lb
    const after = afterEntered(startedRecord, { squat: 'met' })
    const changed = afterLoadChange({
      lifterRecord: afterEntered(after, {}),
      exerciseId: 'bench-press',
      value: 150,
    })

    // Act: workout B, the latest, ran squat, overhead press and deadlift
    const removed = SubmittedWorkout.remove({
      submittedWorkout: latestOf(changed),
      workoutProcedures: changed.workoutProcedures,
    })

    // Assert
    expect(Either.isRight(removed)).toBe(true)
  })

  describe('after the program was edited in place, under its id and url', () => {
    /** StrongLifts 5×5 rewritten under its id: each day and each exercise as `edit` leaves it. */
    const editedStrongLifts = (edit: InPlaceEdit): TrainingPlanDefinition.Type =>
      editedInPlace(strongLifts, edit)

    /** The record once the lifter starts `edited` at the loads they are at, as a saved edit does. */
    const afterEdit = (
      lifterRecord: LifterRecord,
      edited: TrainingPlanDefinition.Type
    ): LifterRecord =>
      afterTrainingPlanDefinitionChange({
        lifterRecord,
        trainingPlanDefinition: edited,
        startingLoads: Object.fromEntries(
          lifterRecord.exerciseRequests
            .filter(({ status }) => status === 'active')
            .map((exerciseRequest) => [
              ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest)),
              ExerciseRequest.loadOf(exerciseRequest),
            ])
        ),
      })

    it('should refuse, naming the lift, when the edit changed the sets it asks for', () => {
      // Arrange: workout A moved the squat to 205 lb; the edit asks three squat sets
      const after = afterEntered(startedRecord, { squat: 'met', 'bench-press': [4] })
      const edited = afterEdit(
        after,
        editedStrongLifts({ setsOf: (exerciseId, sets) => (exerciseId === 'squat' ? 3 : sets) })
      )

      // Act
      const removed = SubmittedWorkout.remove({
        submittedWorkout: latestOf(edited),
        workoutProcedures: edited.workoutProcedures,
      })

      // Assert
      expect(removed).toEqual(
        Either.left(
          new SubmittedWorkout.ExerciseChangedSinceSubmitted({
            exercises: [{ exerciseId: 'squat', change: 'next-request-not-active' }],
            procedureId: 'workout-0',
          })
        )
      )
    })

    it('should refuse, naming the lift, when the edit renamed it, since a rename reissues its request', () => {
      // Arrange: workout A held the bench press at 200 lb; the edit renames it
      const after = afterEntered(startedRecord, { squat: 'met', 'bench-press': [4] })
      const edited = afterEdit(
        after,
        editedStrongLifts({
          nameOf: (exerciseId, name) =>
            exerciseId === 'bench-press' ? 'Incline Bench Press' : name,
        })
      )
      expect(
        edited.exerciseRequests
          .filter(({ status }) => status === 'active')
          .map((exerciseRequest) =>
            ExerciseConcept.nameOf(ExerciseRequest.exerciseOf(exerciseRequest))
          )
      ).toContain('Incline Bench Press')

      // Act
      const removed = SubmittedWorkout.remove({
        submittedWorkout: latestOf(edited),
        workoutProcedures: edited.workoutProcedures,
      })

      // Assert
      expect(removed).toEqual(
        Either.left(
          new SubmittedWorkout.ExerciseChangedSinceSubmitted({
            exercises: [{ exerciseId: 'bench-press', change: 'request-closed-otherwise' }],
            procedureId: 'workout-0',
          })
        )
      )
    })

    it('should still remove the workout when the edit left the work each lift asks as it was, planning the workout from before it', () => {
      // Arrange: the edit moves only the squat's increment, so every request is kept
      const after = afterEntered(startedRecord, { squat: 'met', 'bench-press': [4] })
      const editedPlan = editedStrongLifts({
        incrementOf: (exerciseId, increment) => (exerciseId === 'squat' ? 10 : increment),
      })
      const edited = afterEdit(after, editedPlan)
      expect(comparable(edited).exerciseRequests).toEqual(comparable(after).exerciseRequests)

      // Act
      const removed = made(
        SubmittedWorkout.remove({
          submittedWorkout: latestOf(edited),
          workoutProcedures: edited.workoutProcedures,
        })
      )

      // Assert: the same day, requests and attempts, under the program as edited
      expect(plannedWorkoutOf(withRemoved({ lifterRecord: edited, removed }))).toEqual(
        plannedWorkoutOf({ ...startedRecord, trainingPlanDefinition: editedPlan })
      )
    })

    it('should say the latest workout’s day is no longer in the program when the edit relabelled it', () => {
      // Arrange: workout A done, then day A renamed
      const after = afterEntered(startedRecord, { squat: 'met' })
      const edited = afterEdit(
        after,
        editedStrongLifts({ dayLabelOf: (label) => (label === 'A' ? 'Push' : label) })
      )

      // Act
      const latest = SubmittedWorkout.latest(edited)

      // Assert
      expect(latest).toEqual(
        Either.left(
          new SubmittedWorkout.LatestWorkoutNotReadWhole({
            workoutProcedure: someOrFail(Arr.head(after.workoutProcedures)),
            mismatch: 'day-not-in-program',
          })
        )
      )
    })

    it('should say an exercise of the latest workout is no longer in the program when the edit dropped it', () => {
      // Arrange: workout A (squat, bench press, barbell row) done, then the row dropped from the program
      const after = afterEntered(startedRecord, { squat: 'met' })
      const edited = afterEdit(
        after,
        editedStrongLifts({ keepsExercise: (exerciseId) => exerciseId !== 'barbell-row' })
      )

      // Act
      const latest = SubmittedWorkout.latest(edited)

      // Assert
      expect(latest).toEqual(
        Either.left(
          new SubmittedWorkout.LatestWorkoutNotReadWhole({
            workoutProcedure: someOrFail(Arr.head(after.workoutProcedures)),
            mismatch: 'exercise-not-in-program',
          })
        )
      )
    })

    it('should say a request of the latest workout is not in the record when it was not read', () => {
      const after = afterEntered(startedRecord, { squat: 'met' })

      const latest = SubmittedWorkout.latest({
        ...after,
        exerciseRequests: after.exerciseRequests.filter(({ id }) => id !== 'sr-bench-press'),
      })

      expect(Either.getLeft(latest).pipe(Option.map(({ mismatch }) => mismatch))).toEqual(
        Option.some('exercise-request-not-in-record')
      )
    })
  })

  it('should refuse a workout whose request several requests replace', () => {
    // Arrange: a second request that replaces the squat request the workout closed
    const after = afterEntered(startedRecord, { squat: 'met' })
    const nextSquatRequest = someOrFail(
      Arr.findFirst(after.exerciseRequests, ({ id }) => id === 'sr-0-squat')
    )

    // Act
    const removed = SubmittedWorkout.remove({
      submittedWorkout: latestOf({
        ...after,
        exerciseRequests: [...after.exerciseRequests, { ...nextSquatRequest, id: 'sr-twin' }],
      }),
      workoutProcedures: after.workoutProcedures,
    })

    // Assert
    expect(removed).toEqual(
      Either.left(
        new SubmittedWorkout.ExerciseChangedSinceSubmitted({
          exercises: [{ exerciseId: 'squat', change: 'several-next-requests' }],
          procedureId: 'workout-0',
        })
      )
    )
  })
})

describe('SubmittedWorkout.correct', () => {
  it('should return every resource as the record holds it when the reps are the ones recorded', () => {
    fc.assert(
      fc.property(recordAndWorkoutArb, ({ before, workoutEntered }) => {
        const after = afterEntered(before, workoutEntered)
        const submittedWorkout = latestOf(after)

        const corrected = correctedTo({ before, after, workoutEntered })

        expect(corrected).toEqual({
          submitted: {
            workoutProcedure: submittedWorkout.workoutProcedure,
            exerciseSetObservations: submittedWorkout.submittedWorkoutExercises.flatMap(
              ({ exerciseSetObservations }) => exerciseSetObservations
            ),
            heartRateObservations: [],
            exerciseRequestProgresses: submittedWorkout.submittedWorkoutExercises.map(
              ({ exerciseRequest, nextExerciseRequests }, exerciseIndex) => ({
                decision: corrected.submitted.exerciseRequestProgresses[exerciseIndex]?.decision,
                current: exerciseRequest,
                next: Arr.head(nextExerciseRequests),
              })
            ),
          },
          withdrawnObservations: [],
          reopenedExerciseRequests: [],
          withdrawnExerciseRequests: [],
        })
        const lifterRecord = withCorrected({ lifterRecord: after, corrected })
        expect(Arr.sort(lifterRecord.exerciseRequests, byId)).toEqual(
          Arr.sort(after.exerciseRequests, byId)
        )
        expect(Arr.sort(lifterRecord.exerciseSetObservations, byId)).toEqual(
          Arr.sort(after.exerciseSetObservations, byId)
        )
      }),
      { numRuns: RUNS }
    )
  })

  it('should write, with no set timed, each set recorded with nothing but its reps and status changed, the ones past them over the workout, and withdraw the last ones', () => {
    fc.assert(
      fc.property(
        correctionArb,
        ({ recordAndWorkout: { before, workoutEntered }, correctedEntered }) => {
          // Arrange
          const after = afterEntered(before, workoutEntered)
          const { workoutProcedure, submittedWorkoutExercises } = latestOf(after)
          const setRepsCorrected = setRepsFor(before, correctedEntered)
          const submittedFirst = submittedOf({
            lifterRecord: before,
            setRepsByExerciseId: setRepsCorrected,
          })

          // Act
          const corrected = correctedTo({ before, after, workoutEntered: correctedEntered })

          // Assert
          const expected = submittedWorkoutExercises.map((submittedWorkoutExercise) => {
            const recordedSets = submittedWorkoutExercise.exerciseSetObservations
            const setReps =
              setRepsCorrected[SubmittedWorkout.exerciseIdOf(submittedWorkoutExercise)] ?? []
            const added = submittedFirst.exerciseSetObservations.filter(
              (set) =>
                ExerciseSetObservation.serviceRequestIdOf(set) ===
                  submittedWorkoutExercise.exerciseRequest.id &&
                !recordedSets.some(({ id }) => id === set.id)
            )
            return {
              written: [
                ...Arr.zip(recordedSets, setReps).map(([recorded, reps]) =>
                  recorded.valueInteger === reps
                    ? recorded
                    : { ...recorded, status: 'corrected', valueInteger: reps }
                ),
                ...added,
              ],
              withdrawn: recordedSets
                .slice(setReps.length)
                .map((recorded) => ({ ...recorded, status: 'entered-in-error' })),
            }
          })
          expect(corrected.submitted.exerciseSetObservations).toEqual(
            expected.flatMap(({ written }) => written)
          )
          expect(corrected.withdrawnObservations).toEqual(
            expected.flatMap(({ withdrawn }) => withdrawn)
          )
          for (const added of corrected.submitted.exerciseSetObservations)
            expect(ExerciseSetObservation.spanIn(workoutProcedure, added)).toEqual(Option.none())
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should leave the record PlannedWorkout.submit would have left had the corrected reps been submitted first: the same decisions, loads and next workout planned', () => {
    fc.assert(
      fc.property(
        correctionArb,
        ({ recordAndWorkout: { before, workoutEntered }, correctedEntered }) => {
          const after = afterEntered(before, workoutEntered)
          const submittedFirst = submittedOf({
            lifterRecord: before,
            setRepsByExerciseId: setRepsFor(before, correctedEntered),
          })

          const corrected = correctedTo({ before, after, workoutEntered: correctedEntered })

          expect(
            corrected.submitted.exerciseRequestProgresses.map(({ decision }) => decision)
          ).toEqual(submittedFirst.exerciseRequestProgresses.map(({ decision }) => decision))
          const lifterRecord = withCorrected({ lifterRecord: after, corrected })
          const lifterRecordSubmittedFirst = withSubmitted({
            lifterRecord: before,
            submitted: submittedFirst,
          })
          expect(comparable(lifterRecord)).toEqual(comparable(lifterRecordSubmittedFirst))
          expect(plannedSummaryOf(lifterRecord)).toEqual(
            plannedSummaryOf(lifterRecordSubmittedFirst)
          )
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should keep the id of the Procedure, of every set still entered and of every request still issued', () => {
    fc.assert(
      fc.property(
        correctionArb,
        ({ recordAndWorkout: { before, workoutEntered }, correctedEntered }) => {
          const after = afterEntered(before, workoutEntered)
          const submittedWorkout = latestOf(after)

          const corrected = correctedTo({ before, after, workoutEntered: correctedEntered })

          expect(corrected.submitted.workoutProcedure).toBe(submittedWorkout.workoutProcedure)
          for (const [submittedWorkoutExercise, exerciseRequestProgress] of Arr.zip(
            submittedWorkout.submittedWorkoutExercises,
            corrected.submitted.exerciseRequestProgresses
          )) {
            const recordedSetIds = submittedWorkoutExercise.exerciseSetObservations.map(
              ({ id }) => id
            )
            const correctedSetIds = corrected.submitted.exerciseSetObservations
              .filter(
                (exerciseSetObservation) =>
                  ExerciseSetObservation.serviceRequestIdOf(exerciseSetObservation) ===
                  submittedWorkoutExercise.exerciseRequest.id
              )
              .map(({ id }) => id)
            const stillEntered = Math.min(recordedSetIds.length, correctedSetIds.length)
            expect(correctedSetIds.slice(0, stillEntered)).toEqual(
              recordedSetIds.slice(0, stillEntered)
            )
            expect(exerciseRequestProgress.current.id).toBe(
              submittedWorkoutExercise.exerciseRequest.id
            )
            const recordedNextId = Arr.head(submittedWorkoutExercise.nextExerciseRequests).pipe(
              Option.map(({ id }) => id)
            )
            const correctedNextId = Option.map(exerciseRequestProgress.next, ({ id }) => id)
            if (Option.isSome(recordedNextId) && Option.isSome(correctedNextId))
              expect(correctedNextId).toEqual(recordedNextId)
          }
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should withdraw each set no longer entered and each next request no longer issued', () => {
    fc.assert(
      fc.property(
        correctionArb,
        ({ recordAndWorkout: { before, workoutEntered }, correctedEntered }) => {
          const after = afterEntered(before, workoutEntered)
          const submittedWorkout = latestOf(after)

          const corrected = correctedTo({ before, after, workoutEntered: correctedEntered })

          const correctedSetIds = new Set(
            corrected.submitted.exerciseSetObservations.map(({ id }) => id)
          )
          expect(idsOf(corrected.withdrawnObservations)).toEqual(
            idsOf(
              submittedWorkout.submittedWorkoutExercises
                .flatMap(({ exerciseSetObservations }) => exerciseSetObservations)
                .filter(({ id }) => !correctedSetIds.has(id))
            )
          )
          expect(corrected.withdrawnObservations.map(({ status }) => status)).toEqual(
            corrected.withdrawnObservations.map(() => 'entered-in-error')
          )
          const noLongerIssued = Arr.zip(
            submittedWorkout.submittedWorkoutExercises,
            corrected.submitted.exerciseRequestProgresses
          ).flatMap(([{ nextExerciseRequests }, { next }]) =>
            Option.isNone(next) ? nextExerciseRequests : []
          )
          expect(corrected.withdrawnExerciseRequests).toEqual(
            noLongerIssued.map(ExerciseRequest.withdraw)
          )
          expect(idsOf(corrected.reopenedExerciseRequests)).toEqual(
            idsOf(
              noLongerIssued.flatMap(ExerciseRequest.replacedServiceRequestIdsOf).map((id) => ({
                id,
              }))
            )
          )
          expect(corrected.reopenedExerciseRequests.map(({ status }) => status)).toEqual(
            corrected.reopenedExerciseRequests.map(() => 'active')
          )
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should equal remove then PlannedWorkout.submit under the same ids, one final state per resource id', () => {
    fc.assert(
      fc.property(
        correctionArb,
        ({ recordAndWorkout: { before, workoutEntered }, correctedEntered }) => {
          const after = afterEntered(before, workoutEntered)
          const removed = removedFrom(after)
          const submittedAgain = submittedOf({
            lifterRecord: withRemoved({ lifterRecord: after, removed }),
            setRepsByExerciseId: setRepsFor(before, correctedEntered),
          })

          const corrected = correctedTo({ before, after, workoutEntered: correctedEntered })

          const eachSetFinal = (
            store: ReadonlyMap<string, FhirResourceWithId>
          ): ReadonlyMap<string, FhirResourceWithId> =>
            new Map(
              [...store].map(([key, resource]) => [
                key,
                resource.resourceType === 'Observation' && resource.status === 'corrected'
                  ? { ...resource, status: 'final' as const }
                  : resource,
              ])
            )
          const recordedResources = submittedResourcesOf(
            submittedOf({
              lifterRecord: before,
              setRepsByExerciseId: setRepsFor(before, workoutEntered),
            })
          )
          expect(
            eachSetFinal(
              storeAfter([
                ...recordedResources,
                ...SubmittedWorkout.correctedResourcesOf(corrected),
              ])
            )
          ).toEqual(
            storeAfter([
              ...recordedResources,
              ...SubmittedWorkout.removedResourcesOf(removed),
              ...submittedResourcesOf(submittedAgain),
            ])
          )
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should mark a set whose reps changed corrected and leave the others as the record holds them', () => {
    fc.assert(
      fc.property(
        correctionArb,
        ({ recordAndWorkout: { before, workoutEntered }, correctedEntered }) => {
          const after = afterEntered(before, workoutEntered)
          const recordedSetsById = new Map(
            after.exerciseSetObservations.map((exerciseSetObservation) => [
              exerciseSetObservation.id,
              exerciseSetObservation,
            ])
          )

          const corrected = correctedTo({ before, after, workoutEntered: correctedEntered })

          for (const exerciseSetObservation of corrected.submitted.exerciseSetObservations) {
            const recorded = Option.fromNullable(recordedSetsById.get(exerciseSetObservation.id))
            const repsAsRecorded = Option.exists(
              recorded,
              (recordedSet) =>
                ExerciseSetObservation.repsOf(recordedSet) ===
                ExerciseSetObservation.repsOf(exerciseSetObservation)
            )
            if (repsAsRecorded) expect(Option.some(exerciseSetObservation)).toEqual(recorded)
            else
              expect(exerciseSetObservation.status).toBe(
                Option.isSome(recorded) ? 'corrected' : 'final'
              )
          }
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should keep any reps from 0 to 99 through a submission, the record and a correction', () => {
    fc.assert(
      fc.property(squatRepsArb, squatRepsArb, (submittedReps, correctedReps) => {
        const after = withSetsReadBack(afterEntered(startedRecord, { squat: submittedReps }))
        expect(latestSquatRepsOf(after)).toEqual(submittedReps)

        const corrected = withSetsReadBack(
          withCorrected({
            lifterRecord: after,
            corrected: correctedTo({
              before: startedRecord,
              after,
              workoutEntered: { squat: correctedReps },
            }),
          })
        )

        expect(latestSquatRepsOf(corrected)).toEqual(correctedReps)
      }),
      { numRuns: RUNS }
    )
  })

  it('should decide the same next loads for sets past the reps asked for as for sets that reach them', () => {
    fc.assert(
      fc.property(squatRepsArb, (squatReps) => {
        const atMostAskedFor = squatReps.map((reps) => Math.min(reps, 5))

        const after = afterEntered(startedRecord, { squat: squatReps })

        expect(after.exerciseRequests).toEqual(
          afterEntered(startedRecord, { squat: atMostAskedFor }).exerciseRequests
        )
      }),
      { numRuns: RUNS }
    )
  })

  it('should undo itself: correcting back to the first reps leaves the first decisions and loads', () => {
    fc.assert(
      fc.property(
        correctionArb,
        ({ recordAndWorkout: { before, workoutEntered }, correctedEntered }) => {
          const after = afterEntered(before, workoutEntered)
          const corrected = withCorrected({
            lifterRecord: after,
            corrected: correctedTo({ before, after, workoutEntered: correctedEntered }),
          })

          const correctedBack = withCorrected({
            lifterRecord: corrected,
            corrected: correctedTo({ before, after: corrected, workoutEntered }),
          })

          expect(plannedSummaryOf(correctedBack)).toEqual(plannedSummaryOf(after))
          expect(comparable(correctedBack)).toEqual(comparable(after))
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should turn any decision into any other, and plan the next workout accordingly', () => {
    // Arrange: two failed squat workouts, so the third decides all three
    // ways: met increments, failed deloads, skipped holds
    const failedSquat: WorkoutEntered = {
      squat: [5, 5, 5, 5, 4],
      'bench-press': 'met',
      'barbell-row': 'met',
      'overhead-press': 'met',
      deadlift: 'met',
    }
    const before = recordAfter([failedSquat, failedSquat])
    const enteredFor: { readonly [Decision in ExerciseRequest.Decision]: WorkoutEntered } = {
      increment: { ...failedSquat, squat: 'met' },
      hold: { ...failedSquat, squat: [] },
      deload: failedSquat,
    }
    const squatOf = (lifterRecord: LifterRecord): PlannedWorkout.Exercise =>
      someOrFail(
        Arr.findFirst(
          plannedWorkoutOf(lifterRecord).plannedWorkoutExercises,
          (plannedWorkoutExercise) =>
            PlannedWorkout.exerciseIdOf(plannedWorkoutExercise) === 'squat'
        )
      )
    const squatPlannedOf = (
      lifterRecord: LifterRecord
    ): { readonly load: number; readonly consecutiveFailures: number } => ({
      load: Load.valueOf(ExerciseRequest.loadOf(squatOf(lifterRecord).exerciseRequest)),
      consecutiveFailures: PlannedWorkout.consecutiveFailuresOf(squatOf(lifterRecord)),
    })
    const decisions: readonly ExerciseRequest.Decision[] = ['increment', 'hold', 'deload']
    expect(
      decisions.map((decision) => squatPlannedOf(afterEntered(before, enteredFor[decision])))
    ).toEqual([
      { load: 205, consecutiveFailures: 0 },
      { load: 200, consecutiveFailures: 2 },
      { load: 180, consecutiveFailures: 0 },
    ])

    for (const first of decisions) {
      for (const corrected of decisions) {
        const after = afterEntered(before, enteredFor[first])

        // Act
        const lifterRecord = withCorrected({
          lifterRecord: after,
          corrected: correctedTo({ before, after, workoutEntered: enteredFor[corrected] }),
        })

        // Assert
        expect({ first, corrected, planned: squatPlannedOf(lifterRecord) }).toEqual({
          first,
          corrected,
          planned: squatPlannedOf(afterEntered(before, enteredFor[corrected])),
        })
      }
    }
  })

  it('should refuse as remove refuses', () => {
    fc.assert(
      fc.property(
        recordWithLaterWorkoutArb,
        recordWithLiftsChangedArb,
        workoutEnteredArb,
        (startedSinceCase, liftsChangedCase, correctedEntered) => {
          const refusedRecords = [
            {
              before: startedSinceCase.before,
              submittedWorkout: latestOf(startedSinceCase.after),
              workoutProcedures: startedSinceCase.laterWorkoutProcedures,
            },
            {
              before: liftsChangedCase.before,
              submittedWorkout: latestOf(liftsChangedCase.changed),
              workoutProcedures: liftsChangedCase.changed.workoutProcedures,
            },
          ]
          for (const { before, submittedWorkout, workoutProcedures } of refusedRecords) {
            const removed = SubmittedWorkout.remove({ submittedWorkout, workoutProcedures })

            const corrected = SubmittedWorkout.correct({
              submittedWorkout,
              workoutProcedures,
              setsByExerciseId: cleanUntimedSetsOf(setRepsFor(before, correctedEntered)),
              mintId: mintIdAfter(before),
            })

            if (Either.isLeft(removed)) expect(corrected).toEqual(removed)
            else expect(Either.isRight(corrected)).toBe(true)
          }
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should refuse reps for an exercise the workout did not run', () => {
    const after = afterEntered(startedRecord, { squat: 'met' })

    const corrected = SubmittedWorkout.correct({
      submittedWorkout: latestOf(after),
      workoutProcedures: after.workoutProcedures,
      setsByExerciseId: cleanUntimedSetsOf({ deadlift: [5] }),
      mintId: mintIdAfter(startedRecord),
    })

    expect(corrected).toEqual(
      Either.left(
        new PlannedWorkout.ExerciseNotInPlannedWorkout({ exerciseIds: ['deadlift'], dayLabel: 'A' })
      )
    )
  })
})

describe('writing a removal or a correction', () => {
  it('should end in the same record when any prefix of the entries landed and the same write is sent again', () => {
    fc.assert(
      fc.property(
        correctionArb,
        fc.nat(),
        ({ recordAndWorkout: { before, workoutEntered }, correctedEntered }, landedSeed) => {
          const after = afterEntered(before, workoutEntered)
          const recordedResources = [
            ...after.exerciseRequests,
            ...after.workoutProcedures,
            ...after.exerciseSetObservations,
          ]
          const writes = [
            SubmittedWorkout.removedResourcesOf(removedFrom(after)),
            SubmittedWorkout.correctedResourcesOf(
              correctedTo({ before, after, workoutEntered: correctedEntered })
            ),
          ]
          for (const write of writes) {
            const landed = write.slice(0, landedSeed % (write.length + 1))

            expect(storeAfter([...recordedResources, ...landed, ...write])).toEqual(
              storeAfter([...recordedResources, ...write])
            )
          }
        }
      ),
      { numRuns: RUNS }
    )
  })
})

/**
 * What the lifter's next workout is planned as: its day, and per exercise
 * the request, its load, the failures counted and the reps of each attempt.
 */
function plannedSummaryOf(lifterRecord: LifterRecord): {
  readonly dayLabel: string
  readonly exercises: readonly unknown[]
} {
  const plannedWorkout = plannedWorkoutOf(lifterRecord)
  return {
    dayLabel: TrainingPlanDefinition.Day.labelOf(plannedWorkout.trainingPlanDefinitionDay),
    exercises: plannedWorkout.plannedWorkoutExercises.map((plannedWorkoutExercise) => ({
      exerciseId: PlannedWorkout.exerciseIdOf(plannedWorkoutExercise),
      serviceRequestId: plannedWorkoutExercise.exerciseRequest.id,
      load: ExerciseRequest.loadOf(plannedWorkoutExercise.exerciseRequest),
      consecutiveFailures: PlannedWorkout.consecutiveFailuresOf(plannedWorkoutExercise),
      attemptSetReps: plannedWorkoutExercise.attempts.map((attempt) =>
        attempt.exerciseSetObservations.map(ExerciseSetObservation.repsOf)
      ),
    })),
  }
}
