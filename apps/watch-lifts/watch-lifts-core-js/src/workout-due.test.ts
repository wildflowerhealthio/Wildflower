import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  afterWorkoutDue,
  CHLOE,
  RUTH,
  startedStrongLifts,
  withoutRequestAt,
} from './lifting-session.test-helpers.ts'
import * as WorkoutDue from './workout-due.ts'

/** `patient` just started on StrongLifts: day A is due. */
const dueDayA = (patient: typeof RUTH): WorkoutDue.Type =>
  WorkoutDue.make(patient, Option.some(startedStrongLifts(patient)))

/** `patient` one workout into StrongLifts: day B is due. */
const dueDayB = (patient: typeof RUTH): WorkoutDue.Type =>
  WorkoutDue.make(patient, Option.some(afterWorkoutDue(patient, startedStrongLifts(patient))))

const noProgram = (patient: typeof RUTH): WorkoutDue.Type => WorkoutDue.make(patient, Option.none())

/** Who each session holds and the day it sends them, e.g. `[['Ruth:A', 'Chloe:A']]`. */
const lifterDaysOf = (workoutsDue: readonly WorkoutDue.Type[]): readonly (readonly string[])[] =>
  WorkoutDue.sessionsOf(workoutsDue).map(({ lifters }) =>
    lifters.map(({ displayName, dayLabel }) => `${displayName}:${dayLabel}`)
  )

describe('make', () => {
  it('should plan the workout a started program is due', () => {
    const workoutDue = dueDayA(RUTH)

    expect(workoutDue._tag).toBe('Planned')
    expect(workoutDue._tag === 'Planned' && workoutDue.lifter.dayLabel).toBe('A')
  })

  it('should say a lifter with no current program has none', () => {
    expect(noProgram(RUTH)).toStrictEqual({ _tag: 'NoProgram', patient: RUTH })
  })

  it('should name each exercise of the day with no active request, by the name the program gives it', () => {
    const workoutDue = WorkoutDue.make(
      RUTH,
      Option.some(withoutRequestAt(startedStrongLifts(RUTH), 'bench-press'))
    )

    expect(workoutDue).toStrictEqual({
      _tag: 'ExercisesNotRequestedOnce',
      patient: RUTH,
      dayLabel: 'A',
      exercises: [{ name: 'Bench Press', activeRequestCount: 0 }],
    })
  })

  it('should count the active requests of an exercise that has several', () => {
    const started = startedStrongLifts(RUTH)
    const workoutDue = WorkoutDue.make(
      RUTH,
      Option.some({
        ...started,
        exerciseRequests: [
          ...started.exerciseRequests,
          ...started.exerciseRequests
            .filter(({ id }) => id === 'sr-ruth-squat')
            .map((exerciseRequest) => ({ ...exerciseRequest, id: 'sr-ruth-squat-again' })),
        ],
      })
    )

    expect(workoutDue).toMatchObject({
      _tag: 'ExercisesNotRequestedOnce',
      exercises: [{ name: 'Squat', activeRequestCount: 2 }],
    })
  })
})

describe('sessionsOf', () => {
  it('should offer one lifter their workout', () => {
    expect(lifterDaysOf([dueDayA(RUTH)])).toStrictEqual([['Ruth:A']])
  })

  it('should offer two lifters due the same workout one session, in the order chosen', () => {
    expect(lifterDaysOf([dueDayA(CHLOE), dueDayA(RUTH)])).toStrictEqual([['Chloe:A', 'Ruth:A']])
  })

  it('should offer two lifters due different workouts each their own, never one day for both', () => {
    const workoutsDue = [dueDayB(RUTH), dueDayA(CHLOE)]

    expect(WorkoutDue.areDueDifferentWorkouts(workoutsDue)).toBe(true)
    expect(lifterDaysOf(workoutsDue)).toStrictEqual([['Ruth:B'], ['Chloe:A']])
  })

  it('should offer the lifter with a workout alone when the other has none to send', () => {
    const workoutsDue = [noProgram(RUTH), dueDayA(CHLOE)]

    expect(WorkoutDue.areDueDifferentWorkouts(workoutsDue)).toBe(false)
    expect(lifterDaysOf(workoutsDue)).toStrictEqual([['Chloe:A']])
  })

  it('should offer nothing when no chosen lifter has a workout to send', () => {
    expect(lifterDaysOf([noProgram(RUTH), noProgram(CHLOE)])).toStrictEqual([])
    expect(lifterDaysOf([])).toStrictEqual([])
  })
})
