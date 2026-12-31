import {
  Annotation,
  CodeableConcept,
  Coding,
  IdentifierAndReference,
  narrowFields,
  SampledData,
  WildflowerCodeSystem,
  type WithMandatoryId,
  withMandatoryId,
} from '@wildflowerhealthio/fhir-r4/data-types'
import { Observation } from '@wildflowerhealthio/fhir-r4/resources'
import {
  Array as Arr,
  type Brand,
  type DateTime,
  Duration,
  type Either,
  Match,
  Option,
  type ParseResult,
  Schema,
} from 'effect'

import * as ExerciseSetObservation from '../exercise-set-observation/exercise-set-observation.ts'
import * as ExerciseConcept from '../exercise/exercise-concept.ts'
import type * as HeartRateTrace from '../heart-rate-trace/heart-rate-trace.ts'
import { guaranteed } from '../internal/guaranteed.ts'
import { narrowedFrom } from '../internal/narrowed-from.ts'
import type * as WorkoutProcedure from '../workout-procedure/workout-procedure.ts'

const LOINC_SYSTEM = 'http://loinc.org'
/** LOINC's system as a decoded `Coding.system`, a `URL`, writes it: with a slash. */
const LOINC_HREF = new URL(LOINC_SYSTEM).href
const HEART_RATE_CODE = '8867-4'

const UCUM_SYSTEM = 'http://unitsofmeasure.org'
const PER_MINUTE = '/min'

/** What a `SampledData` holds in place of a sample there is none of. */
const NO_SAMPLE = 'E'

const VITAL_SIGNS_CATEGORY: CodeableConcept.Type = CodeableConcept.make({
  system: Observation.CATEGORY_SYSTEM,
  code: 'vital-signs',
  display: 'Vital Signs',
  text: null,
})

/** What the lifter was doing while their heart rate was measured. */
type During =
  /** A set of `exercise`. */
  | { readonly kind: 'set'; readonly exercise: ExerciseConcept.Type }
  /** The rest just after a set of `previousExercise`, whatever came next. */
  | { readonly kind: 'rest'; readonly previousExercise: ExerciseConcept.Type }
  /** A warm-up before the lifter's first set of `exercise`: nothing in it is counted. */
  | { readonly kind: 'warm-up'; readonly exercise: ExerciseConcept.Type }
  /** The rest between a warm-up for `exercise` and the first set of it. */
  | { readonly kind: 'rest-after-warm-up'; readonly exercise: ExerciseConcept.Type }

/** `data` as FHIR writes one dimension of samples: decimals and `E`, `U` or `L`, one space between. */
const SampledTextSchema = Schema.String.pipe(
  Schema.pattern(/^(?:-?\d+(?:\.\d+)?|[EUL])(?: (?:-?\d+(?:\.\d+)?|[EUL]))*$/)
)

const SampledHeartRateSchema = narrowFields(Schema.typeSchema(SampledData.Schema), {
  period: Schema.Finite.pipe(Schema.positive()),
  dimensions: Schema.Literal(1),
  data: SampledTextSchema,
}).pipe(
  Schema.filter(({ origin }) => origin.code === PER_MINUTE && origin.value !== null, {
    message: () => 'expected an origin per minute',
  })
)

/**
 * A lifter's heart rate over one set of a workout, one rest between two, or
 * one warm-up before a lift, as FHIR records a sequence of readings: an
 * `Observation` of LOINC's heart rate whose value is a `SampledData`, `partOf`
 * the workout's `Procedure`.
 *
 * @remarks
 * It names no set. A set's `Observation` id is its place in the workout, and
 * a correction moves the sets after one left out up a place
 * (`SubmittedWorkout.correct`), so a link to it would come to name another
 * set. When it was measured says which set or rest it was, and that never
 * changes.
 *
 * Its one `component` is the exercise, as sets and `ExerciseRequest`s code it:
 * the one being done (LOINC's Exercise activity); over a rest, the one rested
 * from (`rest-after`), since a recovery follows from what was just lifted; and
 * over a warm-up, the one warmed up for (`warm-up-for`). The rest between a
 * warm-up and the first set is `rest-after` the exercise warmed up for, and
 * only its `note` says it follows the warm-up. The `code` is a heart rate's
 * alone, so a viewer draws it with every other. The sentence for a person is
 * its `note`.
 *
 * It is not `basedOn` the exercise's `ServiceRequest` either: nobody asked for
 * it, and what is based on that is a set.
 */
interface Type
  extends
    Omit<Observation.Type, 'id' | 'status' | 'effectivePeriod' | 'valueSampledData'>,
    Brand.Brand<'HeartRateObservation'> {
  /** The id the observation is stored under. */
  readonly id: string
  /** Any status but `cancelled` or `entered-in-error`. */
  readonly status: typeof ExerciseSetObservation.PerformedStatusSchema.Type
  /** From the first sample to the end of the set or the rest. */
  readonly effectivePeriod: typeof ExerciseSetObservation.SpanSchema.Type
  readonly valueSampledData: typeof SampledHeartRateSchema.Type
}

/** Whether `observation` is of a heart rate, whoever wrote it: never a set, though it be `partOf` a workout. */
const isOfHeartRate = (observation: Pick<Observation.Type, 'code'>): boolean =>
  observation.code.coding
    .filter(Coding.isInSystem(LOINC_HREF))
    .some(({ code }) => code === HEART_RATE_CODE)

/** Decodes an `Observation` into a {@link Type}; fails on one that is not a sequence of heart rates measured in a workout. */
const HeartRateObservationSchema: Schema.Schema<Type, Observation.Type> =
  narrowedFrom<Observation.Type>()(
    narrowFields(Schema.typeSchema(withMandatoryId(Observation.Schema)), {
      status: ExerciseSetObservation.PerformedStatusSchema,
      effectivePeriod: ExerciseSetObservation.SpanSchema,
      valueSampledData: SampledHeartRateSchema,
      partOf: ExerciseSetObservation.PartOfOneProcedureSchema,
    }).pipe(
      Schema.filter(isOfHeartRate, { message: () => 'expected a heart rate' }),
      Schema.brand('HeartRateObservation')
    )
  )

/** What the lifter was doing, for a person reading the record. */
const textOf = (during: During): string =>
  Match.value(during).pipe(
    Match.when(
      { kind: 'set' },
      ({ exercise }) => `During a set of ${ExerciseConcept.nameOf(exercise)}`
    ),
    Match.when(
      { kind: 'rest' },
      ({ previousExercise }) => `Resting after a set of ${ExerciseConcept.nameOf(previousExercise)}`
    ),
    Match.when(
      { kind: 'warm-up' },
      ({ exercise }) => `Warming up for ${ExerciseConcept.nameOf(exercise)}`
    ),
    Match.when(
      { kind: 'rest-after-warm-up' },
      ({ exercise }) => `Resting after warming up for ${ExerciseConcept.nameOf(exercise)}`
    ),
    Match.exhaustive
  )

/** LOINC's Exercise activity: the exercise being done. */
const DURING_EXERCISE: CodeableConcept.Type = CodeableConcept.make({
  system: LOINC_SYSTEM,
  code: '73985-4',
  display: 'Exercise activity',
  text: 'Exercise activity',
})

const REST_AFTER_CODE = 'rest-after'

/** The exercise being rested from. */
const REST_AFTER_EXERCISE: CodeableConcept.Type = CodeableConcept.make({
  system: WildflowerCodeSystem.ExerciseRelation,
  code: REST_AFTER_CODE,
  display: 'Rest after exercise',
  text: 'Rest after exercise',
})

const WARM_UP_FOR_CODE = 'warm-up-for'

/** The exercise being warmed up for. */
const WARM_UP_FOR_EXERCISE: CodeableConcept.Type = CodeableConcept.make({
  system: WildflowerCodeSystem.ExerciseRelation,
  code: WARM_UP_FOR_CODE,
  display: 'Warm-up for exercise',
  text: 'Warm-up for exercise',
})

/** The exercise, coded, under what the lifter was doing about it. */
const componentOf = (during: During): Observation.Type['component'][number] => {
  const { code, exercise } = Match.value(during).pipe(
    Match.when({ kind: 'set' }, (set) => ({ code: DURING_EXERCISE, exercise: set.exercise })),
    Match.when({ kind: 'rest' }, ({ previousExercise }) => ({
      code: REST_AFTER_EXERCISE,
      exercise: previousExercise,
    })),
    Match.when({ kind: 'warm-up' }, (warmUp) => ({
      code: WARM_UP_FOR_EXERCISE,
      exercise: warmUp.exercise,
    })),
    Match.when({ kind: 'rest-after-warm-up' }, (restAfterWarmUp) => ({
      code: REST_AFTER_EXERCISE,
      exercise: restAfterWarmUp.exercise,
    })),
    Match.exhaustive
  )
  return { ...emptyComponent, code, valueCodeableConcept: exercise }
}

/** A decoded `Observation` with every optional slot empty, for a heart rate to be spread onto. */
const emptyObservation: Observation.Type = Schema.decodeUnknownSync(Observation.Schema)({
  resourceType: 'Observation',
  status: 'final',
  code: {},
})

const emptyComponent: Observation.Type['component'][number] = guaranteed(
  Arr.head(
    Schema.decodeUnknownSync(Observation.Schema)({
      resourceType: 'Observation',
      status: 'final',
      code: {},
      component: [{ code: {} }],
    }).component
  )
)

const sampledDataOf = ({ period, samples }: HeartRateTrace.Type): typeof SampledData.Schema.Type =>
  Schema.decodeSync(SampledData.Schema)({
    origin: { value: 0, unit: 'beats/minute', system: UCUM_SYSTEM, code: PER_MINUTE },
    period: Duration.toMillis(period),
    dimensions: 1,
    data: samples.map(Option.match({ onNone: () => NO_SAMPLE, onSome: String })).join(' '),
  })

/**
 * The heart rate `trace` measured over one set, rest or warm-up of
 * `workoutProcedure` that ended at `end`: `final`, a vital sign as FHIR Sync for Pebble files the
 * watch's, of the workout's subject.
 *
 * @returns The observation, stored under `observationId`; or a `ParseError`
 *   when `trace` has no sample or starts after `end`
 */
const make = ({
  observationId,
  workoutProcedure,
  during,
  trace,
  end,
}: {
  readonly observationId: string
  readonly workoutProcedure: WorkoutProcedure.Type
  readonly during: During
  readonly trace: HeartRateTrace.Type
  readonly end: DateTime.Utc
}): Either.Either<Type, ParseResult.ParseError> =>
  Schema.decodeEither(HeartRateObservationSchema, { errors: 'all' })({
    ...emptyObservation,
    id: observationId,
    status: 'final',
    category: [VITAL_SIGNS_CATEGORY],
    code: CodeableConcept.make({
      system: LOINC_SYSTEM,
      code: HEART_RATE_CODE,
      display: 'Heart rate',
      text: 'Heart rate',
    }),
    component: [componentOf(during)],
    note: [Schema.decodeSync(Annotation.Schema)({ text: textOf(during) })],
    subject: workoutProcedure.subject,
    partOf: [
      IdentifierAndReference.referenceTo({ resourceType: 'Procedure', id: workoutProcedure.id }),
    ],
    effectivePeriod: { id: null, extension: [], start: trace.start, end },
    valueSampledData: sampledDataOf(trace),
  })

/** The observation taken off the record: `entered-in-error`, otherwise as it was. */
const withdraw = (heartRateObservation: Type): WithMandatoryId<Observation.Type> => ({
  ...heartRateObservation,
  status: 'entered-in-error',
})

/** The id of the workout `Procedure` it was measured in: its one `partOf`. */
const procedureIdOf = (heartRateObservation: Type): string =>
  ExerciseSetObservation.partOfProcedureIdOf(heartRateObservation)

/** Whether a component of it relates it to its exercise by `relationCode`, in `WildflowerCodeSystem.ExerciseRelation`. */
const hasExerciseRelation =
  (relationCode: string) =>
  ({ component }: Type): boolean =>
    component.some(({ code }) =>
      code.coding
        .filter(Coding.isInSystem(new URL(WildflowerCodeSystem.ExerciseRelation).href))
        .some((coding) => coding.code === relationCode)
    )

/** Whether it was measured over a rest, after a set or a warm-up. */
const isOverRest: (heartRateObservation: Type) => boolean = hasExerciseRelation(REST_AFTER_CODE)

/** Whether it was measured over a warm-up. */
const isOverWarmUp: (heartRateObservation: Type) => boolean = hasExerciseRelation(WARM_UP_FOR_CODE)

const isExerciseConcept = Schema.is(Schema.typeSchema(ExerciseConcept.Schema))

/** Whether its component names `exercise` (`ExerciseConcept.idOf`), whatever it relates it by. */
const isOfExercise =
  (exercise: ExerciseConcept.Type) =>
  ({ component }: Type): boolean =>
    component.some(
      ({ valueCodeableConcept }) =>
        isExerciseConcept(valueCodeableConcept) &&
        ExerciseConcept.idOf(valueCodeableConcept) === ExerciseConcept.idOf(exercise)
    )

/** What was measured: {@link make}'s trace. */
const traceOf = ({ effectivePeriod, valueSampledData }: Type): HeartRateTrace.Type => ({
  start: effectivePeriod.start,
  period: Duration.millis(valueSampledData.period),
  samples: valueSampledData.data
    .split(' ')
    .map((sample) =>
      Option.map(
        Option.liftPredicate(Number(sample), Number.isFinite),
        (scaled) => (valueSampledData.origin.value ?? 0) + scaled * (valueSampledData.factor ?? 1)
      )
    ),
})

export {
  HeartRateObservationSchema as Schema,
  isOfExercise,
  isOfHeartRate,
  isOverRest,
  isOverWarmUp,
  make,
  procedureIdOf,
  traceOf,
  withdraw,
}
export type { During, Type }
