import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import type { Array as Arr } from 'effect'
import { FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as PhoneSettings from './phone-settings.ts'
import * as Session from './session.ts'
import {
  afterWorkoutDue,
  CURIE,
  plannedLiftersArb,
  SALK,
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

/** Who each session offered holds and the day it sends them, e.g. `[['Salk:A', 'Curie:A']]`. */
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
    expect(dueDayA(SALK)).toStrictEqual({
      _tag: 'Planned',
      patient: SALK,
      programTitle: 'StrongLifts 5×5',
      dayLabel: 'A',
      plannedExercises: [
        {
          exerciseId: 'squat',
          name: 'Squat',
          load: { value: 45, unit: '[lb_av]' },
          sets: 5,
          reps: 5,
          exerciseRequestId: 'sr-salk-squat',
        },
        {
          exerciseId: 'bench-press',
          name: 'Bench Press',
          load: { value: 45, unit: '[lb_av]' },
          sets: 5,
          reps: 5,
          exerciseRequestId: 'sr-salk-bench-press',
        },
        {
          exerciseId: 'barbell-row',
          name: 'Barbell Row',
          load: { value: 65, unit: '[lb_av]' },
          sets: 5,
          reps: 5,
          exerciseRequestId: 'sr-salk-barbell-row',
        },
      ],
    })
  })

  it('should say a lifter with no current program has none', () => {
    expect(noProgram(SALK)).toStrictEqual({ _tag: 'NoProgram', patient: SALK })
  })

  it('should say the program could not be read when the requests follow one the read did not find', () => {
    expect(
      WorkoutDue.make(SALK, {
        current: Option.none(),
        missingTrainingPlanDefinitionUrl: Option.some('https://example.test/PlanDefinition/gone'),
      })
    ).toStrictEqual({ _tag: 'ProgramNotReadable', patient: SALK })
  })

  it('should name each exercise of the day with no active request, by the name the program gives it', () => {
    const workoutDue = WorkoutDue.make(
      SALK,
      read(withoutRequestAt(startedStrongLifts(SALK), 'bench-press'))
    )

    expect(workoutDue).toStrictEqual({
      _tag: 'ExercisesNotRequestedOnce',
      patient: SALK,
      dayLabel: 'A',
      exercises: [{ name: 'Bench Press', activeRequestCount: 0 }],
    })
  })

  it('should count the active requests of an exercise that has several', () => {
    const started = startedStrongLifts(SALK)
    const workoutDue = WorkoutDue.make(
      SALK,
      read({
        ...started,
        exerciseRequests: [
          ...started.exerciseRequests,
          ...started.exerciseRequests
            .filter(({ id }) => id === 'sr-salk-squat')
            .map((exerciseRequest) => ({ ...exerciseRequest, id: 'sr-salk-squat-again' })),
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
    expect(lifterDaysOf([dueDayA(SALK)])).toStrictEqual([['Salk:A']])
  })

  it('should offer two lifters due the same day one session, in the order chosen', () => {
    expect(lifterDaysOf([dueDayA(CURIE), dueDayA(SALK)])).toStrictEqual([['Curie:A', 'Salk:A']])
  })

  it('should offer two lifters due different days each their own, never one day for both', () => {
    const workoutsDue = [dueDayB(SALK), dueDayA(CURIE)]

    expect(WorkoutDue.areDueDifferentWorkouts(workoutsDue)).toBe(true)
    expect(lifterDaysOf(workoutsDue)).toStrictEqual([['Salk:B'], ['Curie:A']])
  })

  it('should offer two lifters on the same day of different programs each their own', () => {
    const workoutsDue: ReadonlyArray<WorkoutDue.Type> = [
      dueDayA(SALK),
      { _tag: 'Planned', ...planned(dueDayA(CURIE)), programTitle: 'Starting Strength' },
    ]

    expect(WorkoutDue.areDueDifferentWorkouts(workoutsDue)).toBe(true)
    expect(lifterDaysOf(workoutsDue)).toStrictEqual([['Salk:A'], ['Curie:A']])
  })

  it('should offer two lifters on one day one session when one has an exercise the other lacks', () => {
    const salk = planned(dueDayA(SALK))
    const workoutsDue: ReadonlyArray<WorkoutDue.Type> = [
      { _tag: 'Planned', ...salk, plannedExercises: salk.plannedExercises.slice(0, 2) },
      dueDayA(CURIE),
    ]

    expect(lifterDaysOf(workoutsDue)).toStrictEqual([['Salk:A', 'Curie:A']])
  })

  it('should offer the lifter with a workout alone when the other has none to send', () => {
    const workoutsDue = [noProgram(SALK), dueDayA(CURIE)]

    expect(WorkoutDue.areDueDifferentWorkouts(workoutsDue)).toBe(false)
    expect(lifterDaysOf(workoutsDue)).toStrictEqual([['Curie:A']])
  })

  it('should offer nothing when no chosen lifter has a workout to send', () => {
    expect(lifterDaysOf([noProgram(SALK), noProgram(CURIE)])).toStrictEqual([])
    expect(lifterDaysOf([])).toStrictEqual([])
  })
})

describe('toSession', () => {
  it("should make two started lifters one session of day A, on the common bar for pounds, under the watch's names", () => {
    const fiveByFive = { sets: 5, reps: 5 }
    expect(
      WorkoutDue.toSession([planned(dueDayA(SALK)), planned(dueDayA(CURIE))], ID)
    ).toStrictEqual({
      id: ID,
      unit: '[lb_av]',
      barWeight: 45,
      lifters: [
        { name: 'Salk', patientId: 'salk' },
        { name: 'Curie', patientId: 'curie' },
      ],
      exercises: [
        {
          exerciseId: 'squat',
          name: 'Squat',
          planned: [
            { load: 45, ...fiveByFive, exerciseRequestId: 'sr-salk-squat' },
            { load: 45, ...fiveByFive, exerciseRequestId: 'sr-curie-squat' },
          ],
        },
        {
          exerciseId: 'bench-press',
          name: 'Bench Press',
          planned: [
            { load: 45, ...fiveByFive, exerciseRequestId: 'sr-salk-bench-press' },
            { load: 45, ...fiveByFive, exerciseRequestId: 'sr-curie-bench-press' },
          ],
        },
        {
          exerciseId: 'barbell-row',
          name: 'Barbell Row',
          planned: [
            { load: 65, ...fiveByFive, exerciseRequestId: 'sr-salk-barbell-row' },
            { load: 65, ...fiveByFive, exerciseRequestId: 'sr-curie-barbell-row' },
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
    const salk = planned(dueDayA(SALK))
    const inKilograms = withExercise(
      { ...salk, plannedExercises: salk.plannedExercises.slice(0, 1) },
      'squat',
      (squat) => ({ ...squat, load: { value: 42.5, unit: 'kg' } })
    )

    expect(sessionOf([inKilograms])).toMatchObject({ unit: 'kg', barWeight: 20 })
  })

  type WatchNames = Arr.NonEmptyReadonlyArray<string>

  /** The watch names of two lifters whose records offer `first` and `second`, best first. */
  const watchNamesFor = (first: WatchNames, second: WatchNames): ReadonlyArray<string> =>
    sessionOf([
      { ...planned(dueDayA(SALK)), patient: { ...SALK, watchNames: first } },
      { ...planned(dueDayA(CURIE)), patient: { ...CURIE, watchNames: second } },
    ]).lifters.map(({ name }) => name)

  it.each<[string, WatchNames, WatchNames, ReadonlyArray<string>]>([
    [
      'two given names',
      ['Salk', 'S Ito', 'Salk Ito'],
      ['Curie', 'C Ito', 'Curie Ito'],
      ['Salk', 'Curie'],
    ],
    [
      'one given name, by initial and family name',
      ['Salk', 'S Ito', 'Salk Ito'],
      ['Salk', 'S Bell', 'Salk Bell'],
      ['S Ito', 'S Bell'],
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
    const curieInKilograms = withExercise(planned(dueDayA(CURIE)), 'squat', (squat) => ({
      ...squat,
      load: { value: 40, unit: 'kg' },
    }))

    expect(WorkoutDue.toSession([planned(dueDayA(SALK)), curieInKilograms], ID)).toStrictEqual({
      kind: 'MixedUnits',
      barUnit: '[lb_av]',
      loads: [{ lifterName: 'Curie', exerciseId: 'squat', load: { value: 40, unit: 'kg' } }],
    })
  })

  it('should refuse a load the watch cannot carry in halves, and round nothing', () => {
    const withQuarter = withExercise(planned(dueDayA(SALK)), 'bench-press', (bench) => ({
      ...bench,
      load: { value: 46.25, unit: '[lb_av]' },
    }))

    expect(WorkoutDue.toSession([withQuarter], ID)).toStrictEqual({
      kind: 'LoadNotInHalves',
      loads: [
        { lifterName: 'Salk', exerciseId: 'bench-press', load: { value: 46.25, unit: '[lb_av]' } },
      ],
    })
  })

  it('should refuse more sets than the watch holds', () => {
    const tenSets = withExercise(planned(dueDayA(SALK)), 'squat', (squat) => ({
      ...squat,
      sets: Session.MAX_SETS + 1,
    }))

    expect(WorkoutDue.toSession([tenSets], ID)).toStrictEqual({
      kind: 'PastACap',
      lifterName: 'Salk',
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
        [day(SALK, ['a', 'b', 'c', 'd']), day(CURIE, ['c', 'd', 'e', 'f', 'g'])],
        ID
      )
    ).toStrictEqual({
      kind: 'NoExerciseOrTooMany',
      exerciseIds: ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
    })
  })
})
