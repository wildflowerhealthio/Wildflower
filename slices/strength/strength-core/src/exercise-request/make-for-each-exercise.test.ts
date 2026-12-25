import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, Either, FastCheck as fc, Record as EffectRecord } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as ExerciseConcept from '../exercise/exercise-concept.ts'
import * as Load from '../load/load.ts'
import * as StrongLifts5x5 from '../plans/strong-lifts.ts'
import {
  AUTHORED_ON,
  made,
  someOrFail,
  startingLoadsAtFloorOf,
  SUBJECT,
  trainingPlanDefinitionArb,
} from '../test-helpers.ts'
import * as TrainingPlanDefinition from '../training-plan-definition/training-plan-definition.ts'
import * as ExerciseRequest from './exercise-request.ts'

// Each case makes a training plan definition and an `ExerciseRequest` per
// exercise through their schemas, so a property runs fewer iterations than
// one over a single value.
const RUNS = numRunsFor({ base: 30 })

const trainingPlanDefinition = StrongLifts5x5.trainingPlanDefinition('plan-1')

/** The id minted for the `ServiceRequest` at `exerciseId`. */
const serviceRequestIdAt = (exerciseId: string): string => `sr-${exerciseId}`

/** StrongLifts started at its template's loads. */
const strongLiftsStarted = (): readonly ExerciseRequest.Type[] =>
  made(
    ExerciseRequest.makeForEachExercise({
      subject: SUBJECT,
      trainingPlanDefinition,
      startingLoads: StrongLifts5x5.STARTING_LOADS,
      mintServiceRequestId: serviceRequestIdAt,
      authoredOn: AUTHORED_ON,
    })
  )

/** The exercise id an `ExerciseRequest` asks for. */
const exerciseIdOf = (exerciseRequest: ExerciseRequest.Type): string =>
  ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest))

describe('ExerciseRequest.makeForEachExercise', () => {
  it("should start StrongLifts with one active ExerciseRequest per lift at the template's loads", () => {
    // Act
    const exerciseRequests = strongLiftsStarted()

    // Assert
    expect(
      exerciseRequests.map((exerciseRequest) => [
        exerciseRequest.id,
        exerciseRequest.status,
        exerciseIdOf(exerciseRequest),
        Load.valueOf(ExerciseRequest.loadOf(exerciseRequest)),
        ExerciseRequest.setsOf(exerciseRequest),
        ExerciseRequest.repsOf(exerciseRequest),
      ])
    ).toEqual([
      ['sr-squat', 'active', 'squat', 45, 5, 5],
      ['sr-bench-press', 'active', 'bench-press', 45, 5, 5],
      ['sr-barbell-row', 'active', 'barbell-row', 65, 5, 5],
      ['sr-overhead-press', 'active', 'overhead-press', 45, 5, 5],
      ['sr-deadlift', 'active', 'deadlift', 95, 1, 5],
    ])
  })

  it('should make one ExerciseRequest per exercise, in the order the training plan definition first runs it, as make makes each', () => {
    fc.assert(
      fc.property(trainingPlanDefinitionArb, (generatedTrainingPlanDefinition) => {
        // Arrange
        const startingLoads = startingLoadsAtFloorOf(generatedTrainingPlanDefinition)

        // Act
        const exerciseRequests = made(
          ExerciseRequest.makeForEachExercise({
            subject: SUBJECT,
            trainingPlanDefinition: generatedTrainingPlanDefinition,
            // A load for an exercise it does not run is passed over.
            startingLoads: {
              ...startingLoads,
              'not-run-0': made(Load.make({ value: 20, unit: 'kg' })),
            },
            mintServiceRequestId: serviceRequestIdAt,
            authoredOn: AUTHORED_ON,
          })
        )

        // Assert
        expect(exerciseRequests).toEqual(
          TrainingPlanDefinition.exercisesOf(generatedTrainingPlanDefinition).map(
            (trainingPlanDefinitionExercise) => {
              const exerciseId = TrainingPlanDefinition.Exercise.exerciseIdOf(
                trainingPlanDefinitionExercise
              )
              return made(
                ExerciseRequest.make({
                  serviceRequestId: serviceRequestIdAt(exerciseId),
                  subject: SUBJECT,
                  trainingPlanDefinition: generatedTrainingPlanDefinition,
                  exerciseId,
                  load: someOrFail(EffectRecord.get(startingLoads, exerciseId)),
                  authoredOn: AUTHORED_ON,
                })
              )
            }
          )
        )
      }),
      { numRuns: RUNS }
    )
  })

  it('should refuse a training plan definition with exercises without a starting load, naming every one', () => {
    fc.assert(
      fc.property(
        trainingPlanDefinitionArb.chain((generatedTrainingPlanDefinition) =>
          fc.record({
            generatedTrainingPlanDefinition: fc.constant(generatedTrainingPlanDefinition),
            withoutStartingLoad: fc.subarray(
              TrainingPlanDefinition.exercisesOf(generatedTrainingPlanDefinition).map(
                TrainingPlanDefinition.Exercise.exerciseIdOf
              ),
              { minLength: 1 }
            ),
          })
        ),
        ({ generatedTrainingPlanDefinition, withoutStartingLoad }) => {
          // Act
          const refused = ExerciseRequest.makeForEachExercise({
            subject: SUBJECT,
            trainingPlanDefinition: generatedTrainingPlanDefinition,
            startingLoads: Object.fromEntries(
              Object.entries(startingLoadsAtFloorOf(generatedTrainingPlanDefinition)).filter(
                ([exerciseId]) => !withoutStartingLoad.includes(exerciseId)
              )
            ),
            mintServiceRequestId: serviceRequestIdAt,
            authoredOn: AUTHORED_ON,
          })

          // Assert
          const refusal = someOrFail(Either.getLeft(refused))
          expect(refusal).toBeInstanceOf(ExerciseRequest.ExerciseWithoutStartingLoad)
          expect(refusal).toMatchObject({
            exerciseIds: withoutStartingLoad,
            trainingPlanDefinitionUrl: generatedTrainingPlanDefinition.url,
          })
        }
      ),
      { numRuns: RUNS }
    )
  })

  it("should refuse a starting load under its rule's floor", () => {
    const refused = ExerciseRequest.makeForEachExercise({
      subject: SUBJECT,
      trainingPlanDefinition,
      startingLoads: {
        ...StrongLifts5x5.STARTING_LOADS,
        squat: made(Load.make({ value: 40, unit: '[lb_av]' })),
      },
      mintServiceRequestId: serviceRequestIdAt,
      authoredOn: AUTHORED_ON,
    })
    expect(
      Either.match(refused, {
        onLeft: (error) => error.message,
        onRight: () => '',
      })
    ).toContain('expected a load of at least 45 [lb_av]')
  })
})

describe('ExerciseRequest.changeTrainingPlanDefinition', () => {
  it('should revoke every active ExerciseRequest, pass over closed ones, and start the new training plan definition', () => {
    // Arrange
    const started = strongLiftsStarted()
    const completedSquat = ExerciseRequest.close(someOrFail(Arr.head(started)), 'completed')
    const others = started.slice(1)
    const otherTrainingPlanDefinition = StrongLifts5x5.trainingPlanDefinition('plan-2')

    // Act
    const change = made(
      ExerciseRequest.changeTrainingPlanDefinition({
        exerciseRequests: [completedSquat, ...others],
        subject: SUBJECT,
        trainingPlanDefinition: otherTrainingPlanDefinition,
        startingLoads: StrongLifts5x5.STARTING_LOADS,
        mintServiceRequestId: (exerciseId) => `plan-2-${exerciseId}`,
        authoredOn: AUTHORED_ON,
      })
    )

    // Assert
    expect(change.revokedExerciseRequests).toEqual(
      others.map((exerciseRequest) => ({ ...exerciseRequest, status: 'revoked' }))
    )
    expect(
      change.startedExerciseRequests.map((exerciseRequest) => [
        exerciseRequest.id,
        ExerciseRequest.trainingPlanDefinitionUrlOf(exerciseRequest),
      ])
    ).toEqual(
      TrainingPlanDefinition.exercisesOf(otherTrainingPlanDefinition).map(
        (trainingPlanDefinitionExercise) => [
          `plan-2-${TrainingPlanDefinition.Exercise.exerciseIdOf(trainingPlanDefinitionExercise)}`,
          otherTrainingPlanDefinition.url,
        ]
      )
    )
  })

  it('should write nothing when the training plan definition followed is restarted at the loads its ExerciseRequests are at', () => {
    fc.assert(
      fc.property(trainingPlanDefinitionArb, (generated) => {
        // Arrange
        const startingLoads = startingLoadsAtFloorOf(generated)
        const followed = made(
          ExerciseRequest.makeForEachExercise({
            subject: SUBJECT,
            trainingPlanDefinition: generated,
            startingLoads,
            mintServiceRequestId: serviceRequestIdAt,
            authoredOn: AUTHORED_ON,
          })
        )

        // Act
        const change = made(
          ExerciseRequest.changeTrainingPlanDefinition({
            exerciseRequests: followed,
            subject: SUBJECT,
            trainingPlanDefinition: generated,
            startingLoads,
            mintServiceRequestId: (exerciseId) => `restart-${exerciseId}`,
            authoredOn: AUTHORED_ON,
          })
        )

        // Assert
        expect(change).toEqual({ revokedExerciseRequests: [], startedExerciseRequests: [] })
      }),
      { numRuns: RUNS }
    )
  })

  it('should revoke and start again only the lift whose load the restart moves', () => {
    // Arrange
    const started = strongLiftsStarted()

    // Act — the same training plan definition, the deadlift 10 lb heavier
    const change = made(
      ExerciseRequest.changeTrainingPlanDefinition({
        exerciseRequests: started,
        subject: SUBJECT,
        trainingPlanDefinition,
        startingLoads: {
          ...StrongLifts5x5.STARTING_LOADS,
          deadlift: made(Load.make({ value: 105, unit: '[lb_av]' })),
        },
        mintServiceRequestId: (exerciseId) => `restart-${exerciseId}`,
        authoredOn: AUTHORED_ON,
      })
    )

    // Assert
    expect(change.revokedExerciseRequests).toEqual(
      started
        .filter((exerciseRequest) => exerciseIdOf(exerciseRequest) === 'deadlift')
        .map((exerciseRequest) => ({ ...exerciseRequest, status: 'revoked' }))
    )
    expect(
      change.startedExerciseRequests.map((exerciseRequest) => [
        exerciseRequest.id,
        Load.valueOf(ExerciseRequest.loadOf(exerciseRequest)),
      ])
    ).toEqual([['restart-deadlift', 105]])
  })

  it('should keep each lift a training plan definition edited in place still asks the same work of', () => {
    // Arrange — StrongLifts edited under its own id: retitled, the squat's
    // rule changed, the bench press removed, the deadlift at 3×5 and a front
    // squat added
    const started = strongLiftsStarted()
    const strongLiftsDays = TrainingPlanDefinition.daysOf(trainingPlanDefinition)
    const dayA = Arr.headNonEmpty(strongLiftsDays)
    const dayB = someOrFail(Arr.get(strongLiftsDays, 1))
    const exerciseAt = (exerciseId: string): TrainingPlanDefinition.Exercise.Type =>
      someOrFail(TrainingPlanDefinition.exerciseOf({ trainingPlanDefinition, exerciseId }))
    const squatProgressionRule = TrainingPlanDefinition.Exercise.progressionRuleOf(
      exerciseAt('squat')
    )
    const squatDeloadingSooner = made(
      TrainingPlanDefinition.Exercise.make({
        exerciseConcept: StrongLifts5x5.EXERCISES.squat,
        sets: 5,
        reps: 5,
        progressionRule: made(
          TrainingPlanDefinition.ProgressionRule.make({
            unit: TrainingPlanDefinition.ProgressionRule.unitOf(squatProgressionRule),
            increment: TrainingPlanDefinition.ProgressionRule.incrementOf(squatProgressionRule),
            failuresBeforeDeload: 2,
            deloadFraction:
              TrainingPlanDefinition.ProgressionRule.deloadFractionOf(squatProgressionRule),
            minimumLoad: TrainingPlanDefinition.ProgressionRule.minimumLoadOf(squatProgressionRule),
            loadStep: TrainingPlanDefinition.ProgressionRule.loadStepOf(squatProgressionRule),
          })
        ),
      })
    )
    const deadliftAtThreeSets = made(
      TrainingPlanDefinition.Exercise.make({
        exerciseConcept: StrongLifts5x5.EXERCISES.deadlift,
        sets: 3,
        reps: 5,
        progressionRule: TrainingPlanDefinition.Exercise.progressionRuleOf(exerciseAt('deadlift')),
      })
    )
    const frontSquat = made(
      TrainingPlanDefinition.Exercise.make({
        exerciseConcept: made(ExerciseConcept.make({ id: 'front-squat', name: 'Front Squat' })),
        sets: 3,
        reps: 5,
        progressionRule: squatProgressionRule,
      })
    )
    const edited = made(
      TrainingPlanDefinition.make({
        planDefinitionId: trainingPlanDefinition.id,
        title: 'My 5×5',
        trainingPlanDefinitionDays: [
          made(
            TrainingPlanDefinition.Day.make({
              label: TrainingPlanDefinition.Day.labelOf(dayA),
              trainingPlanDefinitionExercises: [squatDeloadingSooner, exerciseAt('barbell-row')],
            })
          ),
          made(
            TrainingPlanDefinition.Day.make({
              label: TrainingPlanDefinition.Day.labelOf(dayB),
              trainingPlanDefinitionExercises: [
                squatDeloadingSooner,
                exerciseAt('overhead-press'),
                deadliftAtThreeSets,
                frontSquat,
              ],
            })
          ),
        ],
      })
    )

    // Act
    const change = made(
      ExerciseRequest.changeTrainingPlanDefinition({
        exerciseRequests: started,
        subject: SUBJECT,
        trainingPlanDefinition: edited,
        startingLoads: {
          ...StrongLifts5x5.STARTING_LOADS,
          'front-squat': made(Load.make({ value: 65, unit: '[lb_av]' })),
        },
        mintServiceRequestId: (exerciseId) => `edit-${exerciseId}`,
        authoredOn: AUTHORED_ON,
      })
    )

    // Assert — the squat, row and overhead press are kept, in neither list
    expect(edited.url).toBe(trainingPlanDefinition.url)
    expect(change.revokedExerciseRequests).toEqual(
      started
        .filter((exerciseRequest) =>
          ['bench-press', 'deadlift'].includes(exerciseIdOf(exerciseRequest))
        )
        .map((exerciseRequest) => ({ ...exerciseRequest, status: 'revoked' }))
    )
    expect(
      change.startedExerciseRequests.map((exerciseRequest) => [
        exerciseRequest.id,
        ExerciseRequest.trainingPlanDefinitionUrlOf(exerciseRequest),
        Load.valueOf(ExerciseRequest.loadOf(exerciseRequest)),
        ExerciseRequest.setsOf(exerciseRequest),
      ])
    ).toEqual([
      ['edit-deadlift', trainingPlanDefinition.url, 95, 3],
      ['edit-front-squat', trainingPlanDefinition.url, 65, 3],
    ])
  })

  it('should reissue the request of a lift renamed in place, under its new name', () => {
    // Arrange — the bench press renamed, its id and work as they were
    const started = strongLiftsStarted()
    const strongLiftsDays = TrainingPlanDefinition.daysOf(trainingPlanDefinition)
    const bench = someOrFail(
      TrainingPlanDefinition.exerciseOf({ trainingPlanDefinition, exerciseId: 'bench-press' })
    )
    const inclineBench = made(
      TrainingPlanDefinition.Exercise.make({
        exerciseConcept: made(
          ExerciseConcept.make({ id: 'bench-press', name: 'Incline Bench Press' })
        ),
        sets: TrainingPlanDefinition.Exercise.setsOf(bench),
        reps: TrainingPlanDefinition.Exercise.repsOf(bench),
        progressionRule: TrainingPlanDefinition.Exercise.progressionRuleOf(bench),
      })
    )
    const renamed = made(
      TrainingPlanDefinition.make({
        planDefinitionId: trainingPlanDefinition.id,
        title: trainingPlanDefinition.title,
        trainingPlanDefinitionDays: strongLiftsDays.map((day) =>
          made(
            TrainingPlanDefinition.Day.make({
              label: TrainingPlanDefinition.Day.labelOf(day),
              trainingPlanDefinitionExercises: TrainingPlanDefinition.Day.exercisesOf(day).map(
                (trainingPlanDefinitionExercise) =>
                  TrainingPlanDefinition.Exercise.exerciseIdOf(trainingPlanDefinitionExercise) ===
                  'bench-press'
                    ? inclineBench
                    : trainingPlanDefinitionExercise
              ),
            })
          )
        ),
      })
    )

    // Act
    const change = made(
      ExerciseRequest.changeTrainingPlanDefinition({
        exerciseRequests: started,
        subject: SUBJECT,
        trainingPlanDefinition: renamed,
        startingLoads: StrongLifts5x5.STARTING_LOADS,
        mintServiceRequestId: (exerciseId) => `rename-${exerciseId}`,
        authoredOn: AUTHORED_ON,
      })
    )

    // Assert
    expect(change.revokedExerciseRequests.map(exerciseIdOf)).toEqual(['bench-press'])
    expect(
      change.startedExerciseRequests.map((exerciseRequest) => [
        exerciseRequest.id,
        ExerciseConcept.nameOf(ExerciseRequest.exerciseOf(exerciseRequest)),
      ])
    ).toEqual([['rename-bench-press', 'Incline Bench Press']])
  })

  it('should keep one ExerciseRequest of a lift that has two alike, and revoke the other', () => {
    // Arrange — the squat requested twice at one load
    const started = strongLiftsStarted()
    const squat = someOrFail(Arr.head(started))
    const secondSquat = { ...squat, id: 'sr-squat-again' }

    // Act
    const change = made(
      ExerciseRequest.changeTrainingPlanDefinition({
        exerciseRequests: [...started, secondSquat],
        subject: SUBJECT,
        trainingPlanDefinition,
        startingLoads: StrongLifts5x5.STARTING_LOADS,
        mintServiceRequestId: (exerciseId) => `restart-${exerciseId}`,
        authoredOn: AUTHORED_ON,
      })
    )

    // Assert
    expect(exerciseIdOf(squat)).toBe('squat')
    expect(change).toEqual({
      revokedExerciseRequests: [{ ...secondSquat, status: 'revoked' }],
      startedExerciseRequests: [],
    })
  })

  it('should revoke nothing when the new training plan definition is refused', () => {
    expect(
      Either.isLeft(
        ExerciseRequest.changeTrainingPlanDefinition({
          exerciseRequests: strongLiftsStarted(),
          subject: SUBJECT,
          trainingPlanDefinition,
          startingLoads: {},
          mintServiceRequestId: serviceRequestIdAt,
          authoredOn: AUTHORED_ON,
        })
      )
    ).toBe(true)
  })
})
