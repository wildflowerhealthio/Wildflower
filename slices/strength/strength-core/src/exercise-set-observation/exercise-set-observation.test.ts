import {
  CodeableConcept,
  IdentifierAndReference,
  WildflowerCodeSystem,
} from '@wildflowerhealthio/fhir-r4/data-types'
import { Observation } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, DateTime, Either, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as ExerciseRequest from '../exercise-request/exercise-request.ts'
import * as ExerciseConcept from '../exercise/exercise-concept.ts'
import * as StrongLifts5x5 from '../plans/strong-lifts.ts'
import {
  AUTHORED_ON,
  completedWorkoutAt,
  exerciseSetObservationAt,
  exerciseRequestArb,
  instantArb,
  issuePathsOf,
  made,
  startedWorkoutAt,
  SUBJECT,
  throughWire,
  WORKOUT_LENGTH_MS,
} from '../test-helpers.ts'
import * as WorkoutProcedure from '../workout-procedure/workout-procedure.ts'
import * as ExerciseSetObservation from './exercise-set-observation.ts'

const RUNS = numRunsFor({ base: 100 })

// A property over a list of sets or workouts makes each through its schema,
// so it runs fewer iterations than one over a single value.
const LIST_RUNS = numRunsFor({ base: 30 })

// Encode → JSON → decode of a whole Observation is the slow path, so the wire
// round-trip runs fewer iterations than the in-memory properties.
const WIRE_RUNS = numRunsFor({ base: 50 })

/** A set as the wire carries it: an `Observation`, decoded and then narrowed. */
const WireExerciseSetObservation = Schema.compose(Observation.Schema, ExerciseSetObservation.Schema)

/**
 * What a set is made of: an `ExerciseRequest`, the workout carrying it out, a
 * start, a length up to ten minutes, any count of reps, clean or not.
 */
const exerciseSetObservationInputArb = fc
  .record({
    exerciseRequest: exerciseRequestArb,
    workoutIndex: fc.nat({ max: 30 }),
    start: instantArb,
    lengthMillis: fc.nat({ max: 600_000 }),
    reps: fc.nat({ max: 30 }),
    isClean: fc.boolean(),
  })
  .map(({ start, lengthMillis, workoutIndex, ...exerciseSetObservationInput }) => ({
    ...exerciseSetObservationInput,
    workoutProcedure: completedWorkoutAt({
      exerciseRequest: exerciseSetObservationInput.exerciseRequest,
      index: workoutIndex,
    }),
    observationId: 'obs-1',
    span: Option.some({ start, end: DateTime.addDuration(start, `${lengthMillis} millis`) }),
  }))

/** Any exercise set observation, as made. */
const exerciseSetObservationArb: fc.Arbitrary<ExerciseSetObservation.Type> =
  exerciseSetObservationInputArb.map((input) => made(ExerciseSetObservation.make(input)))

const squatExerciseRequest = made(
  ExerciseRequest.make({
    serviceRequestId: 'sr-2',
    subject: SUBJECT,
    trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition('plan-1'),
    exerciseId: 'squat',
    load: StrongLifts5x5.STARTING_LOADS.squat,
    authoredOn: AUTHORED_ON,
  })
)

describe('ExerciseSetObservation', () => {
  it('should write a squat set as a final activity Observation based on its `ServiceRequest`, part of its workout', () => {
    // Act
    const wire = Schema.encodeSync(WireExerciseSetObservation)(
      made(
        ExerciseSetObservation.make({
          observationId: 'obs-1',
          exerciseRequest: squatExerciseRequest,
          workoutProcedure: completedWorkoutAt({ exerciseRequest: squatExerciseRequest, index: 4 }),
          span: Option.some({
            start: DateTime.unsafeMake('2026-01-05T18:00:00Z'),
            end: DateTime.unsafeMake('2026-01-05T18:00:40Z'),
          }),
          reps: 4,
          isClean: true,
        })
      )
    )

    // Assert
    expect(wire).toMatchObject({
      id: 'obs-1',
      status: 'final',
      category: [{ coding: [{ system: Observation.CATEGORY_SYSTEM, code: 'activity' }] }],
      code: { text: 'Squat', coding: [{ code: 'squat', display: 'Squat' }] },
      subject: { reference: 'Patient/p-1' },
      basedOn: [{ reference: 'ServiceRequest/sr-2' }],
      partOf: [{ reference: 'Procedure/workout-4' }],
      effectivePeriod: { start: '2026-01-05T18:00:00.000Z', end: '2026-01-05T18:00:40.000Z' },
      valueInteger: 4,
    })
    expect(wire.extension ?? []).toEqual([])
    expect(wire.component ?? []).toEqual([])
  })

  it('should write a set made in full but not clean as its reps, and beside them a `clean` component of false', () => {
    // Act
    const wire = Schema.encodeSync(WireExerciseSetObservation)(
      made(
        ExerciseSetObservation.make({
          observationId: 'obs-1',
          exerciseRequest: squatExerciseRequest,
          workoutProcedure: completedWorkoutAt({ exerciseRequest: squatExerciseRequest, index: 4 }),
          span: Option.none(),
          reps: 5,
          isClean: false,
        })
      )
    )

    // Assert
    expect(wire).toMatchObject({
      valueInteger: 5,
      component: [
        {
          code: { coding: [{ system: WildflowerCodeSystem.ExerciseForm, code: 'clean' }] },
          valueBoolean: false,
        },
      ],
    })
  })

  it('should read back every set it makes, with its `ServiceRequest` and its workout, through the wire', () => {
    fc.assert(
      fc.property(exerciseSetObservationInputArb, (input) => {
        const exerciseSetObservation = throughWire(
          WireExerciseSetObservation,
          made(ExerciseSetObservation.make(input))
        )
        expect({
          exerciseId: ExerciseConcept.idOf(
            ExerciseSetObservation.exerciseOf(exerciseSetObservation)
          ),
          procedureId: ExerciseSetObservation.procedureIdOf(exerciseSetObservation),
          start: DateTime.toEpochMillis(ExerciseSetObservation.startOf(exerciseSetObservation)),
          end: DateTime.toEpochMillis(ExerciseSetObservation.endOf(exerciseSetObservation)),
          reps: ExerciseSetObservation.repsOf(exerciseSetObservation),
          isClean: ExerciseSetObservation.isClean(exerciseSetObservation),
          serviceRequestId: ExerciseSetObservation.serviceRequestIdOf(exerciseSetObservation),
        }).toEqual({
          exerciseId: ExerciseConcept.idOf(ExerciseRequest.exerciseOf(input.exerciseRequest)),
          procedureId: input.workoutProcedure.id,
          ...Option.getOrThrow(
            Option.map(input.span, ({ start, end }) => ({
              start: DateTime.toEpochMillis(start),
              end: DateTime.toEpochMillis(end),
            }))
          ),
          reps: input.reps,
          isClean: input.isClean,
          serviceRequestId: input.exerciseRequest.id,
        })
      }),
      { numRuns: WIRE_RUNS }
    )
  })

  it('should write nothing about the form of a clean set, and read a set that says nothing of its form as clean', () => {
    fc.assert(
      fc.property(exerciseSetObservationInputArb, (input) => {
        // Arrange
        const jsonOf = (exerciseSetObservation: ExerciseSetObservation.Type): unknown =>
          JSON.parse(
            JSON.stringify(Schema.encodeSync(WireExerciseSetObservation)(exerciseSetObservation))
          )
        const { component: _, ...wireSayingNothingOfForm } = Schema.encodeSync(
          WireExerciseSetObservation
        )(made(ExerciseSetObservation.make(input)))

        // Act
        const cleanSetWire = jsonOf(made(ExerciseSetObservation.make({ ...input, isClean: true })))
        const read = Schema.decodeUnknownSync(WireExerciseSetObservation)(wireSayingNothingOfForm)

        // Assert
        expect(cleanSetWire).toEqual(jsonOf(read))
        expect(cleanSetWire).toHaveProperty('component', [])
        expect(ExerciseSetObservation.isClean(read)).toBe(true)
        expect(ExerciseSetObservation.repsOf(read)).toBe(input.reps)
      }),
      { numRuns: WIRE_RUNS }
    )
  })

  it('should read whether a set was clean beside other components, and refuse two that say or one with no `valueBoolean`', () => {
    fc.assert(
      fc.property(exerciseSetObservationInputArb, fc.boolean(), (input, saysClean) => {
        // Arrange
        const decode = Schema.decodeEither(ExerciseSetObservation.Schema)
        const cleanSet = made(ExerciseSetObservation.make({ ...input, isClean: true }))
        const [notCleanComponent] = made(
          ExerciseSetObservation.make({ ...input, isClean: false })
        ).component
        if (notCleanComponent === undefined) throw new Error('A set not clean has a component')
        const aboutForm = { ...notCleanComponent, valueBoolean: saysClean }
        const aboutSomethingElse = { ...notCleanComponent, code: cleanSet.code }

        // Act
        const readBesideAnother = decode({
          ...cleanSet,
          component: [aboutSomethingElse, aboutForm],
        })
        const readTwo = decode({ ...cleanSet, component: [aboutForm, notCleanComponent] })
        const readWithNoValue = decode({
          ...cleanSet,
          component: [{ ...notCleanComponent, valueBoolean: null }],
        })

        // Assert
        expect(Either.map(readBesideAnother, ExerciseSetObservation.isClean)).toEqual(
          Either.right(saysClean)
        )
        expect(issuePathsOf(readTwo)).toEqual(['component'])
        expect(issuePathsOf(readWithNoValue)).toEqual(['component'])
      }),
      { numRuns: RUNS }
    )
  })

  it('should correct whether a set was clean alone, leaving its reps, its period and its other components', () => {
    fc.assert(
      fc.property(exerciseSetObservationInputArb, (input) => {
        // Arrange
        const recorded = made(ExerciseSetObservation.make(input))
        const [notCleanComponent] = made(
          ExerciseSetObservation.make({ ...input, isClean: false })
        ).component
        if (notCleanComponent === undefined) throw new Error('A set not clean has a component')
        const aboutSomethingElse = { ...notCleanComponent, code: recorded.code }
        const recordedWithAnother = made(
          Schema.decodeEither(ExerciseSetObservation.Schema)({
            ...recorded,
            component: [aboutSomethingElse, ...recorded.component],
          })
        )

        // Act
        const corrected = made(
          ExerciseSetObservation.correct(recordedWithAnother, {
            reps: ExerciseSetObservation.repsOf(recorded),
            period: ExerciseSetObservation.periodOf(recorded),
            isClean: !input.isClean,
          })
        )

        // Assert
        expect(ExerciseSetObservation.isClean(corrected)).toBe(!input.isClean)
        expect(corrected.status).toBe('corrected')
        expect(ExerciseSetObservation.repsOf(corrected)).toBe(input.reps)
        expect(ExerciseSetObservation.periodOf(corrected)).toEqual(
          ExerciseSetObservation.periodOf(recorded)
        )
        expect(corrected.component).toEqual(
          input.isClean ? [aboutSomethingElse, notCleanComponent] : [aboutSomethingElse]
        )
      }),
      { numRuns: RUNS }
    )
  })

  it('should store a set whose span is not known over the whole workout, once that has ended', () => {
    const untimedSetIn = (
      workoutProcedure: WorkoutProcedure.Type
    ): ReturnType<typeof ExerciseSetObservation.make> =>
      ExerciseSetObservation.make({
        observationId: 'obs-1',
        exerciseRequest: squatExerciseRequest,
        workoutProcedure,
        span: Option.none(),
        reps: 5,
        isClean: true,
      })
    const done = completedWorkoutAt({ exerciseRequest: squatExerciseRequest, index: 4 })
    const underWay = startedWorkoutAt({ exerciseRequest: squatExerciseRequest, index: 4 })

    const untimedSet = made(untimedSetIn(done))

    expect(Option.some(ExerciseSetObservation.endOf(untimedSet))).toEqual(
      WorkoutProcedure.endOf(done)
    )
    expect(ExerciseSetObservation.startOf(untimedSet)).toEqual(WorkoutProcedure.startOf(done))
    expect(issuePathsOf(untimedSetIn(underWay))).toEqual(['effectivePeriod.end'])
  })

  it('should refuse a retracted observation, and read any other status', () => {
    fc.assert(
      fc.property(
        exerciseSetObservationArb,
        Arbitrary.make(Observation.StatusSchema),
        (exerciseSetObservation, status) => {
          const read = Schema.decodeEither(ExerciseSetObservation.Schema)({
            ...exerciseSetObservation,
            status,
          })
          expect(issuePathsOf(read)).toEqual(
            Observation.RETRACTED_STATUSES.has(status) ? ['status'] : []
          )
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should refuse a period missing either end, or ending before it starts', () => {
    fc.assert(
      fc.property(
        exerciseSetObservationArb,
        fc.constantFrom(
          'none' as const,
          'startOnly' as const,
          'endOnly' as const,
          'backwards' as const
        ),
        (exerciseSetObservation, mutation) => {
          // Arrange
          const period = exerciseSetObservation.effectivePeriod
          const effectivePeriod = {
            none: null,
            startOnly: { ...period, end: null },
            endOnly: { ...period, start: null },
            backwards: { ...period, start: DateTime.addDuration(period.end, '1 millis') },
          }[mutation]

          // Act
          const paths = issuePathsOf(
            Schema.decodeEither(ExerciseSetObservation.Schema)({
              ...exerciseSetObservation,
              effectivePeriod,
            })
          )

          // Assert
          expect(paths.length).toBeGreaterThan(0)
          expect(paths.every((path) => path.startsWith('effectivePeriod'))).toBe(true)
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should refuse reps that are missing, negative or fractional', () => {
    fc.assert(
      fc.property(
        exerciseSetObservationArb,
        fc.constantFrom(null, -1, 2.5),
        (exerciseSetObservation, valueInteger) => {
          const read = Schema.decodeEither(ExerciseSetObservation.Schema)({
            ...exerciseSetObservation,
            valueInteger,
          })
          expect(issuePathsOf(read)).toEqual(['valueInteger'])
        }
      ),
      { numRuns: RUNS }
    )
  })

  it('should read the `ServiceRequest` beside references to other resources, and refuse none or two', () => {
    fc.assert(
      fc.property(exerciseSetObservationArb, (exerciseSetObservation) => {
        const decode = Schema.decodeEither(ExerciseSetObservation.Schema)
        const carePlan = IdentifierAndReference.referenceTo({
          resourceType: 'CarePlan',
          id: 'cp-1',
        })
        const other = IdentifierAndReference.referenceTo({
          resourceType: 'ServiceRequest',
          id: 'sr-9',
        })
        expect(
          Either.map(
            decode({
              ...exerciseSetObservation,
              basedOn: [carePlan, ...exerciseSetObservation.basedOn],
            }),
            ExerciseSetObservation.serviceRequestIdOf
          )
        ).toEqual(Either.right(ExerciseSetObservation.serviceRequestIdOf(exerciseSetObservation)))
        expect(issuePathsOf(decode({ ...exerciseSetObservation, basedOn: [carePlan] }))).toEqual([
          'basedOn',
        ])
        expect(
          issuePathsOf(
            decode({
              ...exerciseSetObservation,
              basedOn: [...exerciseSetObservation.basedOn, other],
            })
          )
        ).toEqual(['basedOn'])
      }),
      { numRuns: RUNS }
    )
  })

  it('should read the workout beside references to other resources, and refuse none or two', () => {
    fc.assert(
      fc.property(exerciseSetObservationArb, (exerciseSetObservation) => {
        const decode = Schema.decodeEither(ExerciseSetObservation.Schema)
        const imaging = IdentifierAndReference.referenceTo({
          resourceType: 'ImagingStudy',
          id: 'is-1',
        })
        const other = IdentifierAndReference.referenceTo({ resourceType: 'Procedure', id: 'p-9' })
        expect(
          Either.map(
            decode({
              ...exerciseSetObservation,
              partOf: [imaging, ...exerciseSetObservation.partOf],
            }),
            ExerciseSetObservation.procedureIdOf
          )
        ).toEqual(Either.right(ExerciseSetObservation.procedureIdOf(exerciseSetObservation)))
        expect(issuePathsOf(decode({ ...exerciseSetObservation, partOf: [imaging] }))).toEqual([
          'partOf',
        ])
        expect(
          issuePathsOf(
            decode({ ...exerciseSetObservation, partOf: [...exerciseSetObservation.partOf, other] })
          )
        ).toEqual(['partOf'])
      }),
      { numRuns: RUNS }
    )
  })

  it('should refuse an exercise coding with no display', () => {
    fc.assert(
      fc.property(exerciseSetObservationArb, (exerciseSetObservation) => {
        const decode = Schema.decodeEither(ExerciseSetObservation.Schema)
        const nameless = {
          ...exerciseSetObservation.code,
          coding: exerciseSetObservation.code.coding.map((coding) => ({
            ...coding,
            display: null,
          })),
        }
        expect(issuePathsOf(decode({ ...exerciseSetObservation, code: nameless }))).toEqual([
          'code.coding.0.display',
        ])
      }),
      { numRuns: RUNS }
    )
  })

  it('should refuse a foreign observation, naming every field it lacks', () => {
    fc.assert(
      fc.property(Arbitrary.make(CodeableConcept.Schema), (code) => {
        // Arrange
        const foreign = Schema.decodeUnknownSync(Observation.Schema)({
          resourceType: 'Observation',
          id: 'obs-9',
          status: 'final',
          code: Schema.encodeSync(CodeableConcept.Schema)(code),
        })

        // Act
        const paths = issuePathsOf(
          Schema.decodeEither(ExerciseSetObservation.Schema, { errors: 'all' })(foreign)
        )

        // Assert
        expect(paths).toEqual(expect.arrayContaining(['effectivePeriod', 'valueInteger']))
        expect(paths.some((path) => path.startsWith('code'))).toBe(true)
      }),
      { numRuns: RUNS }
    )
  })
})

describe('performedIn', () => {
  const workoutProcedure = completedWorkoutAt({ exerciseRequest: squatExerciseRequest, index: 4 })
  const workoutStart = WorkoutProcedure.startOf(workoutProcedure)
  const squatInWorkout = { workoutProcedure, serviceRequestId: squatExerciseRequest.id }

  /** A set against the squat's request in the workout, over `span`, `reps` its place in the order done. */
  const setDone = (set: {
    readonly observationId: string
    readonly span: Option.Option<ExerciseSetObservation.Span>
    readonly reps: number
  }): ExerciseSetObservation.Type =>
    made(
      ExerciseSetObservation.make({
        ...set,
        isClean: true,
        exerciseRequest: squatExerciseRequest,
        workoutProcedure,
      })
    )

  /** An id for the set at each index: in set order, as {@link ExerciseSetObservation.performedIn} is told by, or any. */
  const idsInOrderArb = fc.constant(Array.from({ length: 8 }, (_, setIndex) => `obs-0${setIndex}`))
  const anyIdsArb = fc.uniqueArray(fc.stringMatching(/^[A-Za-z0-9.-]{1,8}$/), {
    minLength: 8,
    maxLength: 8,
  })

  /**
   * Up to eight sets one after another within the workout, in the order done,
   * each timed or not, and the same ones in any order.
   */
  const setsDoneArb = (
    idsArb: fc.Arbitrary<readonly string[]>,
    isTimedArb: fc.Arbitrary<boolean>
  ): fc.Arbitrary<{
    readonly inOrderDone: readonly ExerciseSetObservation.Type[]
    readonly timed: readonly ExerciseSetObservation.Type[]
    readonly shuffled: readonly ExerciseSetObservation.Type[]
  }> =>
    fc
      .record({
        ids: idsArb,
        sets: fc.array(
          fc.record({
            isTimed: isTimedArb,
            restMillis: fc.nat({ max: WORKOUT_LENGTH_MS / 16 }),
            lengthMillis: fc.integer({ min: 1, max: WORKOUT_LENGTH_MS / 16 - 1 }),
          }),
          { maxLength: 8 }
        ),
      })
      .chain(({ ids, sets }) => {
        const spans = sets.reduce<readonly ExerciseSetObservation.Span[]>(
          (earlier, { restMillis, lengthMillis }) => {
            const start = DateTime.addDuration(
              earlier.at(-1)?.end ?? workoutStart,
              `${restMillis} millis`
            )
            const end = DateTime.addDuration(start, `${lengthMillis} millis`)
            return [...earlier, { start, end }]
          },
          []
        )
        const inOrderDone = sets.map(({ isTimed }, setIndex) =>
          setDone({
            observationId: ids[setIndex] ?? '',
            span: isTimed ? Option.fromNullable(spans[setIndex]) : Option.none(),
            reps: setIndex,
          })
        )
        return fc.record({
          inOrderDone: fc.constant(inOrderDone),
          timed: fc.constant(inOrderDone.filter((_, setIndex) => sets[setIndex]?.isTimed)),
          shuffled: fc.shuffledSubarray(inOrderDone, {
            minLength: inOrderDone.length,
            maxLength: inOrderDone.length,
          }),
        })
      })

  it('should give the sets in the order done, some timed and some not, when their ids sort in it', () => {
    fc.assert(
      fc.property(setsDoneArb(idsInOrderArb, fc.boolean()), ({ inOrderDone, shuffled }) => {
        expect(ExerciseSetObservation.performedIn(squatInWorkout, shuffled)).toEqual(inOrderDone)
      }),
      { numRuns: LIST_RUNS }
    )
  })

  it('should give the sets in the order done, all timed, whatever their ids', () => {
    fc.assert(
      fc.property(setsDoneArb(anyIdsArb, fc.constant(true)), ({ inOrderDone, shuffled }) => {
        expect(ExerciseSetObservation.performedIn(squatInWorkout, shuffled)).toEqual(inOrderDone)
      }),
      { numRuns: LIST_RUNS }
    )
  })

  it('should give the timed sets in the order done, and every set in one order, some timed and whatever their ids', () => {
    fc.assert(
      fc.property(setsDoneArb(anyIdsArb, fc.boolean()), ({ inOrderDone, timed, shuffled }) => {
        const performed = ExerciseSetObservation.performedIn(squatInWorkout, shuffled)

        expect(performed.filter((set) => timed.includes(set))).toEqual(timed)
        expect(performed).toHaveLength(inOrderDone.length)
        expect(ExerciseSetObservation.performedIn(squatInWorkout, inOrderDone)).toEqual(performed)
      }),
      { numRuns: LIST_RUNS }
    )
  })

  it('should put the sets without spans last where the ids of the others say nothing of the order', () => {
    const minuteFrom = (minutes: number): Option.Option<ExerciseSetObservation.Span> => {
      const start = DateTime.addDuration(workoutStart, `${minutes} minutes`)
      return Option.some({ start, end: DateTime.addDuration(start, '1 minutes') })
    }
    const first = setDone({ observationId: 'z', span: minuteFrom(1), reps: 1 })
    const second = setDone({ observationId: 'b', span: minuteFrom(5), reps: 2 })
    const untimed = setDone({ observationId: 'a', span: Option.none(), reps: 3 })

    expect(ExerciseSetObservation.performedIn(squatInWorkout, [untimed, second, first])).toEqual([
      first,
      second,
      untimed,
    ])
  })

  it('should leave out the sets of other workouts and of other requests', () => {
    const ofThisWorkout = setDone({ observationId: 'obs-1', span: Option.none(), reps: 5 })
    const ofAnotherWorkout = exerciseSetObservationAt({
      exerciseRequest: squatExerciseRequest,
      workoutProcedure: completedWorkoutAt({ exerciseRequest: squatExerciseRequest, index: 5 }),
      start: workoutStart,
      reps: 5,
    })
    const ofAnotherRequest = exerciseSetObservationAt({
      exerciseRequest: { ...squatExerciseRequest, id: 'sr-other' },
      workoutProcedure,
      start: workoutStart,
      reps: 5,
    })

    expect(
      ExerciseSetObservation.performedIn(squatInWorkout, [
        ofAnotherWorkout,
        ofThisWorkout,
        ofAnotherRequest,
      ])
    ).toEqual([ofThisWorkout])
  })
})
