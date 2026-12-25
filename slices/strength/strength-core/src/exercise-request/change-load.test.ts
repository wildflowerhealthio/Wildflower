import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { DateTime, Either, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as Load from '../load/load.ts'
import * as StrongLifts5x5 from '../plans/strong-lifts.ts'
import {
  amountArb,
  AUTHORED_ON,
  issueMessagesOf,
  made,
  progressionCaseArb,
  someOrFail,
  SUBJECT,
} from '../test-helpers.ts'
import * as TrainingPlanDefinition from '../training-plan-definition/training-plan-definition.ts'
import * as ExerciseRequest from './exercise-request.ts'

// Each case makes its `ExerciseRequest`s, workouts and sets through their schemas, so a property
// over them runs fewer iterations than one over plain values.
const RUNS = numRunsFor({ base: 60 })

const CHANGED_ON = DateTime.unsafeMake('2026-01-07T18:00:00Z')

const trainingPlanDefinition = StrongLifts5x5.trainingPlanDefinition('plan-1')

/** The StrongLifts barbell rule: +5 lb, 5 lb steps, never below 45 lb. */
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

/** A change of `exerciseRequest`'s load to `value` in `unit`, issuing `sr-3`. */
const changeTo = ({
  exerciseRequest,
  progressionRule,
  value,
  unit = TrainingPlanDefinition.ProgressionRule.unitOf(progressionRule),
}: {
  readonly exerciseRequest: ExerciseRequest.Type
  readonly progressionRule: TrainingPlanDefinition.ProgressionRule.Type
  readonly value: number
  readonly unit?: Load.Unit
}): ReturnType<typeof ExerciseRequest.changeLoad> =>
  ExerciseRequest.changeLoad({
    exerciseRequest,
    progressionRule,
    load: made(Load.make({ value, unit })),
    nextServiceRequestId: 'sr-3',
    authoredOn: CHANGED_ON,
  })

/** The load value of an `ExerciseRequest`. */
const loadValueOf = (exerciseRequest: ExerciseRequest.Type): number =>
  Load.valueOf(ExerciseRequest.loadOf(exerciseRequest))

describe('ExerciseRequest.changeLoad', () => {
  it('should revoke a 135 lb squat and issue 120 lb in its place', () => {
    const current = squatAt(135)

    const loadChange = made(
      changeTo({ exerciseRequest: current, progressionRule: barbell, value: 120 })
    )

    expect(loadChange.current).toEqual({ ...current, status: 'revoked' })
    expect({ ...loadChange.next, orderDetail: [] }).toEqual({
      ...current,
      orderDetail: [],
      id: 'sr-3',
      authoredOn: DateTime.formatIso(CHANGED_ON),
      replaces: [
        IdentifierAndReference.referenceTo({ resourceType: 'ServiceRequest', id: 'sr-2' }),
      ],
    })
    expect([
      loadValueOf(loadChange.next),
      ExerciseRequest.setsOf(loadChange.next),
      ExerciseRequest.repsOf(loadChange.next),
    ]).toEqual([120, 5, 5])
  })

  it('should take a load that is no multiple of the load step', () => {
    const loadChange = made(
      changeTo({ exerciseRequest: squatAt(135), progressionRule: barbell, value: 47.5 })
    )

    expect(loadValueOf(loadChange.next)).toBe(47.5)
  })

  it('should refuse a load under the rule’s floor, or in a unit the rule does not move', () => {
    const current = squatAt(135)

    expect(
      issueMessagesOf(changeTo({ exerciseRequest: current, progressionRule: barbell, value: 40 }))
    ).toEqual(['expected a load of at least 45 [lb_av]'])
    expect(
      issueMessagesOf(
        changeTo({ exerciseRequest: current, progressionRule: barbell, value: 60, unit: 'kg' })
      ).join()
    ).toContain('expected a load in [lb_av]')
  })

  it('should issue the load asked for at or above the floor, and refuse any load under it', () => {
    fc.assert(
      fc.property(progressionCaseArb, amountArb, (progressionCase, amount) => {
        const { exerciseRequest, trainingPlanDefinitionExercise } = progressionCase
        const progressionRule = TrainingPlanDefinition.Exercise.progressionRuleOf(
          trainingPlanDefinitionExercise
        )
        const floor = TrainingPlanDefinition.ProgressionRule.minimumLoadOf(progressionRule)

        const loadChange = made(
          changeTo({ exerciseRequest, progressionRule, value: floor + amount })
        )

        expect(loadChange.current).toEqual({ ...exerciseRequest, status: 'revoked' })
        expect(loadChange.next.status).toBe('active')
        expect(loadValueOf(loadChange.next)).toBe(floor + amount)
        expect([
          ExerciseRequest.exerciseOf(loadChange.next),
          ExerciseRequest.setsOf(loadChange.next),
          ExerciseRequest.repsOf(loadChange.next),
          ExerciseRequest.trainingPlanDefinitionUrlOf(loadChange.next),
        ]).toEqual([
          ExerciseRequest.exerciseOf(exerciseRequest),
          ExerciseRequest.setsOf(exerciseRequest),
          ExerciseRequest.repsOf(exerciseRequest),
          ExerciseRequest.trainingPlanDefinitionUrlOf(exerciseRequest),
        ])
        if (amount <= floor) {
          expect(
            Either.isLeft(changeTo({ exerciseRequest, progressionRule, value: floor - amount }))
          ).toBe(floor - amount < floor)
        }
      }),
      { numRuns: RUNS }
    )
  })

  it('should start the next one with no attempts, and leave the closed one every attempt it had', () => {
    fc.assert(
      fc.property(progressionCaseArb, (progressionCase) => {
        const { exerciseRequest, trainingPlanDefinitionExercise } = progressionCase
        const progressionRule = TrainingPlanDefinition.Exercise.progressionRuleOf(
          trainingPlanDefinitionExercise
        )

        const { current, next } = made(
          changeTo({
            exerciseRequest,
            progressionRule,
            value: loadValueOf(exerciseRequest),
          })
        )

        // The history was all performed against the closed one: it still
        // reads there, attempt for attempt, and none counts against the next.
        expect(ExerciseRequest.attemptsAt(current, progressionCase)).toEqual(
          ExerciseRequest.attemptsAt(exerciseRequest, progressionCase)
        )
        expect(ExerciseRequest.attemptsAt(next, progressionCase)).toEqual([])
        expect(
          made(
            ExerciseRequest.progress({
              ...progressionCase,
              exerciseRequest: next,
              progressionRule,
              nextServiceRequestId: 'sr-4',
              authoredOn: CHANGED_ON,
            })
          )
        ).toEqual({ decision: 'hold', current: next, next: Option.none() })
      }),
      { numRuns: RUNS }
    )
  })
})
