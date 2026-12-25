import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import type { Array as Arr } from 'effect'
import { FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as PhoneSettings from './phone-settings.ts'
import * as Session from './session.ts'
import {
  afterWorkoutDue,
  CHLOE,
  plannedLiftersArb,
  RUTH,
  startedStrongLifts,
  twoLiftersOfAnyNamesArb,
  withoutRequestAt,
} from './workout-due.test-helpers.ts'
import * as WorkoutDue from './workout-due.ts'

const ID = '0123456789abcdef'

/** A read that found `currentTraining` as the lifter's current program. */
const read = (currentTraining: WorkoutDue.CurrentTraining): WorkoutDue.TrainingRead => ({
  current: Option.some(currentTraining),
  missingTrainingPlanDefinitionUrl: Option.none(),
})

/** `patient` just started on StrongLifts: day A is due. */
const dueDayA = (patient: WorkoutDue.Patient): WorkoutDue.Type =>
  WorkoutDue.make(patient, read(startedStrongLifts(patient)))

/** `patient` one workout into StrongLifts: day B is due. */
const dueDayB = (patient: WorkoutDue.Patient): WorkoutDue.Type =>
  WorkoutDue.make(patient, read(afterWorkoutDue(patient, startedStrongLifts(patient))))

const noProgram = (patient: WorkoutDue.Patient): WorkoutDue.Type =>
  WorkoutDue.make(patient, {
    current: Option.none(),
    missingTrainingPlanDefinitionUrl: Option.none(),
  })

/** `workoutDue` as the planned lifter it is; throws for a lifter with no workout planned. */
const planned = (workoutDue: WorkoutDue.Type): WorkoutDue.PlannedLifter => {
  if (workoutDue._tag !== 'Planned') {
    throw new Error(`Not planned: ${workoutDue._tag}`)
  }
  return workoutDue
}

/** Who each session offered holds and the day it sends them, e.g. `[['Ruth:A', 'Chloe:A']]`. */
const lifterDaysOf = (
  workoutsDue: ReadonlyArray<WorkoutDue.Type>
): ReadonlyArray<ReadonlyArray<string>> =>
  WorkoutDue.liftersOfEachSession(workoutsDue).map((lifters) =>
    lifters.map(({ patient, dayLabel }) => `${patient.watchNames[0]}:${dayLabel}`)
  )

/** The session `lifters` make; throws on a refusal. */
const sessionOf = (
  lifters: Arr.NonEmptyReadonlyArray<WorkoutDue.PlannedLifter>
): Session.OfRecords => {
  const session = WorkoutDue.toSession(lifters, ID)
  if ('kind' in session) {
    throw new Error(`Not a session: ${session.kind}`)
  }
  return session
}

/** `lifter` with the exercise at `exerciseId` changed by `change`. */
const withExercise = (
  lifter: WorkoutDue.PlannedLifter,
  exerciseId: string,
  change: (
    plannedExercise: Session.ExerciseOfPlannedWorkoutOfRecord
  ) => Session.ExerciseOfPlannedWorkoutOfRecord
): WorkoutDue.PlannedLifter => ({
  ...lifter,
  plannedExercises: lifter.plannedExercises.map((plannedExercise) =>
    plannedExercise.exerciseId === exerciseId ? change(plannedExercise) : plannedExercise
  ),
})

describe('make', () => {
  it('should plan the day a started program is due, each exercise with the request it was read from', () => {
    expect(dueDayA(RUTH)).toStrictEqual({
      _tag: 'Planned',
      patient: RUTH,
      programTitle: 'StrongLifts 5×5',
      dayLabel: 'A',
      plannedExercises: [
        {
          exerciseId: 'squat',
          name: 'Squat',
          load: { value: 45, unit: '[lb_av]' },
          sets: 5,
          reps: 5,
          exerciseRequestId: 'sr-ruth-squat',
        },
        {
          exerciseId: 'bench-press',
          name: 'Bench Press',
          load: { value: 45, unit: '[lb_av]' },
          sets: 5,
          reps: 5,
          exerciseRequestId: 'sr-ruth-bench-press',
        },
        {
          exerciseId: 'barbell-row',
          name: 'Barbell Row',
          load: { value: 65, unit: '[lb_av]' },
          sets: 5,
          reps: 5,
          exerciseRequestId: 'sr-ruth-barbell-row',
        },
      ],
    })
  })

  it('should say a lifter with no current program has none', () => {
    expect(noProgram(RUTH)).toStrictEqual({ _tag: 'NoProgram', patient: RUTH })
  })

  it('should say the program could not be read when the requests follow one the read did not find', () => {
    expect(
      WorkoutDue.make(RUTH, {
        current: Option.none(),
        missingTrainingPlanDefinitionUrl: Option.some('https://example.test/PlanDefinition/gone'),
      })
    ).toStrictEqual({ _tag: 'ProgramNotReadable', patient: RUTH })
  })

  it('should name each exercise of the day with no active request, by the name the program gives it', () => {
    const workoutDue = WorkoutDue.make(
      RUTH,
      read(withoutRequestAt(startedStrongLifts(RUTH), 'bench-press'))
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
      read({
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

describe('liftersOfEachSession', () => {
  it('should offer one lifter their workout', () => {
    expect(lifterDaysOf([dueDayA(RUTH)])).toStrictEqual([['Ruth:A']])
  })

  it('should offer two lifters due the same day one session, in the order chosen', () => {
    expect(lifterDaysOf([dueDayA(CHLOE), dueDayA(RUTH)])).toStrictEqual([['Chloe:A', 'Ruth:A']])
  })

  it('should offer two lifters due different days each their own, never one day for both', () => {
    const workoutsDue = [dueDayB(RUTH), dueDayA(CHLOE)]

    expect(WorkoutDue.areDueDifferentWorkouts(workoutsDue)).toBe(true)
    expect(lifterDaysOf(workoutsDue)).toStrictEqual([['Ruth:B'], ['Chloe:A']])
  })

  it('should offer two lifters on the same day of different programs each their own', () => {
    const workoutsDue: ReadonlyArray<WorkoutDue.Type> = [
      dueDayA(RUTH),
      { _tag: 'Planned', ...planned(dueDayA(CHLOE)), programTitle: 'Starting Strength' },
    ]

    expect(WorkoutDue.areDueDifferentWorkouts(workoutsDue)).toBe(true)
    expect(lifterDaysOf(workoutsDue)).toStrictEqual([['Ruth:A'], ['Chloe:A']])
  })

  it('should offer two lifters on one day one session when one has an exercise the other lacks', () => {
    const ruth = planned(dueDayA(RUTH))
    const workoutsDue: ReadonlyArray<WorkoutDue.Type> = [
      { _tag: 'Planned', ...ruth, plannedExercises: ruth.plannedExercises.slice(0, 2) },
      dueDayA(CHLOE),
    ]

    expect(lifterDaysOf(workoutsDue)).toStrictEqual([['Ruth:A', 'Chloe:A']])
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

describe('toSession', () => {
  it("should make two started lifters one session of day A, on the common bar for pounds, under the watch's names", () => {
    const fiveByFive = { sets: 5, reps: 5 }
    expect(
      WorkoutDue.toSession([planned(dueDayA(RUTH)), planned(dueDayA(CHLOE))], ID)
    ).toStrictEqual({
      id: ID,
      unit: '[lb_av]',
      barWeight: 45,
      lifters: [
        { name: 'Ruth', patientId: 'ruth' },
        { name: 'Chloe', patientId: 'chloe' },
      ],
      exercises: [
        {
          exerciseId: 'squat',
          name: 'Squat',
          planned: [
            { load: 45, ...fiveByFive, exerciseRequestId: 'sr-ruth-squat' },
            { load: 45, ...fiveByFive, exerciseRequestId: 'sr-chloe-squat' },
          ],
        },
        {
          exerciseId: 'bench-press',
          name: 'Bench Press',
          planned: [
            { load: 45, ...fiveByFive, exerciseRequestId: 'sr-ruth-bench-press' },
            { load: 45, ...fiveByFive, exerciseRequestId: 'sr-chloe-bench-press' },
          ],
        },
        {
          exerciseId: 'barbell-row',
          name: 'Barbell Row',
          planned: [
            { load: 65, ...fiveByFive, exerciseRequestId: 'sr-ruth-barbell-row' },
            { load: 65, ...fiveByFive, exerciseRequestId: 'sr-chloe-barbell-row' },
          ],
        },
      ],
    })
  })

  it("should hold every planned exercise of each lifter once, at its exercise, in the first lifter's order then the second's own", () => {
    fc.assert(
      fc.property(plannedLiftersArb, (lifters) => {
        // Act
        const session = sessionOf(lifters)

        // Assert: one list of exercises, each id once.
        const [first, second] = lifters
        const firstIds = first.plannedExercises.map(({ exerciseId }) => exerciseId)
        const idsOnlyOfSecond = (second?.plannedExercises ?? [])
          .map(({ exerciseId }) => exerciseId)
          .filter((exerciseId) => !firstIds.includes(exerciseId))
        expect(session.exercises.map(({ exerciseId }) => exerciseId)).toStrictEqual([
          ...firstIds,
          ...idsOnlyOfSecond,
        ])

        // Assert: each lifter's planned exercise at its exercise, and nothing where they have none.
        lifters.forEach((lifter, lifterIndex) => {
          expect(session.lifters[lifterIndex]).toStrictEqual({
            name: lifter.patient.watchNames[0],
            patientId: lifter.patient.patientId,
          })
          for (const sessionExercise of session.exercises) {
            const plannedExercise = lifter.plannedExercises.find(
              ({ exerciseId }) => exerciseId === sessionExercise.exerciseId
            )
            expect(sessionExercise.planned[lifterIndex]).toStrictEqual(
              plannedExercise === undefined
                ? null
                : {
                    load: plannedExercise.load.value,
                    sets: plannedExercise.sets,
                    reps: plannedExercise.reps,
                    exerciseRequestId: plannedExercise.exerciseRequestId,
                  }
            )
            expect(sessionExercise.planned).toHaveLength(lifters.length)
          }
        })
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  // The hand-back: what the page sends is what the watchapp's PebbleKit JS
  // keeps, ids and all, and the watch's bytes carry none of them.
  it('should come back whole from the response PebbleKit JS decodes', () => {
    fc.assert(
      fc.property(plannedLiftersArb, (lifters) => {
        const session = sessionOf(lifters)

        const kept = PhoneSettings.afterResponse(
          PhoneSettings.NOTHING_SAVED,
          encodeURIComponent(PhoneSettings.toSessionResponse(session, []))
        )

        expect(kept.sent).toStrictEqual([session])
        expect(PhoneSettings.decodeStored(PhoneSettings.toStored(kept))).toStrictEqual({
          kept,
          undecodable: [],
        })
        expect(Session.toWatchMessage(session)).toStrictEqual(
          Session.toWatchMessage({
            ...session,
            lifters: session.lifters.map(({ name }) => ({ name })),
            exercises: session.exercises.map((exercise) => ({
              ...exercise,
              planned: exercise.planned.map(
                (plannedExercise) =>
                  plannedExercise && {
                    load: plannedExercise.load,
                    sets: plannedExercise.sets,
                    reps: plannedExercise.reps,
                  }
              ),
            })),
          })
        )
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should load kilograms onto the common bar for kilograms', () => {
    const ruth = planned(dueDayA(RUTH))
    const inKilograms = withExercise(
      { ...ruth, plannedExercises: ruth.plannedExercises.slice(0, 1) },
      'squat',
      (squat) => ({ ...squat, load: { value: 42.5, unit: 'kg' } })
    )

    expect(sessionOf([inKilograms])).toMatchObject({ unit: 'kg', barWeight: 20 })
  })

  type WatchNames = Arr.NonEmptyReadonlyArray<string>

  /** The watch names of two lifters whose records offer `first` and `second`, best first. */
  const watchNamesFor = (first: WatchNames, second: WatchNames): ReadonlyArray<string> =>
    sessionOf([
      { ...planned(dueDayA(RUTH)), patient: { ...RUTH, watchNames: first } },
      { ...planned(dueDayA(CHLOE)), patient: { ...CHLOE, watchNames: second } },
    ]).lifters.map(({ name }) => name)

  it.each<[string, WatchNames, WatchNames, ReadonlyArray<string>]>([
    [
      'two given names',
      ['Ruth', 'R Ito', 'Ruth Ito'],
      ['Chloe', 'C Ito', 'Chloe Ito'],
      ['Ruth', 'Chloe'],
    ],
    [
      'one given name, by initial and family name',
      ['Ruth', 'R Ito', 'Ruth Ito'],
      ['Ruth', 'R Bell', 'Ruth Bell'],
      ['R Ito', 'R Bell'],
    ],
    [
      'given names that differ within the eleven bytes the watch shows',
      ['Christopher', 'C Lee', 'Christopher Lee'],
      ['Christophe', 'C Ito', 'Christophe Ito'],
      ['Christopher', 'Christophe'],
    ],
    [
      'long given names the watch cuts alike',
      ['Christopherson', 'C Lee', 'Christopherson Lee'],
      ['Christopheros', 'C Ito', 'Christopheros Ito'],
      ['C Lee', 'C Ito'],
    ],
    [
      'one full name, by their place in the session',
      ['Christopher', 'C Lee', 'Christopher Lee'],
      ['Christopher', 'C Lee', 'Christopher Lee'],
      ['Christoph 1', 'Christoph 2'],
    ],
  ])('should tell apart %s', (_, first, second, watchNames) => {
    expect(watchNamesFor(first, second)).toStrictEqual(watchNames)
  })

  it('should never give two lifters one name on the watch, whatever they are called', () => {
    fc.assert(
      fc.property(twoLiftersOfAnyNamesArb, (lifters) => {
        const [first, second] = sessionOf(lifters).lifters.map(({ name }) => name)

        expect(Session.isSameLifterNameOnWatch(first ?? '', second ?? '')).toBe(false)
      }),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })

  it('should refuse lifters whose loads are not in one unit, naming those off the bar', () => {
    const chloeInKilograms = withExercise(planned(dueDayA(CHLOE)), 'squat', (squat) => ({
      ...squat,
      load: { value: 40, unit: 'kg' },
    }))

    expect(WorkoutDue.toSession([planned(dueDayA(RUTH)), chloeInKilograms], ID)).toStrictEqual({
      kind: 'MixedUnits',
      barUnit: '[lb_av]',
      loads: [{ lifterName: 'Chloe', exerciseId: 'squat', load: { value: 40, unit: 'kg' } }],
    })
  })

  it('should refuse a load the watch cannot carry in halves, and round nothing', () => {
    const withQuarter = withExercise(planned(dueDayA(RUTH)), 'bench-press', (bench) => ({
      ...bench,
      load: { value: 46.25, unit: '[lb_av]' },
    }))

    expect(WorkoutDue.toSession([withQuarter], ID)).toStrictEqual({
      kind: 'LoadNotInHalves',
      loads: [
        { lifterName: 'Ruth', exerciseId: 'bench-press', load: { value: 46.25, unit: '[lb_av]' } },
      ],
    })
  })

  it('should refuse more sets than the watch holds', () => {
    const tenSets = withExercise(planned(dueDayA(RUTH)), 'squat', (squat) => ({
      ...squat,
      sets: Session.MAX_SETS + 1,
    }))

    expect(WorkoutDue.toSession([tenSets], ID)).toStrictEqual({
      kind: 'PastACap',
      lifterName: 'Ruth',
      exerciseId: 'squat',
    })
  })

  it('should refuse two days that together hold more exercises than the watch does', () => {
    const exercise = (exerciseId: string): Session.ExerciseOfPlannedWorkoutOfRecord => ({
      exerciseId,
      name: exerciseId,
      load: { value: 45, unit: '[lb_av]' },
      sets: 5,
      reps: 5,
      exerciseRequestId: `sr-${exerciseId}`,
    })
    const day = (
      patient: WorkoutDue.Patient,
      exerciseIds: ReadonlyArray<string>
    ): WorkoutDue.PlannedLifter => ({
      patient,
      programTitle: 'StrongLifts 5×5',
      dayLabel: 'A',
      plannedExercises: exerciseIds.map(exercise),
    })

    expect(
      WorkoutDue.toSession(
        [day(RUTH, ['a', 'b', 'c', 'd']), day(CHLOE, ['c', 'd', 'e', 'f', 'g'])],
        ID
      )
    ).toStrictEqual({
      kind: 'NoExerciseOrTooMany',
      exerciseIds: ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
    })
  })
})
