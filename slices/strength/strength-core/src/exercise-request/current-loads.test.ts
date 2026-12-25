import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, DateTime, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as ExerciseConcept from '../exercise/exercise-concept.ts'
import * as Load from '../load/load.ts'
import * as StrongLifts5x5 from '../plans/strong-lifts.ts'
import { AUTHORED_ON, made, SUBJECT } from '../test-helpers.ts'
import * as ExerciseRequest from './exercise-request.ts'

// Each case makes its `ExerciseRequest`s through their schemas, so a property
// runs fewer iterations than one over plain values.
const RUNS = numRunsFor({ base: 60 })

/** The program the lifter follows. */
const followed = StrongLifts5x5.trainingPlanDefinition('plan-followed')

/** Another program, running the same exercises. */
const other = StrongLifts5x5.trainingPlanDefinition('plan-other')

const loadArb: fc.Arbitrary<Load.Type> = fc
  .integer({ min: 95, max: 500 })
  .map((value) => made(Load.make({ value, unit: '[lb_av]' })))

const exerciseRequestArbOf = (
  trainingPlanDefinition: typeof followed,
  authoredOn: DateTime.Utc = AUTHORED_ON
): fc.Arbitrary<ExerciseRequest.Type> =>
  fc
    .record({
      exerciseId: fc.constantFrom('squat', 'bench-press', 'deadlift'),
      load: loadArb,
      serviceRequestId: fc.uuid(),
    })
    .map((request) =>
      made(
        ExerciseRequest.make({
          ...request,
          subject: SUBJECT,
          trainingPlanDefinition,
          authoredOn,
        })
      )
    )

/** StrongLifts' five lifts followed at `startingLoads`, oldest-authored first. */
const startedAt = (
  startingLoads: ExerciseRequest.StartingLoads
): Arr.NonEmptyReadonlyArray<ExerciseRequest.Type> => {
  const exerciseRequests = made(
    ExerciseRequest.makeForEachExercise({
      subject: SUBJECT,
      trainingPlanDefinition: followed,
      startingLoads,
      mintServiceRequestId: (exerciseId) => `sr-${exerciseId}`,
      authoredOn: AUTHORED_ON,
    })
  )
  if (!Arr.isNonEmptyReadonlyArray(exerciseRequests)) throw new Error('StrongLifts runs no lift')
  return exerciseRequests
}

/** StrongLifts' five lifts, each at a load of its own. */
const startingLoadsArb: fc.Arbitrary<ExerciseRequest.StartingLoads> = fc.record({
  squat: loadArb,
  'bench-press': loadArb,
  'barbell-row': loadArb,
  'overhead-press': loadArb,
  deadlift: loadArb,
})

describe('ExerciseRequest.currentTrainingPlanDefinitionUrlOf', () => {
  it('should read the program of the latest-authored request, whatever the earlier ones follow', () => {
    fc.assert(
      fc.property(
        fc.array(fc.oneof(exerciseRequestArbOf(followed), exerciseRequestArbOf(other))),
        exerciseRequestArbOf(followed),
        (earlier, latest) => {
          expect(ExerciseRequest.currentTrainingPlanDefinitionUrlOf([...earlier, latest])).toEqual(
            Option.some(followed.url)
          )
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should tell the latest by when it was authored, wherever it stands among them', () => {
    fc.assert(
      fc.property(
        fc.array(exerciseRequestArbOf(other), { maxLength: 4 }),
        exerciseRequestArbOf(followed, DateTime.add(AUTHORED_ON, { days: 1 })),
        fc.nat({ max: 4 }),
        (earlier, latest, place) => {
          const inAnyOrder = [...earlier.slice(0, place), latest, ...earlier.slice(place)]
          expect(ExerciseRequest.currentTrainingPlanDefinitionUrlOf(inAnyOrder)).toEqual(
            Option.some(followed.url)
          )
          expect(ExerciseRequest.currentLoadsOf(inAnyOrder)).toMatchObject({
            [ExerciseConcept.idOf(ExerciseRequest.exerciseOf(latest))]:
              ExerciseRequest.loadOf(latest),
          })
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should read none with no active request', () => {
    expect(ExerciseRequest.currentTrainingPlanDefinitionUrlOf([])).toEqual(Option.none())
  })
})

describe('ExerciseRequest.currentLoadsOf', () => {
  it("should read the followed program's loads, wherever another program's requests were authored among them", () => {
    fc.assert(
      fc.property(
        startingLoadsArb,
        fc.array(exerciseRequestArbOf(other), { minLength: 1, maxLength: 4 }),
        fc.nat({ max: 4 }),
        (startingLoads, ofAnotherProgram, precedingCount) => {
          // Arrange — another program's requests, authored before the followed one's latest
          const [preceding, following] = Arr.splitAt(startedAt(startingLoads), precedingCount)

          // Act
          const currentLoads = ExerciseRequest.currentLoadsOf([
            ...preceding,
            ...ofAnotherProgram,
            ...following,
          ])

          // Assert
          expect(currentLoads).toEqual(startingLoads)
        }
      ),
      { numRuns: RUNS }
    )
  })

  it("should read another program's load of an exercise the followed one has no request at", () => {
    fc.assert(
      fc.property(
        startingLoadsArb,
        exerciseRequestArbOf(other),
        (startingLoads, ofAnotherProgram) => {
          const squatFollowed = Arr.headNonEmpty(startedAt(startingLoads))
          expect(ExerciseRequest.currentLoadsOf([ofAnotherProgram, squatFollowed])).toEqual({
            [ExerciseConcept.idOf(ExerciseRequest.exerciseOf(ofAnotherProgram))]:
              ExerciseRequest.loadOf(ofAnotherProgram),
            squat: startingLoads['squat'],
          })
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should read the latest-authored of several at one exercise', () => {
    fc.assert(
      fc.property(startingLoadsArb, startingLoadsArb, (earlierLoads, laterLoads) => {
        expect(
          ExerciseRequest.currentLoadsOf([...startedAt(earlierLoads), ...startedAt(laterLoads)])
        ).toEqual(laterLoads)
      }),
      { numRuns: RUNS }
    )
  })

  it('should be empty with no active request', () => {
    expect(ExerciseRequest.currentLoadsOf([])).toEqual({})
  })
})
