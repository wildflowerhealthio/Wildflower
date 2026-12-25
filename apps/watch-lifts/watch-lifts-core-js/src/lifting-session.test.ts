import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { PlannedWorkout } from '@wildflowerhealthio/strength-core'
import { made } from '@wildflowerhealthio/strength-core/test-helpers'
import { Either, FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  afterWorkoutDue,
  CHLOE,
  RUTH,
  sessionArb,
  startedStrongLifts,
} from './lifting-session.test-helpers.ts'
import * as LiftingSession from './lifting-session.ts'

describe('fromJson', () => {
  it('should read back whatever toJson writes', () => {
    fc.assert(
      fc.property(sessionArb, (session) => {
        expect(LiftingSession.fromJson(LiftingSession.toJson(session))).toStrictEqual(
          Either.right(session)
        )
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it.each([
    ['no lifters', { lifters: [] }],
    ['three lifters', (lifter: unknown) => ({ lifters: [lifter, lifter, lifter] })],
    [
      'a lifter with no exercises',
      (lifter: object) => ({ lifters: [{ ...lifter, exercises: [] }] }),
    ],
    [
      'a load in stones',
      (lifter: LiftingSession.Lifter) => ({
        lifters: [
          {
            ...lifter,
            exercises: lifter.exercises.map((exercise) => ({
              ...exercise,
              load: { value: 10, unit: 'st' },
            })),
          },
        ],
      }),
    ],
    ['text that is not JSON', 'session'],
  ])('should refuse %s', (_, notASession) => {
    const lifter = LiftingSession.lifterOf(
      RUTH,
      made(PlannedWorkout.make(startedStrongLifts(RUTH)))
    )
    const json =
      typeof notASession === 'string'
        ? notASession
        : JSON.stringify(typeof notASession === 'function' ? notASession(lifter) : notASession)
    expect(Either.isLeft(LiftingSession.fromJson(json))).toBe(true)
  })
})

describe('lifterOf', () => {
  it('should carry the day due and each exercise as its active request asks for it', () => {
    // Act
    const lifter = LiftingSession.lifterOf(
      RUTH,
      made(PlannedWorkout.make(startedStrongLifts(RUTH)))
    )

    // Assert
    expect(lifter).toStrictEqual({
      patientId: 'ruth',
      displayName: 'Ruth',
      trainingPlanDefinitionUrl: startedStrongLifts(RUTH).trainingPlanDefinition.url,
      dayLabel: 'A',
      exercises: [
        {
          exerciseId: 'squat',
          name: 'Squat',
          load: { value: 45, unit: '[lb_av]' },
          sets: 5,
          reps: 5,
          serviceRequestId: 'sr-ruth-squat',
          consecutiveFailures: 0,
        },
        {
          exerciseId: 'bench-press',
          name: 'Bench Press',
          load: { value: 45, unit: '[lb_av]' },
          sets: 5,
          reps: 5,
          serviceRequestId: 'sr-ruth-bench-press',
          consecutiveFailures: 0,
        },
        {
          exerciseId: 'barbell-row',
          name: 'Barbell Row',
          load: { value: 65, unit: '[lb_av]' },
          sets: 5,
          reps: 5,
          serviceRequestId: 'sr-ruth-barbell-row',
          consecutiveFailures: 0,
        },
      ],
    })
  })

  it('should make a lifter the session schema accepts', () => {
    const lifter = LiftingSession.lifterOf(
      RUTH,
      made(PlannedWorkout.make(startedStrongLifts(RUTH)))
    )
    expect(LiftingSession.fromJson(LiftingSession.toJson({ lifters: [lifter] }))).toStrictEqual(
      Either.right({ lifters: [lifter] })
    )
  })
})

describe('isSameWorkout', () => {
  const dueOf = (
    patient: LiftingSession.Patient,
    workoutsPerformed: number
  ): LiftingSession.Lifter => {
    let currentTraining = startedStrongLifts(patient)
    for (let performed = 0; performed < workoutsPerformed; performed++) {
      currentTraining = afterWorkoutDue(patient, currentTraining)
    }
    return LiftingSession.lifterOf(patient, made(PlannedWorkout.make(currentTraining)))
  }

  it('should hold for two lifters on the same day of their own programs', () => {
    expect(LiftingSession.isSameWorkout(dueOf(RUTH, 0), dueOf(CHLOE, 0))).toBe(true)
    expect(LiftingSession.isSameWorkout(dueOf(RUTH, 1), dueOf(CHLOE, 1))).toBe(true)
  })

  it('should not hold once one lifter is a workout ahead', () => {
    expect(LiftingSession.isSameWorkout(dueOf(RUTH, 1), dueOf(CHLOE, 0))).toBe(false)
  })
})
