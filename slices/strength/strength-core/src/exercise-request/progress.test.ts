import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, BigDecimal, DateTime, Either, FastCheck as fc, Option, Schema } from 'effect'
import { assert, describe, expect, it } from 'vite-plus/test'

import * as ExerciseSetObservation from '../exercise-set-observation/exercise-set-observation.ts'
import * as Load from '../load/load.ts'
import * as StrongLifts5x5 from '../plans/strong-lifts.ts'
import {
  AUTHORED_ON,
  deloadCaseArb,
  exerciseRequestAt,
  fewFailuresCaseArb,
  incrementCaseArb,
  made,
  notCleanOf,
  type ProgressionCase,
  progressionCaseArb,
  performedWorkoutAt,
  someOrFail,
  SUBJECT,
} from '../test-helpers.ts'
import * as TrainingPlanDefinition from '../training-plan-definition/training-plan-definition.ts'
import * as WorkoutProcedure from '../workout-procedure/workout-procedure.ts'
import * as ExerciseRequest from './exercise-request.ts'

// Each case makes its `ExerciseRequest`s, workouts and sets through their schemas, so a property
// over them runs fewer iterations than one over plain values.
const RUNS = numRunsFor({ base: 60 })

const STEP_AUTHORED_ON = DateTime.unsafeMake('2026-01-07T18:00:00Z')

const trainingPlanDefinition = StrongLifts5x5.trainingPlanDefinition('plan-1')

/** The StrongLifts barbell rule: +5 lb, three failures deload 10% in 5 lb steps, never below 45 lb. */
const barbell = TrainingPlanDefinition.Exercise.progressionRuleOf(
  someOrFail(TrainingPlanDefinition.exerciseOf({ trainingPlanDefinition, exerciseId: 'squat' }))
)

/** The StrongLifts squat at `value` lb, stored as `sr-2`. */
const squatAt = (value: number): ExerciseRequest.Type =>
  made(
    ExerciseRequest.make({
      serviceRequestId: 'sr-2',
      subject: SUBJECT,
      trainingPlanDefinition,
      exerciseId: 'squat',
      load: made(Load.make({ value, unit: '[lb_av]' })),
      authoredOn: AUTHORED_ON,
    })
  )

/** What the lifter performed: the workouts and the sets in them. */
interface Performed {
  readonly workoutProcedures: readonly WorkoutProcedure.Type[]
  readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
}

/** One progression step over what was performed, issuing `sr-3`. */
const step = (
  spec: {
    readonly exerciseRequest: ExerciseRequest.Type
    readonly progressionRule: TrainingPlanDefinition.ProgressionRule.Type
  } & Performed
): Either.Either<ExerciseRequest.Progress, unknown> =>
  ExerciseRequest.progress({
    ...spec,
    nextServiceRequestId: 'sr-3',
    authoredOn: STEP_AUTHORED_ON,
  })

/** The step a generated case calls for, which must succeed. */
const stepOf = (progressionCase: ProgressionCase): ExerciseRequest.Progress =>
  made(
    step({
      ...progressionCase,
      progressionRule: TrainingPlanDefinition.Exercise.progressionRuleOf(
        progressionCase.trainingPlanDefinitionExercise
      ),
    })
  )

/** Nothing performed yet. */
const NOTHING: Performed = { workoutProcedures: [], exerciseSetObservations: [] }

/** One completed workout per entry of `repsPerWorkout`, a day apart, each with its sets against `exerciseRequest`. */
const history = ({
  exerciseRequest,
  repsPerWorkout,
}: {
  readonly exerciseRequest: ExerciseRequest.Type
  readonly repsPerWorkout: readonly (readonly number[])[]
}): Performed => {
  const performed = repsPerWorkout.map((reps, index) =>
    performedWorkoutAt({ exerciseRequest, index, reps })
  )
  return {
    workoutProcedures: performed.map(({ workoutProcedure }) => workoutProcedure),
    exerciseSetObservations: performed.flatMap(
      ({ exerciseSetObservations }) => exerciseSetObservations
    ),
  }
}

/** `value` as an exact decimal, read as it is written: 0.1 is 0.1. */
const decimalOf = (value: number): BigDecimal.BigDecimal => BigDecimal.unsafeFromNumber(value)

/** An exact decimal as it is written, so two that are equal read the same: `22.2`, not `22.20`. */
const writtenOf = (decimal: BigDecimal.BigDecimal): string =>
  BigDecimal.format(BigDecimal.normalize(decimal))

/** The load value of an issued `ExerciseRequest`. */
const loadValueOf = (exerciseRequest: ExerciseRequest.Type): number =>
  Load.valueOf(ExerciseRequest.loadOf(exerciseRequest))

describe('ExerciseRequest.progress', () => {
  it('should hold an `ExerciseRequest` with no workout yet, writing nothing', () => {
    const current = squatAt(135)
    expect(step({ exerciseRequest: current, progressionRule: barbell, ...NOTHING })).toEqual(
      Either.right({ decision: 'hold', current, next: Option.none() })
    )
  })

  it('should complete a met 135 lb squat and issue 140 lb in its place', () => {
    // Arrange
    const current = squatAt(135)

    // Act
    const progress = made(
      step({
        exerciseRequest: current,
        progressionRule: barbell,
        ...history({ exerciseRequest: current, repsPerWorkout: [[5, 5, 5, 5, 5]] }),
      })
    )

    // Assert
    const next = someOrFail(progress.next)
    expect(progress.decision).toBe('increment')
    expect(progress.current).toEqual({ ...current, status: 'completed' })
    expect(loadValueOf(next)).toBe(140)
    expect([next.id, next.status, next.authoredOn]).toEqual([
      'sr-3',
      'active',
      DateTime.formatIso(STEP_AUTHORED_ON),
    ])
    expect(next.replaces).toEqual([
      IdentifierAndReference.referenceTo({ resourceType: 'ServiceRequest', id: 'sr-2' }),
    ])
  })

  it('should hold after one and two failed workouts, and deload 10% after the third', () => {
    // Arrange
    const current = squatAt(150)
    const failed = [5, 5, 5, 4, 3]

    // Act
    const afterEach = [1, 2, 3].map((workoutCount) =>
      made(
        step({
          exerciseRequest: current,
          progressionRule: barbell,
          ...history({
            exerciseRequest: current,
            repsPerWorkout: Array.from({ length: workoutCount }, () => failed),
          }),
        })
      )
    )

    // Assert
    expect(afterEach.map((progress) => progress.decision)).toEqual(['hold', 'hold', 'deload'])
    // 150 × 0.9 is 134.99999… in floating point; it still lands on 135.
    expect(Option.map(afterEach[2]?.next ?? Option.none(), loadValueOf)).toEqual(Option.some(135))
    expect(afterEach[2]?.current.status).toBe('revoked')
  })

  it('should not deload below the empty bar', () => {
    // 50 × 0.9 = 45; 45 × 0.9 = 40.5 would round to 40, under the 45 lb floor.
    const at50 = squatAt(50)
    const at45 = squatAt(45)
    const failuresAt = (current: ExerciseRequest.Type): Performed =>
      history({
        exerciseRequest: current,
        repsPerWorkout: [
          [4, 4, 4, 4, 4],
          [4, 4, 4, 4, 4],
          [4, 4, 4, 4, 4],
        ],
      })
    const from50 = made(
      step({ exerciseRequest: at50, progressionRule: barbell, ...failuresAt(at50) })
    )
    expect(from50.decision).toBe('deload')
    expect(loadValueOf(someOrFail(from50.next))).toBe(45)
    expect(
      made(step({ exerciseRequest: at45, progressionRule: barbell, ...failuresAt(at45) })).decision
    ).toBe('hold')
  })

  it('should refuse a load in a unit the rule does not move', () => {
    const kilograms = made(
      TrainingPlanDefinition.ProgressionRule.make({
        unit: 'kg',
        increment: 2.5,
        failuresBeforeDeload: 3,
        deloadFraction: 0.1,
        minimumLoad: 20,
        loadStep: 2.5,
      })
    )
    const refused = step({
      exerciseRequest: squatAt(135),
      progressionRule: kilograms,
      ...NOTHING,
    })
    expect(
      Either.match(refused, {
        onLeft: (error) => (error instanceof Error ? error.message : ''),
        onRight: () => '',
      })
    ).toContain('expected a load in kg')
  })

  it('should make the decision each class of history calls for', () => {
    fc.assert(
      fc.property(progressionCaseArb, (progressionCase) => {
        // Act
        const { decision, current, next } = stepOf(progressionCase)

        // Assert
        const { expected, exerciseRequest, trainingPlanDefinitionExercise } = progressionCase
        expect(decision).toBe(expected)
        if (expected === 'increment') {
          expect(current.status).toBe('completed')
          // The sum as exact decimals, then the number nearest it.
          expect(loadValueOf(someOrFail(next))).toBe(
            BigDecimal.unsafeToNumber(
              BigDecimal.sum(
                decimalOf(loadValueOf(exerciseRequest)),
                decimalOf(
                  TrainingPlanDefinition.ProgressionRule.incrementOf(
                    TrainingPlanDefinition.Exercise.progressionRuleOf(
                      trainingPlanDefinitionExercise
                    )
                  )
                )
              )
            )
          )
        } else if (expected === 'deload') {
          expect(current.status).toBe('revoked')
          expectDeloadedWithinRule({
            progressionRule: TrainingPlanDefinition.Exercise.progressionRuleOf(
              trainingPlanDefinitionExercise
            ),
            load: loadValueOf(exerciseRequest),
            deloaded: loadValueOf(someOrFail(next)),
          })
        } else if (expected === 'hold') {
          expect(current).toBe(exerciseRequest)
          expect(next).toEqual(Option.none())
        } else {
          assert.fail(`no expectation for ${String(expected satisfies never)}`)
        }
      }),
      { numRuns: RUNS }
    )
  })

  it('should never let a deload land below the floor or above the load', () => {
    fc.assert(
      fc.property(deloadCaseArb, (progressionCase) => {
        const deloaded = loadValueOf(someOrFail(stepOf(progressionCase).next))
        expect(deloaded).toBeGreaterThanOrEqual(
          TrainingPlanDefinition.ProgressionRule.minimumLoadOf(
            TrainingPlanDefinition.Exercise.progressionRuleOf(
              progressionCase.trainingPlanDefinitionExercise
            )
          )
        )
        expect(deloaded).toBeLessThan(loadValueOf(progressionCase.exerciseRequest))
      }),
      { numRuns: RUNS }
    )
  })

  it('should change nothing but the load, the id, the lineage and the date in what it issues', () => {
    fc.assert(
      fc.property(progressionCaseArb, (progressionCase) => {
        const current = progressionCase.exerciseRequest
        Option.map(stepOf(progressionCase).next, (issued) => {
          expect(ExerciseRequest.exerciseOf(issued)).toEqual(ExerciseRequest.exerciseOf(current))
          expect(Load.unitOf(ExerciseRequest.loadOf(issued))).toBe(
            Load.unitOf(ExerciseRequest.loadOf(current))
          )
          expect([ExerciseRequest.setsOf(issued), ExerciseRequest.repsOf(issued)]).toEqual([
            ExerciseRequest.setsOf(current),
            ExerciseRequest.repsOf(current),
          ])
          expect(issued.subject).toEqual(current.subject)
          expect(ExerciseRequest.trainingPlanDefinitionUrlOf(issued)).toBe(
            ExerciseRequest.trainingPlanDefinitionUrlOf(current)
          )
        })
      }),
      { numRuns: RUNS }
    )
  })

  it('should hold what it issues, since nothing has been logged against it', () => {
    fc.assert(
      fc.property(progressionCaseArb, (progressionCase) => {
        Option.map(stepOf(progressionCase).next, (issued) => {
          expect(
            Either.map(
              step({
                exerciseRequest: issued,
                progressionRule: TrainingPlanDefinition.Exercise.progressionRuleOf(
                  progressionCase.trainingPlanDefinitionExercise
                ),
                ...NOTHING,
              }),
              (progress) => progress.decision
            )
          ).toEqual(Either.right('hold'))
        })
      }),
      { numRuns: RUNS }
    )
  })

  it('should decide the same whatever order the workouts and sets arrive in', () => {
    fc.assert(
      fc.property(
        progressionCaseArb.chain((progressionCase) =>
          fc
            .tuple(
              fc.shuffledSubarray([...progressionCase.workoutProcedures], {
                minLength: progressionCase.workoutProcedures.length,
              }),
              fc.shuffledSubarray([...progressionCase.exerciseSetObservations], {
                minLength: progressionCase.exerciseSetObservations.length,
              })
            )
            .map(([workoutProcedures, exerciseSetObservations]) => ({
              progressionCase,
              shuffled: { ...progressionCase, workoutProcedures, exerciseSetObservations },
            }))
        ),
        ({ progressionCase, shuffled }) => {
          expect(stepOf(shuffled)).toEqual(stepOf(progressionCase))
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should never judge a workout still in progress', () => {
    fc.assert(
      fc.property(progressionCaseArb, (progressionCase) => {
        // Arrange: the latest workout reopened, as if the lifter were still in it.
        const latest = Arr.last(progressionCase.workoutProcedures)
        fc.pre(Option.isSome(latest))
        const reopened = Option.getOrThrow(latest)
        const inProgress = made(
          Schema.decodeEither(WorkoutProcedure.Schema)({
            ...reopened,
            status: 'in-progress',
            performedPeriod: { ...reopened.performedPeriod, end: null },
          })
        )
        const earlier = progressionCase.workoutProcedures.slice(0, -1)

        // Act / Assert: the step sees only the workouts before it.
        expect(stepOf({ ...progressionCase, workoutProcedures: [...earlier, inProgress] })).toEqual(
          stepOf({
            ...progressionCase,
            workoutProcedures: earlier,
            exerciseSetObservations: progressionCase.exerciseSetObservations.filter(
              (exerciseSetObservation) =>
                ExerciseSetObservation.procedureIdOf(exerciseSetObservation) !== reopened.id
            ),
          })
        )
      }),
      { numRuns: RUNS }
    )
  })

  it('should issue an `ExerciseRequest` its own schema reads back', () => {
    fc.assert(
      fc.property(incrementCaseArb, (progressionCase) => {
        const issued = someOrFail(stepOf(progressionCase).next)
        expect(Either.isRight(Schema.decodeEither(ExerciseRequest.Schema)(issued))).toBe(true)
      }),
      { numRuns: RUNS }
    )
  })

  it('should judge a met workout with any one set it asks for not clean as it does with that set short: no increment, and a failure counted', () => {
    fc.assert(
      fc.property(incrementCaseArb, fc.nat(), (progressionCase, anyIndex) => {
        // Arrange
        const { exerciseRequest, exerciseSetObservations } = progressionCase
        const latestAttempt = someOrFail(
          Arr.last(ExerciseRequest.attemptsAt(exerciseRequest, progressionCase))
        )
        const setMadeInFull = someOrFail(
          Arr.get(
            latestAttempt.exerciseSetObservations,
            anyIndex % ExerciseRequest.setsOf(exerciseRequest)
          )
        )
        const withThatSetAs = (
          exerciseSetObservation: ExerciseSetObservation.Type
        ): ProgressionCase => ({
          ...progressionCase,
          exerciseSetObservations: exerciseSetObservations.map((recorded) =>
            recorded === setMadeInFull ? exerciseSetObservation : recorded
          ),
        })
        const failuresIn = (performed: Performed): number =>
          ExerciseRequest.consecutiveFailures(
            exerciseRequest,
            ExerciseRequest.attemptsAt(exerciseRequest, performed)
          )

        // Act
        const withSetNotClean = withThatSetAs(
          notCleanOf({
            exerciseRequest,
            workoutProcedure: latestAttempt.workoutProcedure,
            exerciseSetObservation: setMadeInFull,
          })
        )
        const withSetShort = withThatSetAs(
          made(
            ExerciseSetObservation.correct(setMadeInFull, {
              reps: ExerciseRequest.repsOf(exerciseRequest) - 1,
              period: ExerciseSetObservation.periodOf(setMadeInFull),
              isClean: true,
            })
          )
        )

        // Assert
        expect(stepOf(withSetNotClean).decision).not.toBe('increment')
        expect(stepOf(withSetNotClean)).toEqual(stepOf(withSetShort))
        expect(failuresIn(progressionCase)).toBe(0)
        expect(failuresIn(withSetNotClean)).toBeGreaterThanOrEqual(1)
        expect(failuresIn(withSetNotClean)).toBe(failuresIn(withSetShort))
      }),
      { numRuns: RUNS }
    )
  })
})

/** The StrongLifts squat, as an exercise any generated rule can move. */
const SQUAT = TrainingPlanDefinition.Exercise.exerciseConceptOf(
  someOrFail(TrainingPlanDefinition.exerciseOf({ trainingPlanDefinition, exerciseId: 'squat' }))
)

const ONE = BigDecimal.fromBigInt(1n)

/** A decimal written to at most `places` places: `minimum` to `maximum` units of its last place. */
const decimalArb = ({
  places,
  minimum,
  maximum,
}: {
  readonly places: number
  readonly minimum: number
  readonly maximum: number
}): fc.Arbitrary<BigDecimal.BigDecimal> =>
  fc
    .tuple(fc.integer({ min: minimum, max: maximum }), fc.integer({ min: 0, max: places }))
    .map(([units, scale]) => BigDecimal.make(BigInt(units), scale))

/** What a lifter does at one `ExerciseRequest` before the next step: meet it, miss it until a deload is due, or not try it. */
type ExactRunAttempt = 'met' | 'missed' | 'untried'

/** The one set of a one-set, one-rep `ExerciseRequest`, met or missed. */
const MET: readonly number[] = [1]
const MISSED: readonly number[] = [0]

/** The workouts, by reps per set, each attempt is, given the rule's failures before a deload. */
const ATTEMPT_REPS: {
  readonly [Attempt in ExactRunAttempt]: (
    failuresBeforeDeload: number
  ) => readonly (readonly number[])[]
} = {
  met: () => [MET],
  missed: (failuresBeforeDeload) => Array.from({ length: failuresBeforeDeload }, () => MISSED),
  untried: () => [],
}

/**
 * A progression rule and a starting load each written to a few decimals —
 * the kind a person types — and a run of attempts to step through.
 */
const exactRunArb = fc
  .record({
    progressionRuleParameters: fc.record({
      increment: decimalArb({ places: 3, minimum: 1, maximum: 20_000 }),
      failuresBeforeDeload: fc.integer({ min: 1, max: 2 }),
      deloadFraction: fc
        .integer({ min: 1, max: 99 })
        .map((hundredths) => BigDecimal.make(BigInt(hundredths), 2)),
      minimumLoad: decimalArb({ places: 3, minimum: 0, maximum: 100_000 }),
      loadStep: decimalArb({ places: 3, minimum: 1, maximum: 20_000 }),
    }),
    aboveMinimum: decimalArb({ places: 3, minimum: 0, maximum: 500_000 }),
    attempts: fc.array(fc.constantFrom<ExactRunAttempt>('met', 'missed', 'untried'), {
      maxLength: 8,
    }),
  })
  .map(({ progressionRuleParameters, aboveMinimum, attempts }) => ({
    progressionRuleParameters,
    startingLoad: BigDecimal.sum(progressionRuleParameters.minimumLoad, aboveMinimum),
    attempts,
  }))

describe('ExerciseRequest.progress in exact decimals', () => {
  /** A one-set, one-rep exercise moving by `progressionRule`, as its first `ExerciseRequest` at `value`. */
  const exerciseRequestUnder = ({
    progressionRule,
    value,
  }: {
    readonly progressionRule: TrainingPlanDefinition.ProgressionRule.Type
    readonly value: number
  }): ExerciseRequest.Type =>
    exerciseRequestAt(
      made(
        TrainingPlanDefinition.Exercise.make({
          exerciseConcept: SQUAT,
          sets: 1,
          reps: 1,
          progressionRule,
        })
      ),
      value
    )

  it('should add a 1.1 kg increment to 20 kg twice and land on 22.2 kg', () => {
    // Arrange
    const progressionRule = made(
      TrainingPlanDefinition.ProgressionRule.make({
        unit: 'kg',
        increment: 1.1,
        failuresBeforeDeload: 3,
        deloadFraction: 0.1,
        minimumLoad: 20,
        loadStep: 1.1,
      })
    )
    const metOnce = (exerciseRequest: ExerciseRequest.Type): ExerciseRequest.Type =>
      someOrFail(
        made(
          step({
            exerciseRequest,
            progressionRule,
            ...history({ exerciseRequest, repsPerWorkout: [MET] }),
          })
        ).next
      )

    // Act
    const twice = metOnce(metOnce(exerciseRequestUnder({ progressionRule, value: 20 })))

    // Assert: 20 + 1.1 + 1.1 in floating point is 22.200000000000003.
    expect(loadValueOf(twice)).toBe(22.2)
  })

  it('should deload 0.4 by a tenth in 0.1 steps to 0.3', () => {
    // Arrange
    const progressionRule = made(
      TrainingPlanDefinition.ProgressionRule.make({
        unit: 'kg',
        increment: 0.1,
        failuresBeforeDeload: 1,
        deloadFraction: 0.1,
        minimumLoad: 0,
        loadStep: 0.1,
      })
    )
    const current = exerciseRequestUnder({ progressionRule, value: 0.4 })

    // Act
    const progress = made(
      step({
        exerciseRequest: current,
        progressionRule,
        ...history({ exerciseRequest: current, repsPerWorkout: [MISSED] }),
      })
    )

    // Assert: 0.36 rounds down to 0.3; floor(0.36 / 0.1) × 0.1 in floating point is 0.30000000000000004.
    expect(progress.decision).toBe('deload')
    expect(loadValueOf(someOrFail(progress.next))).toBe(0.3)
  })

  it('should keep every load to the decimals of the rule and the starting load, after any run of decisions', () => {
    fc.assert(
      fc.property(exactRunArb, ({ progressionRuleParameters, startingLoad, attempts }) => {
        // Arrange
        const progressionRule = made(
          TrainingPlanDefinition.ProgressionRule.make({
            unit: '[lb_av]',
            increment: BigDecimal.unsafeToNumber(progressionRuleParameters.increment),
            failuresBeforeDeload: progressionRuleParameters.failuresBeforeDeload,
            deloadFraction: BigDecimal.unsafeToNumber(progressionRuleParameters.deloadFraction),
            minimumLoad: BigDecimal.unsafeToNumber(progressionRuleParameters.minimumLoad),
            loadStep: BigDecimal.unsafeToNumber(progressionRuleParameters.loadStep),
          })
        )
        const { increment, minimumLoad, loadStep } = progressionRuleParameters
        const decimalPlaces = Math.max(
          ...[startingLoad, increment, minimumLoad, loadStep].map(
            (decimal) => BigDecimal.normalize(decimal).scale
          )
        )
        const startingExerciseRequest = exerciseRequestUnder({
          progressionRule,
          value: BigDecimal.unsafeToNumber(startingLoad),
        })

        attempts.reduce(
          ({ exerciseRequest, load }, attempt) => {
            // Act
            const progress = made(
              step({
                exerciseRequest,
                progressionRule,
                ...history({
                  exerciseRequest,
                  repsPerWorkout: ATTEMPT_REPS[attempt](
                    progressionRuleParameters.failuresBeforeDeload
                  ),
                }),
              })
            )

            // Assert
            const movedLoad = expectMovedInExactDecimals({
              progressionRuleParameters,
              load,
              progress,
            })
            expect(BigDecimal.normalize(movedLoad).scale).toBeLessThanOrEqual(decimalPlaces)
            return {
              exerciseRequest: Option.getOrElse(progress.next, () => exerciseRequest),
              load: movedLoad,
            }
          },
          { exerciseRequest: startingExerciseRequest, load: startingLoad }
        )
      }),
      { numRuns: RUNS }
    )
  })
})

describe('ExerciseRequest.consecutiveFailures', () => {
  it('should count exactly the failed workouts since the last met one', () => {
    fc.assert(
      fc.property(
        fewFailuresCaseArb,
        ({ exerciseRequest, workoutProcedures, exerciseSetObservations, trailingFailures }) => {
          expect(
            ExerciseRequest.consecutiveFailures(
              exerciseRequest,
              ExerciseRequest.attemptsAt(exerciseRequest, {
                workoutProcedures,
                exerciseSetObservations,
              })
            )
          ).toBe(trailingFailures)
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should be zero after a met workout', () => {
    fc.assert(
      fc.property(
        incrementCaseArb,
        ({ exerciseRequest, workoutProcedures, exerciseSetObservations }) => {
          expect(
            ExerciseRequest.consecutiveFailures(
              exerciseRequest,
              ExerciseRequest.attemptsAt(exerciseRequest, {
                workoutProcedures,
                exerciseSetObservations,
              })
            )
          ).toBe(0)
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should reach the deload threshold on a deload-class history', () => {
    fc.assert(
      fc.property(
        deloadCaseArb,
        ({
          trainingPlanDefinitionExercise,
          exerciseRequest,
          workoutProcedures,
          exerciseSetObservations,
        }) => {
          expect(
            ExerciseRequest.consecutiveFailures(
              exerciseRequest,
              ExerciseRequest.attemptsAt(exerciseRequest, {
                workoutProcedures,
                exerciseSetObservations,
              })
            )
          ).toBeGreaterThanOrEqual(
            TrainingPlanDefinition.ProgressionRule.failuresBeforeDeloadOf(
              TrainingPlanDefinition.Exercise.progressionRuleOf(trainingPlanDefinitionExercise)
            )
          )
        }
      ),
      { numRuns: RUNS }
    )
  })
})

// Helpers

/**
 * A deloaded load obeys the rule's promises, without recomputing it: below the
 * old load, at or above the floor, a step multiple unless it is the floor, and
 * no more than one step under the fraction.
 */
function expectDeloadedWithinRule({
  progressionRule,
  load,
  deloaded,
}: {
  readonly progressionRule: TrainingPlanDefinition.ProgressionRule.Type
  readonly load: number
  readonly deloaded: number
}): void {
  const deloadFraction = TrainingPlanDefinition.ProgressionRule.deloadFractionOf(progressionRule)
  const loadStep = TrainingPlanDefinition.ProgressionRule.loadStepOf(progressionRule)
  const minimumLoad = TrainingPlanDefinition.ProgressionRule.minimumLoadOf(progressionRule)
  expect(deloaded).toBeLessThan(load)
  expect(deloaded).toBeGreaterThanOrEqual(minimumLoad)
  if (deloaded !== minimumLoad) {
    const steps = deloaded / loadStep
    expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-6)
    expect(deloaded).toBeLessThanOrEqual(load * (1 - deloadFraction) + 1e-6)
    expect(deloaded).toBeGreaterThan(load * (1 - deloadFraction) - loadStep - 1e-6)
  }
}

/**
 * The load `progress` moved `load` to, checked against the same decision in
 * exact decimals: an increment adds the increment exactly; a deload lands on
 * the floor, or on the multiple of the load step at most one step under the
 * cut load; a hold keeps the load.
 */
function expectMovedInExactDecimals({
  progressionRuleParameters: { increment, deloadFraction, minimumLoad, loadStep },
  load,
  progress: { decision, next },
}: {
  readonly progressionRuleParameters: {
    readonly increment: BigDecimal.BigDecimal
    readonly deloadFraction: BigDecimal.BigDecimal
    readonly minimumLoad: BigDecimal.BigDecimal
    readonly loadStep: BigDecimal.BigDecimal
  }
  readonly load: BigDecimal.BigDecimal
  readonly progress: ExerciseRequest.Progress
}): BigDecimal.BigDecimal {
  const nextLoad = Option.map(next, (issued) => decimalOf(loadValueOf(issued)))
  if (decision === 'increment') {
    const incremented = BigDecimal.sum(load, increment)
    expect(Option.map(nextLoad, writtenOf)).toEqual(Option.some(writtenOf(incremented)))
    return incremented
  } else if (decision === 'deload') {
    const deloaded = someOrFail(nextLoad)
    const cut = BigDecimal.multiply(load, BigDecimal.subtract(ONE, deloadFraction))
    if (!BigDecimal.equals(deloaded, minimumLoad))
      expect({
        isStepMultiple: BigDecimal.isZero(BigDecimal.unsafeRemainder(deloaded, loadStep)),
        isAtMostTheCut: BigDecimal.lessThanOrEqualTo(deloaded, cut),
        isWithinAStepOfTheCut: BigDecimal.greaterThan(deloaded, BigDecimal.subtract(cut, loadStep)),
      }).toEqual({ isStepMultiple: true, isAtMostTheCut: true, isWithinAStepOfTheCut: true })
    return deloaded
  } else if (decision === 'hold') {
    expect(next).toEqual(Option.none())
    return load
  } else {
    return assert.fail(`no expectation for ${String(decision satisfies never)}`)
  }
}
