import {
  IdentifierAndReference,
  narrowFields,
  Period,
  type WithMandatoryId,
  withMandatoryId,
} from '@wildflowerhealthio/fhir-r4/data-types'
import { Observation } from '@wildflowerhealthio/fhir-r4/resources'
import {
  Array as Arr,
  type Brand,
  DateTime,
  type Either,
  Equivalence,
  Option,
  Order,
  type ParseResult,
  Predicate,
  Schema,
} from 'effect'

// Type-only: a set is made from its `ExerciseRequest` and its workout, but
// both modules read sets at runtime, so importing them back would be a cycle.
import type * as ExerciseRequest from '../exercise-request/exercise-request.ts'
import * as ExerciseConcept from '../exercise/exercise-concept.ts'
import { checkArrayHasOneMatchingElement } from '../internal/check-array-has-one-matching-element.ts'
import { guaranteed } from '../internal/guaranteed.ts'
import { narrowedFrom } from '../internal/narrowed-from.ts'
import type * as WorkoutProcedure from '../workout-procedure/workout-procedure.ts'

/** The `Observation.status`es of a set that happened: every status but the retracted ones. */
const PerformedStatusSchema = Schema.Literal(
  'registered',
  'preliminary',
  'final',
  'amended',
  'corrected',
  'unknown'
)

/** A decoded `Period` narrowed to a `start` and an `end` at or after it. */
const SpanSchema = narrowFields(Schema.typeSchema(Period.Schema), {
  start: Schema.DateTimeUtcFromSelf,
  end: Schema.DateTimeUtcFromSelf,
}).pipe(
  Schema.filter((span) => DateTime.greaterThanOrEqualTo(span.end, span.start), {
    message: () => 'expected the end at or after the start',
  })
)

/** What an (already decoded) reference to the set's `ServiceRequest` or `Procedure` must carry: its literal. */
const LiteralReferenceSchema = Schema.Struct({ reference: Schema.String })

/** Whether a reference names a resource of `resourceType`. */
const refersTo =
  (resourceType: string) =>
  (reference: IdentifierAndReference.ReferenceType): boolean =>
    Option.isSome(IdentifierAndReference.referencedIdOf(reference, resourceType))

/** `partOf` with exactly one reference to a `Procedure`: the workout something was done or measured in. */
const PartOfOneProcedureSchema = Schema.Array(
  Schema.typeSchema(IdentifierAndReference.ReferenceSchema)
).pipe(
  Schema.filter(
    checkArrayHasOneMatchingElement({
      matches: refersTo('Procedure'),
      schema: LiteralReferenceSchema,
      expected: 'reference to a Procedure',
    })
  )
)

/**
 * One set performed against an `ExerciseRequest` in a workout, as FHIR
 * records it: an `Observation` narrowed to an `id`, a status other than a
 * retracted one, the exercise as its `code`, the set's span as an
 * `effectivePeriod` with a start and an end at or after it, the reps
 * completed as a non-negative `valueInteger`, exactly one `basedOn`
 * reference to the `ServiceRequest` it was performed against, and exactly
 * one `partOf` reference to the workout `Procedure` it was performed in.
 *
 * @remarks
 * The load is not here: the `ExerciseRequest` a set is logged against holds
 * it. Whether a workout met that load is derived from the reps of its sets,
 * never stored. A retracted observation (fhir-r4's
 * `Observation.RETRACTED_STATUSES`) does not decode — the set never happened.
 */
interface Type
  extends
    Omit<Observation.Type, 'id' | 'status' | 'code' | 'effectivePeriod' | 'valueInteger'>,
    Brand.Brand<'ExerciseSetObservation'> {
  /** The id the observation is stored under. */
  readonly id: string
  /** Any status but `cancelled` or `entered-in-error`. */
  readonly status: typeof PerformedStatusSchema.Type
  /** The exercise performed. */
  readonly code: ExerciseConcept.Type
  /** When the set started and ended. */
  readonly effectivePeriod: typeof SpanSchema.Type
  /** Reps completed; a non-negative integer. */
  readonly valueInteger: number
}

/**
 * Decodes an `Observation` into a {@link Type} — fails, naming the field, on
 * anything the type narrows that is missing, repeated or malformed.
 */
const ExerciseSetObservationSchema: Schema.Schema<Type, Observation.Type> =
  narrowedFrom<Observation.Type>()(
    narrowFields(Schema.typeSchema(withMandatoryId(Observation.Schema)), {
      status: PerformedStatusSchema,
      code: Schema.typeSchema(ExerciseConcept.Schema),
      effectivePeriod: SpanSchema,
      valueInteger: Schema.NonNegativeInt,
      basedOn: Schema.Array(Schema.typeSchema(IdentifierAndReference.ReferenceSchema)).pipe(
        Schema.filter(
          checkArrayHasOneMatchingElement({
            matches: refersTo('ServiceRequest'),
            schema: LiteralReferenceSchema,
            expected: 'reference to a ServiceRequest',
          })
        )
      ),
      partOf: PartOfOneProcedureSchema,
    }).pipe(Schema.brand('ExerciseSetObservation'))
  )

/** When a set started and ended. */
interface Span {
  readonly start: DateTime.Utc
  readonly end: DateTime.Utc
}

/** Whether two spans start and end at the same instants. */
const spanEquivalence: Equivalence.Equivalence<Span> = Equivalence.struct({
  start: DateTime.Equivalence,
  end: DateTime.Equivalence,
})

/**
 * The `effectivePeriod` of a set in `workoutProcedure` whose own span isn't
 * known: the workout's, which the set was somewhere within. The one place
 * that says what such a set is stored with, and what {@link spanIn} tells one
 * by.
 */
const periodOfUntimedSetIn = ({
  performedPeriod: { start, end },
}: WorkoutProcedure.Type): Pick<WorkoutProcedure.Type['performedPeriod'], 'start' | 'end'> => ({
  start,
  end,
})

/** A decoded `Observation` with every optional slot empty, for a set to be spread onto. */
const emptyObservation: Observation.Type = Schema.decodeUnknownSync(Observation.Schema)({
  resourceType: 'Observation',
  status: 'final',
  code: {},
})

/**
 * One set performed against `exerciseRequest` in `workoutProcedure`:
 * `final`, in the `activity` category (as the Physical Activity IG files
 * exercise), the exercise and `subject` of `exerciseRequest`, `basedOn` its
 * `ServiceRequest`, `partOf` the workout's `Procedure`, the set's `span` as
 * `effectivePeriod`, or the whole workout's when it isn't known, and the
 * `reps` completed as `valueInteger`.
 *
 * @returns The observation, stored under `observationId` (the app mints it);
 *   or a `ParseError` when `span` ends before it starts, the workout of a set
 *   with none has not ended, or `reps` is not a non-negative integer
 */
const make = (exerciseSetObservation: {
  readonly observationId: string
  readonly exerciseRequest: ExerciseRequest.Type
  readonly workoutProcedure: WorkoutProcedure.Type
  readonly span: Option.Option<Span>
  readonly reps: number
}): Either.Either<Type, ParseResult.ParseError> =>
  Schema.decodeEither(ExerciseSetObservationSchema, { errors: 'all' })({
    ...emptyObservation,
    id: exerciseSetObservation.observationId,
    status: 'final',
    category: [Observation.ACTIVITY_CATEGORY],
    code: exerciseSetObservation.exerciseRequest.code,
    subject: exerciseSetObservation.exerciseRequest.subject,
    basedOn: [
      IdentifierAndReference.referenceTo({
        resourceType: 'ServiceRequest',
        id: exerciseSetObservation.exerciseRequest.id,
      }),
    ],
    partOf: [
      IdentifierAndReference.referenceTo({
        resourceType: 'Procedure',
        id: exerciseSetObservation.workoutProcedure.id,
      }),
    ],
    effectivePeriod: {
      id: null,
      extension: [],
      ...Option.getOrElse(exerciseSetObservation.span, () =>
        periodOfUntimedSetIn(exerciseSetObservation.workoutProcedure)
      ),
    },
    valueInteger: exerciseSetObservation.reps,
  })

/**
 * The set put right: `corrected`, with the reps now entered and `period` as
 * its `effectivePeriod`, otherwise as it was.
 *
 * @returns The corrected set; or a `ParseError` when `reps` is not a
 *   non-negative integer or `period` ends before it starts
 */
const correct = (
  exerciseSetObservation: Type,
  { reps, period }: { readonly reps: number; readonly period: Span }
): Either.Either<Type, ParseResult.ParseError> =>
  Schema.decodeEither(ExerciseSetObservationSchema, { errors: 'all' })({
    ...exerciseSetObservation,
    status: 'corrected',
    effectivePeriod: {
      ...exerciseSetObservation.effectivePeriod,
      start: period.start,
      end: period.end,
    },
    valueInteger: reps,
  })

/**
 * The set's `Observation` taken off the record: `entered-in-error` (one of
 * fhir-r4's `Observation.RETRACTED_STATUSES`), otherwise as it was. No longer
 * a set: a retracted `Observation` does not decode as one.
 */
const withdraw = (exerciseSetObservation: Type): WithMandatoryId<Observation.Type> => ({
  ...exerciseSetObservation,
  status: 'entered-in-error',
})

/** The exercise performed. */
const exerciseOf = (exerciseSetObservation: Type): ExerciseConcept.Type =>
  exerciseSetObservation.code

/** When the set started; the workout's start when its own isn't known ({@link make}). */
const startOf = (exerciseSetObservation: Type): DateTime.Utc =>
  exerciseSetObservation.effectivePeriod.start

/** When the set ended, not before {@link startOf}; the workout's end when its own isn't known. */
const endOf = (exerciseSetObservation: Type): DateTime.Utc =>
  exerciseSetObservation.effectivePeriod.end

/** The set's {@link startOf} to its {@link endOf}, whether its own span or the whole workout's. */
const periodOf = (exerciseSetObservation: Type): Span => ({
  start: startOf(exerciseSetObservation),
  end: endOf(exerciseSetObservation),
})

/** Reps completed; a non-negative integer. */
const repsOf = (exerciseSetObservation: Type): number => exerciseSetObservation.valueInteger

/** The id `references` names for its one `resourceType` — on a value whose schema checked there is one. */
const referencedIdAmong = (
  references: readonly IdentifierAndReference.ReferenceType[],
  resourceType: string
): string =>
  guaranteed(
    Arr.findFirst(references, (reference) =>
      IdentifierAndReference.referencedIdOf(reference, resourceType)
    )
  )

/** The id of the `ServiceRequest` the set was performed against: its one `basedOn`. */
const serviceRequestIdOf = (exerciseSetObservation: Type): string =>
  referencedIdAmong(exerciseSetObservation.basedOn, 'ServiceRequest')

/** The id of the `Procedure` a {@link PartOfOneProcedureSchema} names. */
const partOfProcedureIdOf = ({
  partOf,
}: {
  readonly partOf: typeof PartOfOneProcedureSchema.Type
}): string => referencedIdAmong(partOf, 'Procedure')

/** The id of the workout `Procedure` the set was performed in: its one `partOf`. */
const procedureIdOf = (exerciseSetObservation: Type): string =>
  partOfProcedureIdOf(exerciseSetObservation)

/**
 * The set's own span in `workoutProcedure`, the workout it was performed in;
 * `None` when it isn't known ({@link periodOfUntimedSetIn}).
 */
const spanIn = (
  workoutProcedure: WorkoutProcedure.Type,
  exerciseSetObservation: Type
): Option.Option<Span> => {
  const { start, end } = periodOfUntimedSetIn(workoutProcedure)
  const isOverWholeWorkout = (period: Span): boolean =>
    end !== null && spanEquivalence(period, { start, end })
  return Option.liftPredicate(Predicate.not(isOverWholeWorkout))(periodOf(exerciseSetObservation))
}

/** Whether the set has a span of its own in `workoutProcedure`. */
const isTimedIn = (
  workoutProcedure: WorkoutProcedure.Type,
  exerciseSetObservation: Type
): boolean => Option.isSome(spanIn(workoutProcedure, exerciseSetObservation))

const byId: Order.Order<Type> = Order.mapInput(
  Order.string,
  (exerciseSetObservation: Type) => exerciseSetObservation.id
)

/**
 * Earliest first by {@link endOf}, then {@link startOf}, then `id`. By the
 * end first, since that is what a watch takes from the press that enters the
 * set; the start is worked back from it.
 */
const byTime: Order.Order<Type> = Order.combineAll([
  Order.mapInput(DateTime.Order, endOf),
  Order.mapInput(DateTime.Order, startOf),
  byId,
])

/**
 * The sets performed against one `ServiceRequest` in one workout, in the
 * order they were done.
 *
 * @param performed - The workout, and the id of the `ServiceRequest`
 * @param exerciseSetObservations - The lifter's sets, in any order; those of
 *   other workouts and requests are passed over
 *
 * @remarks
 * A set with a span of its own is placed by it. One without says nothing of
 * when it was done but its `id`, which is minted to sort in set order
 * (`PlannedWorkout.IdToMint`). So, when the ids of the sets with spans sort as
 * their spans do, every set is in `id` order. When they don't, on a record
 * written by something that mints ids another way, the sets with spans come
 * first in the order of those, then the others by `id`: where among them they
 * were done is not on the record.
 */
const performedIn = (
  {
    workoutProcedure,
    serviceRequestId,
  }: { readonly workoutProcedure: WorkoutProcedure.Type; readonly serviceRequestId: string },
  exerciseSetObservations: readonly Type[]
): readonly Type[] => {
  const ownSetsById = Arr.sort(
    exerciseSetObservations.filter(
      (exerciseSetObservation) =>
        serviceRequestIdOf(exerciseSetObservation) === serviceRequestId &&
        procedureIdOf(exerciseSetObservation) === workoutProcedure.id
    ),
    byId
  )
  const [untimedSetsById, timedSetsById] = Arr.partition(ownSetsById, (exerciseSetObservation) =>
    isTimedIn(workoutProcedure, exerciseSetObservation)
  )
  const timedSetsByTime = Arr.sort(timedSetsById, byTime)
  const idsSortAsTimes = timedSetsByTime.every(
    (exerciseSetObservation, index) => exerciseSetObservation === timedSetsById[index]
  )
  return idsSortAsTimes ? ownSetsById : [...timedSetsByTime, ...untimedSetsById]
}

export {
  correct,
  endOf,
  ExerciseSetObservationSchema as Schema,
  exerciseOf,
  make,
  PartOfOneProcedureSchema,
  partOfProcedureIdOf,
  PerformedStatusSchema,
  performedIn,
  periodOf,
  procedureIdOf,
  repsOf,
  serviceRequestIdOf,
  spanEquivalence,
  spanIn,
  SpanSchema,
  startOf,
  withdraw,
}
export type { Span, Type }
