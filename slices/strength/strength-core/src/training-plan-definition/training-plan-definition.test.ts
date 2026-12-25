import {
  WILDFLOWER_CANONICAL_BASE,
  WildflowerCodeSystem,
} from '@wildflowerhealthio/fhir-r4/data-types'
import { PlanDefinition } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, DateTime, Either, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as StrongLifts5x5 from '../plans/strong-lifts.ts'
import {
  exerciseRequestAt,
  instantArb,
  issuePathsOf,
  made,
  someOrFail,
  trainingPlanDefinitionArb,
  SUBJECT,
  smallTrainingPlanDefinitionArb,
  throughWire,
} from '../test-helpers.ts'
import * as WorkoutProcedure from '../workout-procedure/workout-procedure.ts'
import * as TrainingPlanDefinition from './training-plan-definition.ts'

// Making a training plan definition decodes every exercise (definition) on
// every day, so a property over them runs fewer iterations than one over
// plain values.
const RUNS = numRunsFor({ base: 30 })

// Encode → JSON → decode of a whole PlanDefinition is the slow path, so the
// wire round-trip runs fewer iterations than the in-memory properties.
const WIRE_RUNS = numRunsFor({ base: 15 })

/** A training plan definition as the wire carries it: a `PlanDefinition`, decoded and then narrowed. */
const WireTrainingPlanDefinition = Schema.compose(
  PlanDefinition.Schema,
  TrainingPlanDefinition.Schema
)

describe('TrainingPlanDefinition', () => {
  it('should write an active PlanDefinition under the strength-training topic, with its canonical url', () => {
    const wire = Schema.encodeSync(WireTrainingPlanDefinition)(
      StrongLifts5x5.trainingPlanDefinition('plan-1')
    )
    expect(wire).toMatchObject({
      resourceType: 'PlanDefinition',
      id: 'plan-1',
      url: `${WILDFLOWER_CANONICAL_BASE}/PlanDefinition/plan-1`,
      status: 'active',
      title: 'StrongLifts 5×5',
      topic: [{ coding: [{ system: WildflowerCodeSystem.Feature, code: 'strength-training' }] }],
    })
    expect(
      wire.action?.map((trainingPlanDefinitionDay) => trainingPlanDefinitionDay.title)
    ).toEqual(['A', 'B'])
  })

  it('should read back every training plan definition it makes, through the wire', () => {
    fc.assert(
      fc.property(smallTrainingPlanDefinitionArb, (trainingPlanDefinition) => {
        const read = throughWire(WireTrainingPlanDefinition, trainingPlanDefinition)
        expect(read.title).toBe(trainingPlanDefinition.title)
        expect(TrainingPlanDefinition.daysOf(read).map(TrainingPlanDefinition.Day.labelOf)).toEqual(
          TrainingPlanDefinition.daysOf(trainingPlanDefinition).map(
            TrainingPlanDefinition.Day.labelOf
          )
        )
        expect(TrainingPlanDefinition.exercisesOf(read).map(summaryOf)).toEqual(
          TrainingPlanDefinition.exercisesOf(trainingPlanDefinition).map(summaryOf)
        )
      }),
      { numRuns: WIRE_RUNS }
    )
  })

  it('should find each exercise it runs, once, and none it does not run', () => {
    fc.assert(
      fc.property(trainingPlanDefinitionArb, (trainingPlanDefinition) => {
        const ids = TrainingPlanDefinition.exercisesOf(trainingPlanDefinition).map(
          TrainingPlanDefinition.Exercise.exerciseIdOf
        )
        expect(new Set(ids).size).toBe(ids.length)
        expect(ids.toSorted()).toEqual(
          Arr.dedupe(
            TrainingPlanDefinition.daysOf(trainingPlanDefinition).flatMap(
              (trainingPlanDefinitionDay) =>
                TrainingPlanDefinition.Day.exercisesOf(trainingPlanDefinitionDay).map(
                  TrainingPlanDefinition.Exercise.exerciseIdOf
                )
            )
          ).toSorted()
        )
        for (const id of ids) {
          expect(
            Option.map(
              TrainingPlanDefinition.exerciseOf({ trainingPlanDefinition, exerciseId: id }),
              TrainingPlanDefinition.Exercise.exerciseIdOf
            )
          ).toEqual(Option.some(id))
        }
        expect(
          TrainingPlanDefinition.exerciseOf({
            trainingPlanDefinition,
            exerciseId: 'not-an-exercise-here-0',
          })
        ).toEqual(Option.none())
      }),
      { numRuns: RUNS }
    )
  })

  it('should refuse an empty or untrimmed title and no days, naming each', () => {
    fc.assert(
      fc.property(fc.constantFrom('', ' ', ' Plan', 'Plan\n'), (title) => {
        expect(
          issuePathsOf(
            TrainingPlanDefinition.make({
              planDefinitionId: 'p',
              title,
              trainingPlanDefinitionDays: [],
            })
          )
        ).toEqual(['title', 'action.0'])
      }),
      { numRuns: RUNS }
    )
  })

  it('should refuse two days with one label, naming the second', () => {
    fc.assert(
      fc.property(trainingPlanDefinitionArb, (trainingPlanDefinition) => {
        const [firstTrainingPlanDefinitionDay] =
          TrainingPlanDefinition.daysOf(trainingPlanDefinition)
        const trainingPlanDefinitionDays = [
          ...TrainingPlanDefinition.daysOf(trainingPlanDefinition),
          firstTrainingPlanDefinitionDay,
        ]
        expect(
          issuePathsOf(
            TrainingPlanDefinition.make({
              planDefinitionId: 'plan-1',
              title: trainingPlanDefinition.title,
              trainingPlanDefinitionDays,
            })
          )
        ).toEqual([`action.${trainingPlanDefinitionDays.length - 1}.title`])
      }),
      { numRuns: RUNS }
    )
  })

  it('should refuse one exercise defined two ways, naming where it differs from its first', () => {
    fc.assert(
      fc.property(
        trainingPlanDefinitionArb,
        fc.constantFrom('sets', 'reps', 'progressionRule'),
        (trainingPlanDefinition, redefinedPart) => {
          // Arrange
          const [firstTrainingPlanDefinitionDay] =
            TrainingPlanDefinition.daysOf(trainingPlanDefinition)
          const [trainingPlanDefinitionExercise] = TrainingPlanDefinition.Day.exercisesOf(
            firstTrainingPlanDefinitionDay
          )
          const sets = TrainingPlanDefinition.Exercise.setsOf(trainingPlanDefinitionExercise)
          const reps = TrainingPlanDefinition.Exercise.repsOf(trainingPlanDefinitionExercise)
          const progressionRule = TrainingPlanDefinition.Exercise.progressionRuleOf(
            trainingPlanDefinitionExercise
          )
          const redefined = made(
            TrainingPlanDefinition.Exercise.make({
              exerciseConcept: TrainingPlanDefinition.Exercise.exerciseConceptOf(
                trainingPlanDefinitionExercise
              ),
              sets: redefinedPart === 'sets' ? sets + 1 : sets,
              reps: redefinedPart === 'reps' ? reps + 1 : reps,
              progressionRule:
                redefinedPart === 'progressionRule'
                  ? made(
                      TrainingPlanDefinition.ProgressionRule.make({
                        unit: TrainingPlanDefinition.ProgressionRule.unitOf(progressionRule),
                        increment:
                          TrainingPlanDefinition.ProgressionRule.incrementOf(progressionRule),
                        failuresBeforeDeload:
                          TrainingPlanDefinition.ProgressionRule.failuresBeforeDeloadOf(
                            progressionRule
                          ),
                        deloadFraction:
                          TrainingPlanDefinition.ProgressionRule.deloadFractionOf(progressionRule),
                        minimumLoad:
                          TrainingPlanDefinition.ProgressionRule.minimumLoadOf(progressionRule),
                        loadStep:
                          TrainingPlanDefinition.ProgressionRule.loadStepOf(progressionRule) + 1,
                      })
                    )
                  : progressionRule,
            })
          )
          const extraTrainingPlanDefinitionDay = made(
            TrainingPlanDefinition.Day.make({
              label: 'Extra',
              trainingPlanDefinitionExercises: [redefined],
            })
          )
          const trainingPlanDefinitionDays = [
            ...TrainingPlanDefinition.daysOf(trainingPlanDefinition),
            extraTrainingPlanDefinitionDay,
          ]

          // Act / Assert
          expect(
            issuePathsOf(
              TrainingPlanDefinition.make({
                planDefinitionId: 'plan-1',
                title: trainingPlanDefinition.title,
                trainingPlanDefinitionDays,
              })
            )
          ).toEqual([`action.${trainingPlanDefinitionDays.length - 1}.action.0`])
        }
      ),
      { numRuns: RUNS }
    )
  })
})

/** `trainingPlanDefinition` made again under another id, with `changes` to its title or days. */
const madeAgain = (
  trainingPlanDefinition: TrainingPlanDefinition.Type,
  changes: {
    readonly title?: string
    readonly trainingPlanDefinitionDays?: readonly TrainingPlanDefinition.Day.Type[]
  } = {}
): TrainingPlanDefinition.Type =>
  made(
    TrainingPlanDefinition.make({
      planDefinitionId: 'plan-made-again',
      title: trainingPlanDefinition.title,
      trainingPlanDefinitionDays: TrainingPlanDefinition.daysOf(trainingPlanDefinition),
      ...changes,
    })
  )

describe('isSameProgram', () => {
  it('should hold for a training plan definition made again under another id and url', () => {
    fc.assert(
      fc.property(trainingPlanDefinitionArb, (trainingPlanDefinition) => {
        const laterTrainingPlanDefinition = madeAgain(trainingPlanDefinition)
        expect(laterTrainingPlanDefinition.url).not.toBe(trainingPlanDefinition.url)
        expect(
          TrainingPlanDefinition.isSameProgram({
            firstTrainingPlanDefinition: trainingPlanDefinition,
            laterTrainingPlanDefinition,
          })
        ).toBe(true)
      }),
      { numRuns: RUNS }
    )
  })

  it('should not hold once the title, the order of the days, a day label or how a lift is run differs', () => {
    // Arrange
    const strongLifts = StrongLifts5x5.trainingPlanDefinition('plan-1')
    const strongLiftsDays = TrainingPlanDefinition.daysOf(strongLifts)
    const dayA = Arr.headNonEmpty(strongLiftsDays)
    const dayB = someOrFail(Arr.get(strongLiftsDays, 1))
    const squatAtThreeSets = made(
      TrainingPlanDefinition.Exercise.make({
        exerciseConcept: StrongLifts5x5.EXERCISES.squat,
        sets: 3,
        reps: 5,
        progressionRule: TrainingPlanDefinition.Exercise.progressionRuleOf(
          someOrFail(
            TrainingPlanDefinition.exerciseOf({
              trainingPlanDefinition: strongLifts,
              exerciseId: 'squat',
            })
          )
        ),
      })
    )
    const withSquatAtThreeSets = (
      trainingPlanDefinitionDay: TrainingPlanDefinition.Day.Type
    ): TrainingPlanDefinition.Day.Type =>
      made(
        TrainingPlanDefinition.Day.make({
          label: TrainingPlanDefinition.Day.labelOf(trainingPlanDefinitionDay),
          trainingPlanDefinitionExercises: TrainingPlanDefinition.Day.exercisesOf(
            trainingPlanDefinitionDay
          ).map((trainingPlanDefinitionExercise) =>
            TrainingPlanDefinition.Exercise.exerciseIdOf(trainingPlanDefinitionExercise) === 'squat'
              ? squatAtThreeSets
              : trainingPlanDefinitionExercise
          ),
        })
      )
    const changed = {
      retitled: madeAgain(strongLifts, { title: 'My 5×5' }),
      daysSwapped: madeAgain(strongLifts, { trainingPlanDefinitionDays: [dayB, dayA] }),
      dayRelabelled: madeAgain(strongLifts, {
        trainingPlanDefinitionDays: [
          dayA,
          made(
            TrainingPlanDefinition.Day.make({
              label: 'C',
              trainingPlanDefinitionExercises: TrainingPlanDefinition.Day.exercisesOf(dayB),
            })
          ),
        ],
      }),
      squatAtThreeSets: madeAgain(strongLifts, {
        trainingPlanDefinitionDays: [dayA, dayB].map(withSquatAtThreeSets),
      }),
    }

    // Act
    const isSameProgramAsStrongLifts = Object.fromEntries(
      Object.entries(changed).map(([change, laterTrainingPlanDefinition]) => [
        change,
        TrainingPlanDefinition.isSameProgram({
          firstTrainingPlanDefinition: strongLifts,
          laterTrainingPlanDefinition,
        }),
      ])
    )

    // Assert
    expect(isSameProgramAsStrongLifts).toEqual({
      retitled: false,
      daysSwapped: false,
      dayRelabelled: false,
      squatAtThreeSets: false,
    })
  })
})

describe('isSameStoredProgram', () => {
  it('should tell two alike programs apart by their ids, and a changed one under the same id', () => {
    // Arrange
    const strongLifts = StrongLifts5x5.trainingPlanDefinition('plan-1')
    const alikeElsewhere = StrongLifts5x5.trainingPlanDefinition('plan-2')
    const retitledInPlace = made(
      TrainingPlanDefinition.make({
        planDefinitionId: 'plan-1',
        title: 'My 5×5',
        trainingPlanDefinitionDays: TrainingPlanDefinition.daysOf(strongLifts),
      })
    )
    const compared = {
      itself: StrongLifts5x5.trainingPlanDefinition('plan-1'),
      alikeElsewhere,
      retitledInPlace,
    }

    // Act
    const sameness = Object.fromEntries(
      Object.entries(compared).map(([comparison, laterTrainingPlanDefinition]) => [
        comparison,
        {
          program: TrainingPlanDefinition.isSameProgram({
            firstTrainingPlanDefinition: strongLifts,
            laterTrainingPlanDefinition,
          }),
          storedProgram: TrainingPlanDefinition.isSameStoredProgram({
            firstTrainingPlanDefinition: strongLifts,
            laterTrainingPlanDefinition,
          }),
        },
      ])
    )

    // Assert
    expect(sameness).toEqual({
      itself: { program: true, storedProgram: true },
      alikeElsewhere: { program: true, storedProgram: false },
      retitledInPlace: { program: false, storedProgram: false },
    })
  })
})

describe('nextDay', () => {
  it('should start StrongLifts at A, then alternate B, A, B', () => {
    const trainingPlanDefinition = StrongLifts5x5.trainingPlanDefinition('plan-1')
    expect(visitsOf(trainingPlanDefinition, 4).map(TrainingPlanDefinition.Day.labelOf)).toEqual([
      'A',
      'B',
      'A',
      'B',
    ])
  })

  it('should visit every day in cycle order, then wrap to the first', () => {
    fc.assert(
      fc.property(trainingPlanDefinitionArb, (trainingPlanDefinition) => {
        const cycle = TrainingPlanDefinition.daysOf(trainingPlanDefinition).map(
          TrainingPlanDefinition.Day.labelOf
        )
        const rounds = 2 * cycle.length + 1
        expect(
          visitsOf(trainingPlanDefinition, rounds).map(TrainingPlanDefinition.Day.labelOf)
        ).toEqual(Arr.makeBy(rounds, (index) => cycle[index % cycle.length]))
      }),
      { numRuns: RUNS }
    )
  })

  it('should follow the most recently started completed workout, whatever order they arrive in', () => {
    fc.assert(
      fc.property(
        trainingPlanDefinitionArb,
        fc.uniqueArray(fc.nat({ max: 1_000_000 }), { minLength: 1, maxLength: 6 }),
        fc.nat(),
        (trainingPlanDefinition, offsets, seed) => {
          // Arrange
          const trainingPlanDefinitionDays = TrainingPlanDefinition.daysOf(trainingPlanDefinition)
          const dayIndexOf = (index: number): number =>
            (seed + index) % trainingPlanDefinitionDays.length
          const performed = offsets.map((offset, index) =>
            completedIn({
              trainingPlanDefinition,
              trainingPlanDefinitionDay:
                trainingPlanDefinitionDays[dayIndexOf(index)] ??
                Arr.headNonEmpty(trainingPlanDefinitionDays),
              start: DateTime.unsafeMake(Date.UTC(2026, 0, 1) + offset * 1000),
            })
          )
          const latestDayIndex = dayIndexOf(offsets.indexOf(Math.max(...offsets)))

          // Act
          const next = TrainingPlanDefinition.nextDay({
            trainingPlanDefinition,
            latestCompletedWorkoutProcedure: WorkoutProcedure.latestCompleted(
              Arr.reverse(performed)
            ),
          })

          // Assert
          expect(next).toBe(
            trainingPlanDefinitionDays[(latestDayIndex + 1) % trainingPlanDefinitionDays.length]
          )
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should follow the latest workout’s day into the training plan definition edited in place, whatever days were added or removed', () => {
    fc.assert(
      fc.property(
        trainingPlanDefinitionArb,
        fc.nat(),
        instantArb,
        (trainingPlanDefinition, seed, start) => {
          // Arrange — a workout of one day; then, under the same id, a day
          // added after it and the day that followed it removed
          const trainingPlanDefinitionDays = TrainingPlanDefinition.daysOf(trainingPlanDefinition)
          const performedIndex = seed % trainingPlanDefinitionDays.length
          const performedDay = someOrFail(Arr.get(trainingPlanDefinitionDays, performedIndex))
          const addedDay = made(
            TrainingPlanDefinition.Day.make({
              // Longer than every label, so none has it.
              label: `${trainingPlanDefinitionDays.map(TrainingPlanDefinition.Day.labelOf).join('')}+`,
              trainingPlanDefinitionExercises: TrainingPlanDefinition.Day.exercisesOf(performedDay),
            })
          )
          const followingIndex = (performedIndex + 1) % trainingPlanDefinitionDays.length
          const edited = made(
            TrainingPlanDefinition.make({
              planDefinitionId: trainingPlanDefinition.id,
              title: trainingPlanDefinition.title,
              trainingPlanDefinitionDays: trainingPlanDefinitionDays.flatMap(
                (trainingPlanDefinitionDay, index) => {
                  if (index === performedIndex) return [trainingPlanDefinitionDay, addedDay]
                  if (index === followingIndex) return []
                  return [trainingPlanDefinitionDay]
                }
              ),
            })
          )

          // Act
          const next = TrainingPlanDefinition.nextDay({
            trainingPlanDefinition: edited,
            latestCompletedWorkoutProcedure: Option.some(
              completedIn({
                trainingPlanDefinition,
                trainingPlanDefinitionDay: performedDay,
                start,
              })
            ),
          })

          // Assert
          expect(TrainingPlanDefinition.Day.labelOf(next)).toBe(
            TrainingPlanDefinition.Day.labelOf(addedDay)
          )
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should start over at the first day when the latest workout performed a day not in the training plan definition', () => {
    fc.assert(
      fc.property(trainingPlanDefinitionArb, instantArb, (trainingPlanDefinition, start) => {
        const [trainingPlanDefinitionExercise] = TrainingPlanDefinition.Day.exercisesOf(
          Arr.headNonEmpty(TrainingPlanDefinition.daysOf(trainingPlanDefinition))
        )
        // The training plan definition as it was before its days were
        // replaced: same url, other labels.
        const replacedTrainingPlanDefinitionDay = made(
          TrainingPlanDefinition.Day.make({
            label: 'not-a-day',
            trainingPlanDefinitionExercises: [trainingPlanDefinitionExercise],
          })
        )
        const before = made(
          TrainingPlanDefinition.make({
            planDefinitionId: 'plan-1',
            title: trainingPlanDefinition.title,
            trainingPlanDefinitionDays: [replacedTrainingPlanDefinitionDay],
          })
        )
        expect(
          TrainingPlanDefinition.nextDay({
            trainingPlanDefinition,
            latestCompletedWorkoutProcedure: Option.some(
              completedIn({
                trainingPlanDefinition: before,
                trainingPlanDefinitionDay: replacedTrainingPlanDefinitionDay,
                start,
              })
            ),
          })
        ).toBe(Arr.headNonEmpty(TrainingPlanDefinition.daysOf(trainingPlanDefinition)))
      }),
      { numRuns: RUNS }
    )
  })
})

// Helpers

/** What an exercise (definition) defines, comparable across a round trip. */
function summaryOf(
  trainingPlanDefinitionExercise: TrainingPlanDefinition.Exercise.Type
): readonly unknown[] {
  const progressionRule = TrainingPlanDefinition.Exercise.progressionRuleOf(
    trainingPlanDefinitionExercise
  )
  return [
    TrainingPlanDefinition.Exercise.exerciseIdOf(trainingPlanDefinitionExercise),
    TrainingPlanDefinition.Exercise.setsOf(trainingPlanDefinitionExercise),
    TrainingPlanDefinition.Exercise.repsOf(trainingPlanDefinitionExercise),
    TrainingPlanDefinition.ProgressionRule.unitOf(progressionRule),
    TrainingPlanDefinition.ProgressionRule.incrementOf(progressionRule),
    TrainingPlanDefinition.ProgressionRule.failuresBeforeDeloadOf(progressionRule),
    TrainingPlanDefinition.ProgressionRule.deloadFractionOf(progressionRule),
    TrainingPlanDefinition.ProgressionRule.minimumLoadOf(progressionRule),
    TrainingPlanDefinition.ProgressionRule.loadStepOf(progressionRule),
  ]
}

/** A squat `ExerciseRequest` every generated workout carries out. */
const squatExerciseRequest = exerciseRequestAt(
  TrainingPlanDefinition.Day.exercisesOf(
    Arr.headNonEmpty(TrainingPlanDefinition.daysOf(StrongLifts5x5.trainingPlanDefinition('plan-1')))
  )[0],
  45
)

/**
 * A workout performing `trainingPlanDefinitionDay` of `trainingPlanDefinition`,
 * started at `start` and completed an hour later.
 */
function completedIn({
  trainingPlanDefinition,
  trainingPlanDefinitionDay,
  start,
}: {
  readonly trainingPlanDefinition: TrainingPlanDefinition.Type
  readonly trainingPlanDefinitionDay: TrainingPlanDefinition.Day.Type
  readonly start: DateTime.Utc
}): WorkoutProcedure.Type {
  return made(
    Either.flatMap(
      WorkoutProcedure.make({
        procedureId: `workout-${DateTime.toEpochMillis(start)}`,
        subject: SUBJECT,
        trainingPlanDefinition,
        trainingPlanDefinitionDay,
        exerciseRequests: [squatExerciseRequest],
        start,
      }),
      (started) => WorkoutProcedure.complete(started, DateTime.addDuration(start, '1 hour'))
    )
  )
}

/** The days `nextDay` names over `count` visits, each performed a day after the last. */
function visitsOf(
  trainingPlanDefinition: TrainingPlanDefinition.Type,
  count: number
): readonly TrainingPlanDefinition.Day.Type[] {
  const performed: WorkoutProcedure.Type[] = []
  return Arr.makeBy(count, (visit) => {
    const trainingPlanDefinitionDay = TrainingPlanDefinition.nextDay({
      trainingPlanDefinition,
      latestCompletedWorkoutProcedure: WorkoutProcedure.latestCompleted(performed),
    })
    performed.push(
      completedIn({
        trainingPlanDefinition,
        trainingPlanDefinitionDay,
        start: DateTime.unsafeMake(Date.UTC(2026, 0, visit + 1)),
      })
    )
    return trainingPlanDefinitionDay
  })
}
