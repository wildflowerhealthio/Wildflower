import {
  CodeableConcept,
  IdentifierAndReference,
  narrowFields,
  withMandatoryId,
} from '@wildflowerhealthio/fhir-r4/data-types'
import { ServiceRequest } from '@wildflowerhealthio/fhir-r4/resources'
import {
  Array as Arr,
  BigDecimal,
  type Brand,
  Data,
  DateTime,
  Either,
  Option,
  type ParseResult,
  pipe,
  Record as EffectRecord,
  Schema,
} from 'effect'

import {
  countExerciseParameterAmong,
  countExerciseParameterConcept,
  loadExerciseParameterAmong,
  loadExerciseParameterConcept,
  checkArrayHasOneExerciseParameter,
  isExerciseParameterConcept,
} from '../exercise-parameter/exercise-parameter-concept.ts'
import * as ExerciseParameter from '../exercise-parameter/exercise-parameter.ts'
import * as ExerciseSetObservation from '../exercise-set-observation/exercise-set-observation.ts'
import * as ExerciseConcept from '../exercise/exercise-concept.ts'
import { filterArrayWithEveryCheck } from '../internal/filter-array-with-every-check.ts'
import { narrowedFrom } from '../internal/narrowed-from.ts'
import * as Load from '../load/load.ts'
import * as StrengthFeature from '../strength-feature/strength-feature.ts'
import * as TrainingPlanDefinition from '../training-plan-definition/training-plan-definition.ts'
import * as WorkoutProcedure from '../workout-procedure/workout-procedure.ts'

/**
 * What a lifter is to do at one exercise until it moves, as FHIR orders it: a
 * `ServiceRequest` whose service is an exercise, narrowed to an `id`, an
 * {@link ExerciseConcept.Type} as its `code`, exactly one
 * `instantiatesCanonical` — the url of the training plan definition it
 * follows — and exactly one
 * `load`, one `sets` and one `reps` `orderDetail`, each carrying its value in
 * range: lift the load for sets × reps.
 *
 * @remarks
 * Each one is one load: a met workout closes it (`completed`) and issues the
 * next one heavier, a deload closes it (`revoked`) and issues the next one
 * lighter, a load changed by hand closes it (`revoked`) and issues the next
 * one at that load, and a change of program revokes every one it does not
 * keep ({@link changeTrainingPlanDefinition}). It carries no rule:
 * how its load moves is the training plan definition's, on its exercise
 * (definition) for the same exercise. Its `status` is not narrowed — the app
 * searches `status=active`. Other order details ride along untouched.
 */
interface Type
  extends
    Omit<ServiceRequest.Type, 'id' | 'code' | 'instantiatesCanonical'>,
    Brand.Brand<'ExerciseRequest'> {
  /** The id the `ServiceRequest` is stored under. */
  readonly id: string
  /** The exercise the `ServiceRequest` asks for. */
  readonly code: ExerciseConcept.Type
  /** The canonical url of the training plan definition the `ServiceRequest` follows; see {@link trainingPlanDefinitionUrlOf}. */
  readonly instantiatesCanonical: readonly [string]
}

/**
 * Decodes a `ServiceRequest` into a {@link Type} — fails, naming the field, on
 * no `id`, no single training plan definition url, no exercise `code`, or a
 * `load`, `sets` or `reps` order detail missing, repeated, malformed or out of
 * range.
 */
const ExerciseRequestSchema: Schema.Schema<Type, ServiceRequest.Type> =
  narrowedFrom<ServiceRequest.Type>()(
    narrowFields(Schema.typeSchema(withMandatoryId(ServiceRequest.Schema)), {
      code: Schema.typeSchema(ExerciseConcept.Schema),
      instantiatesCanonical: Schema.Tuple(Schema.String),
      orderDetail: Schema.Array(Schema.typeSchema(CodeableConcept.Schema)).pipe(
        filterArrayWithEveryCheck([
          checkArrayHasOneExerciseParameter(ExerciseParameter.Code.Load),
          checkArrayHasOneExerciseParameter(ExerciseParameter.Code.Sets),
          checkArrayHasOneExerciseParameter(ExerciseParameter.Code.Reps),
        ])
      ),
    }).pipe(Schema.brand('ExerciseRequest'))
  )

/**
 * `ExerciseRequest.make` was asked for an exercise the training plan
 * definition does not run — none of its days has an exercise (definition) for
 * it.
 */
class ExerciseNotInTrainingPlanDefinition extends Data.TaggedError(
  'ExerciseNotInTrainingPlanDefinition'
)<{
  /** The exercise asked for, by id. */
  readonly exerciseId: string
  /** The canonical url of the training plan definition it is not in. */
  readonly trainingPlanDefinitionUrl: string
}> {
  // Data.TaggedError leaves `.message` empty by default; name the exercise so
  // a logged or thrown refusal says what was wrong.
  override get message(): string {
    return `the training plan definition ${this.trainingPlanDefinitionUrl} does not run the exercise ${JSON.stringify(this.exerciseId)}`
  }
}

/** A decoded `ServiceRequest` with every optional slot empty, for an `ExerciseRequest` to be spread onto. */
const emptyServiceRequest: ServiceRequest.Type = Schema.decodeSync(ServiceRequest.Schema)({
  resourceType: 'ServiceRequest',
  status: 'active',
  intent: 'plan',
  subject: {},
})

/**
 * An exercise `ServiceRequest` holding these slots — `active`, intent `plan`,
 * priority `routine`, under the `strength-training` feature `category`, every
 * other slot empty — decoded, so what {@link make} and {@link progress} issue
 * is checked alike.
 */
const decodeServiceRequest = (
  slots: Pick<
    Type,
    'id' | 'subject' | 'code' | 'orderDetail' | 'replaces' | 'instantiatesCanonical' | 'authoredOn'
  >
): Either.Either<Type, ParseResult.ParseError> =>
  Schema.decodeEither(ExerciseRequestSchema, { errors: 'all' })({
    ...emptyServiceRequest,
    ...slots,
    status: 'active',
    intent: 'plan',
    priority: 'routine',
    category: [StrengthFeature.concept],
  })

/**
 * `ExerciseRequest.makeForEachExercise` was given no starting load for
 * exercises the training plan definition runs, listing every one of them.
 */
class ExerciseWithoutStartingLoad extends Data.TaggedError('ExerciseWithoutStartingLoad')<{
  /** The ids of every exercise the training plan definition runs that has no starting load. */
  readonly exerciseIds: Arr.NonEmptyReadonlyArray<string>
  /** The canonical url of the training plan definition. */
  readonly trainingPlanDefinitionUrl: string
}> {
  // Data.TaggedError leaves `.message` empty by default; name the exercises so
  // a logged or thrown refusal says what was wrong.
  override get message(): string {
    return `no starting load for the exercises ${this.exerciseIds.map((id) => JSON.stringify(id)).join(', ')} of the training plan definition ${this.trainingPlanDefinitionUrl}`
  }
}

/**
 * The first `ExerciseRequest` at `trainingPlanDefinitionExercise`, one of
 * `trainingPlanDefinition`'s, at `load`; or a `ParseError` when the load is in
 * another unit than the exercise's rule moves, or under its minimum load.
 */
const makeForTrainingPlanDefinitionExercise = ({
  serviceRequestId,
  subject,
  trainingPlanDefinition,
  trainingPlanDefinitionExercise,
  load,
  authoredOn,
}: {
  readonly serviceRequestId: string
  readonly subject: IdentifierAndReference.ReferenceType
  readonly trainingPlanDefinition: TrainingPlanDefinition.Type
  readonly trainingPlanDefinitionExercise: TrainingPlanDefinition.Exercise.Type
  readonly load: Load.Type
  readonly authoredOn: DateTime.Utc
}): Either.Either<Type, ParseResult.ParseError> =>
  pipe(
    Schema.validateEither(
      TrainingPlanDefinition.ProgressionRule.startingLoadSchema(
        TrainingPlanDefinition.Exercise.progressionRuleOf(trainingPlanDefinitionExercise)
      ),
      { errors: 'all' }
    )(load),
    Either.flatMap((startingLoad) =>
      decodeServiceRequest({
        id: serviceRequestId,
        subject,
        instantiatesCanonical: [trainingPlanDefinition.url],
        code: TrainingPlanDefinition.Exercise.exerciseConceptOf(trainingPlanDefinitionExercise),
        orderDetail: [
          loadExerciseParameterConcept(startingLoad),
          countExerciseParameterConcept({
            code: ExerciseParameter.Code.Sets,
            value: TrainingPlanDefinition.Exercise.setsOf(trainingPlanDefinitionExercise),
          }),
          countExerciseParameterConcept({
            code: ExerciseParameter.Code.Reps,
            value: TrainingPlanDefinition.Exercise.repsOf(trainingPlanDefinitionExercise),
          }),
        ],
        replaces: [],
        authoredOn: DateTime.formatIso(authoredOn),
      })
    )
  )

/**
 * The first `ExerciseRequest` at one exercise of a training plan definition:
 * `active`, intent `plan`, priority `routine`, filed under the
 * `strength-training` feature `category`, the exercise as its `code`, one
 * `orderDetail` per exercise parameter — `load` as a UCUM `valueQuantity`,
 * `sets` and `reps` as a `valueInteger`, each in the concept's
 * `ExerciseParameterValue` extension — instantiating the training plan
 * definition's url, `authoredOn` when it was issued. Its sets and reps are
 * the training plan definition's for the exercise. Made from the id the app
 * minted for the `ServiceRequest`, the lifter it is for as its `subject`, the
 * training plan definition and the exercise in it, the load to start at, and
 * when it was issued.
 *
 * @returns The new `ExerciseRequest`;
 *   {@link ExerciseNotInTrainingPlanDefinition} when the training plan
 *   definition does not run the exercise; or a `ParseError` when the load is
 *   in another unit than the exercise's rule moves, or under the rule's
 *   minimum load
 *
 * @remarks
 * This is how one lifter's starting load is set, and how one is re-made after
 * a training plan definition edit; {@link makeForEachExercise} starts a whole
 * training plan definition. Between workouts, {@link progress} issues the
 * next one.
 */
const make = ({
  exerciseId,
  ...exerciseRequest
}: {
  readonly serviceRequestId: string
  readonly subject: IdentifierAndReference.ReferenceType
  readonly trainingPlanDefinition: TrainingPlanDefinition.Type
  readonly exerciseId: string
  readonly load: Load.Type
  readonly authoredOn: DateTime.Utc
}): Either.Either<Type, ExerciseNotInTrainingPlanDefinition | ParseResult.ParseError> =>
  pipe(
    TrainingPlanDefinition.exerciseOf({
      trainingPlanDefinition: exerciseRequest.trainingPlanDefinition,
      exerciseId,
    }),
    Either.fromOption(
      () =>
        new ExerciseNotInTrainingPlanDefinition({
          exerciseId,
          trainingPlanDefinitionUrl: exerciseRequest.trainingPlanDefinition.url,
        })
    ),
    Either.flatMap((trainingPlanDefinitionExercise) =>
      makeForTrainingPlanDefinitionExercise({ ...exerciseRequest, trainingPlanDefinitionExercise })
    )
  )

/** Starting loads by exercise id, as `StrongLifts5x5.STARTING_LOADS` holds the template's. */
type StartingLoads = EffectRecord.ReadonlyRecord<string, Load.Type>

/**
 * A lifter starting a training plan definition: one `ExerciseRequest` per
 * exercise it runs ({@link TrainingPlanDefinition.exercisesOf}), in that
 * order, each made as {@link make} makes one at its starting load.
 *
 * @param start - The lifter as `subject`; the training plan definition;
 *   `startingLoads`, by exercise id (entries for exercises it does not run are
 *   passed over); `mintServiceRequestId`, the id the app mints for the
 *   `ServiceRequest` at an exercise, called once per exercise — return the
 *   same id for the same exercise on a retry so writing again overwrites
 *   rather than duplicates; and when they were issued
 * @returns The `ExerciseRequest`s; {@link ExerciseWithoutStartingLoad}
 *   listing every exercise with no starting load; or the `ParseError` of the
 *   first exercise whose starting load is in another unit than its rule
 *   moves, or under its minimum load
 *
 * @remarks
 * A form that sets each starting load shows each one's problem as it is
 * entered through `TrainingPlanDefinition.ProgressionRule.startingLoadSchema`.
 */
const makeForEachExercise = ({
  subject,
  trainingPlanDefinition,
  startingLoads,
  mintServiceRequestId,
  authoredOn,
}: {
  readonly subject: IdentifierAndReference.ReferenceType
  readonly trainingPlanDefinition: TrainingPlanDefinition.Type
  readonly startingLoads: StartingLoads
  readonly mintServiceRequestId: (exerciseId: string) => string
  readonly authoredOn: DateTime.Utc
}): Either.Either<readonly Type[], ExerciseWithoutStartingLoad | ParseResult.ParseError> => {
  const [exerciseIdsWithoutStartingLoad, startingTrainingPlanDefinitionExercises] =
    Arr.partitionMap(
      TrainingPlanDefinition.exercisesOf(trainingPlanDefinition),
      (trainingPlanDefinitionExercise) => {
        const exerciseId = TrainingPlanDefinition.Exercise.exerciseIdOf(
          trainingPlanDefinitionExercise
        )
        return Option.match(EffectRecord.get(startingLoads, exerciseId), {
          onNone: () => Either.left(exerciseId),
          onSome: (load) => Either.right({ exerciseId, trainingPlanDefinitionExercise, load }),
        })
      }
    )
  if (Arr.isNonEmptyReadonlyArray(exerciseIdsWithoutStartingLoad))
    return Either.left(
      new ExerciseWithoutStartingLoad({
        exerciseIds: exerciseIdsWithoutStartingLoad,
        trainingPlanDefinitionUrl: trainingPlanDefinition.url,
      })
    )
  return Either.all(
    startingTrainingPlanDefinitionExercises.map(
      ({ exerciseId, trainingPlanDefinitionExercise, load }) =>
        makeForTrainingPlanDefinitionExercise({
          serviceRequestId: mintServiceRequestId(exerciseId),
          subject,
          trainingPlanDefinition,
          trainingPlanDefinitionExercise,
          load,
          authoredOn,
        })
    )
  )
}

/**
 * What changing a lifter's training plan definition writes: the
 * `ExerciseRequest`s it closes and the ones it issues. An `ExerciseRequest`
 * the change keeps is in neither, and is not written.
 */
interface TrainingPlanDefinitionChange {
  /** The `ExerciseRequest`s that were active and are not kept, each now `revoked`. */
  readonly revokedExerciseRequests: readonly Type[]
  /** The new `ExerciseRequest`s, one per exercise of the training plan definition started that has none kept. */
  readonly startedExerciseRequests: readonly Type[]
}

/**
 * A lifter changing to `trainingPlanDefinition` at `startingLoads`: for each
 * exercise it runs, the first active one of `exerciseRequests` that already
 * asks for the work the start would ask for is kept as it is; every other
 * active one is closed as `revoked` ({@link close}); and each exercise with
 * none kept gets a new one, as {@link makeForEachExercise} makes it.
 *
 * @param change - The lifter's current `ExerciseRequest`s (those already
 *   closed are passed over), and the arguments of
 *   {@link makeForEachExercise} for the training plan definition started —
 *   mint ids no earlier `ServiceRequest` has, since the same exercise may run
 *   under both
 * @returns The `ServiceRequest`s to write; or the refusal of
 *   {@link makeForEachExercise}
 *
 * @remarks
 * A kept `ExerciseRequest` keeps the attempts at it, so its
 * {@link consecutiveFailures} carries on: only a lift whose name, load, sets
 * or reps the change moves starts again with none. Only an `ExerciseRequest` of
 * `trainingPlanDefinition` itself (its url) can be kept, so restarting the
 * training plan definition the lifter follows at the loads they are at writes
 * nothing, an edit of it made under its url keeps every lift it still asks the
 * same work of, and changing to another one revokes them all.
 */
const changeTrainingPlanDefinition = ({
  exerciseRequests,
  ...start
}: {
  readonly exerciseRequests: readonly Type[]
  readonly subject: IdentifierAndReference.ReferenceType
  readonly trainingPlanDefinition: TrainingPlanDefinition.Type
  readonly startingLoads: StartingLoads
  readonly mintServiceRequestId: (exerciseId: string) => string
  readonly authoredOn: DateTime.Utc
}): Either.Either<
  TrainingPlanDefinitionChange,
  ExerciseWithoutStartingLoad | ParseResult.ParseError
> =>
  Either.map(
    makeForEachExercise(start),
    (exerciseRequestsOfStart): TrainingPlanDefinitionChange => {
      const activeExerciseRequests = exerciseRequests.filter(
        (exerciseRequest) => exerciseRequest.status === 'active'
      )
      const [startedExerciseRequests, keptExerciseRequests] = Arr.partitionMap(
        exerciseRequestsOfStart,
        (exerciseRequestOfStart) =>
          Either.fromOption(
            Arr.findFirst(activeExerciseRequests, (activeExerciseRequest) =>
              asksForTheSameWork(activeExerciseRequest, exerciseRequestOfStart)
            ),
            () => exerciseRequestOfStart
          )
      )
      return {
        revokedExerciseRequests: activeExerciseRequests
          .filter((activeExerciseRequest) => !keptExerciseRequests.includes(activeExerciseRequest))
          .map((activeExerciseRequest) => close(activeExerciseRequest, 'revoked')),
        startedExerciseRequests,
      }
    }
  )

/** The exercise the `ServiceRequest` asks for. */
const exerciseOf = (exerciseRequest: Type): ExerciseConcept.Type => exerciseRequest.code

/** The load to lift, from the `load` order detail. */
const loadOf = (exerciseRequest: Type): Load.Type =>
  loadExerciseParameterAmong(exerciseRequest.orderDetail)

/** Sets to perform each workout, from the `sets` order detail; a positive integer. */
const setsOf = (exerciseRequest: Type): number =>
  countExerciseParameterAmong(exerciseRequest.orderDetail, ExerciseParameter.Code.Sets)

/** Reps per set, from the `reps` order detail; a positive integer. */
const repsOf = (exerciseRequest: Type): number =>
  countExerciseParameterAmong(exerciseRequest.orderDetail, ExerciseParameter.Code.Reps)

/** The canonical url of the training plan definition the `ServiceRequest` follows: its one `instantiatesCanonical`. */
const trainingPlanDefinitionUrlOf = (exerciseRequest: Type): string =>
  exerciseRequest.instantiatesCanonical[0]

/**
 * Oldest-authored first, one with no readable `authoredOn` before any other. A
 * stable sort: those authored at the same instant keep their order.
 */
const sortByAuthoredOn = (exerciseRequests: readonly Type[]): readonly Type[] =>
  Arr.sortWith(
    exerciseRequests,
    ({ authoredOn }) => Option.flatMap(Option.fromNullable(authoredOn), DateTime.make),
    Option.getOrder(DateTime.Order)
  )

/**
 * The url of the training plan definition the lifter follows: the one the
 * latest-authored of their active `ExerciseRequest`s instantiates, or `None`
 * when none is active.
 *
 * @param activeExerciseRequests - Every active one, of every training plan
 *   definition, in any order; of several authored at once, the last counts
 */
const currentTrainingPlanDefinitionUrlOf = (
  activeExerciseRequests: readonly Type[]
): Option.Option<string> =>
  Option.map(Arr.last(sortByAuthoredOn(activeExerciseRequests)), trainingPlanDefinitionUrlOf)

/**
 * The lifter's current load at each exercise, by exercise id: what a restart
 * suggests as each starting load. The training plan definition they follow
 * ({@link currentTrainingPlanDefinitionUrlOf}) decides: an active
 * `ExerciseRequest` of another one gives the load only of an exercise the
 * followed one has none at, as when only part of a change to it was stored.
 *
 * @param activeExerciseRequests - As {@link currentTrainingPlanDefinitionUrlOf}
 *   takes them; where one training plan definition has several at an
 *   exercise, the latest-authored counts
 */
const currentLoadsOf = (activeExerciseRequests: readonly Type[]): StartingLoads => {
  const followedUrl = currentTrainingPlanDefinitionUrlOf(activeExerciseRequests)
  const [otherExerciseRequests, followedExerciseRequests] = Arr.partition(
    activeExerciseRequests,
    (exerciseRequest) => Option.contains(followedUrl, trainingPlanDefinitionUrlOf(exerciseRequest))
  )
  // The later entry of an exercise wins, so the followed ones come last.
  return Object.fromEntries(
    [...sortByAuthoredOn(otherExerciseRequests), ...sortByAuthoredOn(followedExerciseRequests)].map(
      (exerciseRequest) => [
        ExerciseConcept.idOf(exerciseOf(exerciseRequest)),
        loadOf(exerciseRequest),
      ]
    )
  )
}

/**
 * Whether two `ExerciseRequest`s ask for the same work: one exercise under
 * one name, under one training plan definition, at one load for the same
 * sets × reps.
 *
 * @remarks
 * The name counts because a request's `code` is what every set logged
 * against it, and every request progressed from it, copies: a request kept
 * across a rename would carry the old name on.
 */
const asksForTheSameWork = (firstExerciseRequest: Type, laterExerciseRequest: Type): boolean =>
  trainingPlanDefinitionUrlOf(firstExerciseRequest) ===
    trainingPlanDefinitionUrlOf(laterExerciseRequest) &&
  ExerciseConcept.idOf(exerciseOf(firstExerciseRequest)) ===
    ExerciseConcept.idOf(exerciseOf(laterExerciseRequest)) &&
  ExerciseConcept.nameOf(exerciseOf(firstExerciseRequest)) ===
    ExerciseConcept.nameOf(exerciseOf(laterExerciseRequest)) &&
  Load.valueOf(loadOf(firstExerciseRequest)) === Load.valueOf(loadOf(laterExerciseRequest)) &&
  Load.unitOf(loadOf(firstExerciseRequest)) === Load.unitOf(loadOf(laterExerciseRequest)) &&
  setsOf(firstExerciseRequest) === setsOf(laterExerciseRequest) &&
  repsOf(firstExerciseRequest) === repsOf(laterExerciseRequest)

/** The `ServiceRequest.status`es that close an `ExerciseRequest`. */
type ClosingStatus = Extract<ServiceRequest.Type['status'], 'completed' | 'revoked'>

/**
 * An `ExerciseRequest` closed: `completed` when met, or `revoked` when
 * abandoned — on a deload, on a load changed by hand, and for every active
 * one a change of training plan definition does not keep.
 */
const close = (exerciseRequest: Type, status: ClosingStatus): Type => ({
  ...exerciseRequest,
  status,
})

/**
 * The `ServiceRequest.status` of an `ExerciseRequest` issued by mistake and
 * withdrawn ({@link withdraw}). A read leaves a `ServiceRequest` in it out
 * before decoding: withdrawn, not unreadable.
 */
const WITHDRAWN_STATUS = 'entered-in-error' satisfies ServiceRequest.Type['status']

/**
 * A closed `ExerciseRequest` made `active` again, otherwise as it was: what
 * taking back the workout that closed it does, so the attempts at it count
 * as they did before that workout.
 */
const reopen = (exerciseRequest: Type): Type => ({ ...exerciseRequest, status: 'active' })

/**
 * An `ExerciseRequest` that should never have been issued, `entered-in-error`
 * ({@link WITHDRAWN_STATUS}): the next one a workout issued, once that
 * workout is taken back or its decision is made again as a hold.
 */
const withdraw = (exerciseRequest: Type): Type => ({
  ...exerciseRequest,
  status: WITHDRAWN_STATUS,
})

/** The ids of the `ServiceRequest`s the `ExerciseRequest` `replaces`. */
const replacedServiceRequestIdsOf = (exerciseRequest: Type): readonly string[] =>
  Arr.filterMap(exerciseRequest.replaces, (reference) =>
    IdentifierAndReference.referencedIdOf(reference, 'ServiceRequest')
  )

/** The one `ExerciseRequest` among several at `exerciseId`; `None` when there are none or several. */
const forExercise = (
  exerciseRequests: readonly Type[],
  exerciseId: string
): Option.Option<Type> => {
  const matching = exerciseRequests.filter(
    (exerciseRequest) => ExerciseConcept.idOf(exerciseOf(exerciseRequest)) === exerciseId
  )
  return matching.length === 1 ? Arr.head(matching) : Option.none()
}

/**
 * One attempt at an `ExerciseRequest`'s load: a completed `WorkoutProcedure`
 * and the sets in it logged against that `ExerciseRequest`, in the order done —
 * what {@link isMetBy} judges.
 */
interface Attempt {
  /** The completed workout. */
  readonly workoutProcedure: WorkoutProcedure.Type
  /** The sets of the exercise performed in it, as `ExerciseSetObservation.performedIn` orders them. */
  readonly exerciseSetObservations: Arr.NonEmptyReadonlyArray<ExerciseSetObservation.Type>
}

/**
 * The attempts at an `ExerciseRequest`: each completed workout that carried it
 * out and has sets logged against it, earliest first by start, with those
 * sets.
 *
 * @param exerciseRequest - The one whose attempts to list
 * @param performed - The lifter's workouts and sets, in any order; workouts
 *   that did not carry it out, sets logged against another one, and workouts
 *   still in progress are passed over
 *
 * @remarks
 * A completed workout with no set logged against it (the lifter skipped the
 * exercise) is no attempt, so it counts neither way.
 */
const attemptsAt = (
  exerciseRequest: Type,
  performed: {
    readonly workoutProcedures: readonly WorkoutProcedure.Type[]
    readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
  }
): readonly Attempt[] =>
  WorkoutProcedure.completedByStart(performed.workoutProcedures)
    .filter((workoutProcedure) =>
      WorkoutProcedure.serviceRequestIdsOf(workoutProcedure).includes(exerciseRequest.id)
    )
    .flatMap((workoutProcedure) =>
      Arr.match(
        ExerciseSetObservation.performedIn(
          { workoutProcedure, serviceRequestId: exerciseRequest.id },
          performed.exerciseSetObservations
        ),
        {
          onEmpty: () => [],
          onNonEmpty: (exerciseSetObservations): readonly Attempt[] => [
            { workoutProcedure, exerciseSetObservations },
          ],
        }
      )
    )

/**
 * Whether a set logged against the `ExerciseRequest` fell short of it: one of
 * the first sets it asks for, with fewer than its reps.
 *
 * @param set - The set, and its place in the workout's attempt, from 0
 *
 * @remarks
 * Sets past the ones asked for are extra work and never fall short.
 */
const isShortSet = (
  exerciseRequest: Type,
  {
    exerciseSetObservation,
    setIndex,
  }: {
    readonly exerciseSetObservation: ExerciseSetObservation.Type
    readonly setIndex: number
  }
): boolean =>
  setIndex < setsOf(exerciseRequest) &&
  ExerciseSetObservation.repsOf(exerciseSetObservation) < repsOf(exerciseRequest)

/**
 * Whether a set logged against the `ExerciseRequest` failed it: one of the
 * first sets it asks for that fell short ({@link isShortSet}) or was not
 * clean (`ExerciseSetObservation.isClean`), whatever its reps.
 *
 * @param set - The set, and its place in the workout's attempt, from 0
 *
 * @remarks
 * A set made in full but not clean fails as one that fell short does: there
 * is no third outcome. Sets past the ones asked for are extra work and never
 * fail.
 */
const isFailedSet = (
  exerciseRequest: Type,
  set: {
    readonly exerciseSetObservation: ExerciseSetObservation.Type
    readonly setIndex: number
  }
): boolean =>
  set.setIndex < setsOf(exerciseRequest) &&
  (isShortSet(exerciseRequest, set) || !ExerciseSetObservation.isClean(set.exerciseSetObservation))

/**
 * Whether an attempt met the `ExerciseRequest`: at least its sets performed,
 * and none of them failed ({@link isFailedSet}).
 */
const isMetBy = (exerciseRequest: Type, attempt: Attempt): boolean =>
  attempt.exerciseSetObservations.length >= setsOf(exerciseRequest) &&
  !attempt.exerciseSetObservations.some((exerciseSetObservation, setIndex) =>
    isFailedSet(exerciseRequest, { exerciseSetObservation, setIndex })
  )

/**
 * What the attempts at an `ExerciseRequest` do to it: close it as met and
 * issue the next at the incremented load, keep it open, or close it as
 * abandoned and issue the next at the deloaded load.
 */
type Decision = 'increment' | 'hold' | 'deload'

/** The {@link Decision} {@link progress} made, and the `ServiceRequest`s it writes. */
interface Progress {
  /** Which way the load moved. */
  readonly decision: Decision
  /**
   * The current `ExerciseRequest`: `completed` after an increment, `revoked`
   * after a deload, unchanged on a hold.
   */
  readonly current: Type
  /**
   * The one issued in its place — at the new load, everything else
   * unchanged, `replaces` naming the current one; `None` on a hold.
   */
  readonly next: Option.Option<Type>
}

/**
 * How many of the most recent attempts at an `ExerciseRequest` failed in a
 * row — the count a deload waits on ("failure 2 of 3").
 *
 * @param exerciseRequest - The one the attempts were at
 * @param attempts - Its attempts, earliest first, as {@link attemptsAt} lists them
 * @returns The length of the trailing run of attempts that did not meet it
 *
 * @remarks
 * Every attempt counted is at its load: a new load is a new `ExerciseRequest`,
 * so no attempt at an earlier load can count against this one.
 */
const consecutiveFailures = (exerciseRequest: Type, attempts: readonly Attempt[]): number =>
  pipe(
    Arr.reverse(attempts),
    Arr.takeWhile((attempt) => !isMetBy(exerciseRequest, attempt))
  ).length

/**
 * `value` as an exact decimal, read as it is written: 0.1 is 0.1, not the
 * binary fraction nearest it, so load arithmetic never drifts by a float's
 * width.
 */
const decimalOf = (value: number): BigDecimal.BigDecimal => BigDecimal.unsafeFromNumber(value)

/** `load` rounded down to a multiple of `step`. */
const roundDownToStep = ({
  load,
  step,
}: {
  readonly load: BigDecimal.BigDecimal
  readonly step: BigDecimal.BigDecimal
}): BigDecimal.BigDecimal =>
  BigDecimal.multiply(BigDecimal.floor(BigDecimal.unsafeDivide(load, step)), step)

/** The load an increment lands on: the rule's increment heavier, added as exact decimals. */
const incrementedLoad = (
  progressionRule: TrainingPlanDefinition.ProgressionRule.Type,
  load: number
): number =>
  BigDecimal.unsafeToNumber(
    BigDecimal.sum(
      decimalOf(load),
      decimalOf(TrainingPlanDefinition.ProgressionRule.incrementOf(progressionRule))
    )
  )

/**
 * The load a deload lands on: cut by the deload fraction, rounded down to a
 * multiple of the load step, and raised back to the minimum load if it fell
 * below it — worked out as exact decimals.
 *
 * @remarks
 * Rounding down, not to nearest, so a deload never lands above the fraction it
 * promises.
 */
const deloadedLoad = (
  progressionRule: TrainingPlanDefinition.ProgressionRule.Type,
  load: number
): number =>
  BigDecimal.unsafeToNumber(
    BigDecimal.max(
      decimalOf(TrainingPlanDefinition.ProgressionRule.minimumLoadOf(progressionRule)),
      roundDownToStep({
        load: BigDecimal.multiply(
          decimalOf(load),
          BigDecimal.subtract(
            decimalOf(1),
            decimalOf(TrainingPlanDefinition.ProgressionRule.deloadFractionOf(progressionRule))
          )
        ),
        step: decimalOf(TrainingPlanDefinition.ProgressionRule.loadStepOf(progressionRule)),
      })
    )
  )

/**
 * The `ExerciseRequest` issued in place of `exerciseRequest`: at `load`,
 * everything else unchanged, `replaces` naming the one it succeeds.
 */
const makeNext = ({
  exerciseRequest,
  load,
  nextServiceRequestId,
  authoredOn,
}: {
  readonly exerciseRequest: Type
  readonly load: Load.Type
  readonly nextServiceRequestId: string
  readonly authoredOn: DateTime.Utc
}): Either.Either<Type, ParseResult.ParseError> =>
  decodeServiceRequest({
    id: nextServiceRequestId,
    subject: exerciseRequest.subject,
    instantiatesCanonical: exerciseRequest.instantiatesCanonical,
    code: exerciseOf(exerciseRequest),
    orderDetail: exerciseRequest.orderDetail.map((detail) =>
      isExerciseParameterConcept(ExerciseParameter.Code.Load)(detail)
        ? loadExerciseParameterConcept(load)
        : detail
    ),
    replaces: [
      IdentifierAndReference.referenceTo({
        resourceType: 'ServiceRequest',
        id: exerciseRequest.id,
      }),
    ],
    authoredOn: DateTime.formatIso(authoredOn),
  })

/**
 * Whether a deload by `progressionRule` would lower the load `exerciseRequest`
 * asks for; not when it is already at the rule's floor, where a deload holds
 * instead (see {@link progress}).
 */
const canDeload = (
  exerciseRequest: Type,
  progressionRule: TrainingPlanDefinition.ProgressionRule.Type
): boolean => {
  const value = Load.valueOf(loadOf(exerciseRequest))
  return deloadedLoad(progressionRule, value) < value
}

/** The status each moving decision closes the current `ExerciseRequest` with. */
const CLOSING_STATUS_OF: { readonly [Moved in Exclude<Decision, 'hold'>]: ClosingStatus } = {
  increment: 'completed',
  deload: 'revoked',
}

/**
 * One progression step for one `ExerciseRequest`: decide from its attempts
 * whether its load goes up, stays, or deloads, and write the
 * `ServiceRequest`s that apply the decision.
 *
 * @param step - The current `ExerciseRequest`; the training plan definition's
 *   rule for its exercise; the lifter's workouts and sets, in any order (see
 *   {@link attemptsAt}); the id the app minted for the next `ServiceRequest`,
 *   when one is issued; and when the step was taken, its `authoredOn`
 * @returns The decision, the current one closed as it says, and the next
 *   one; or a `ParseError` when the current load is in a unit the rule does
 *   not move
 *
 * @remarks
 * The rule, over the attempts {@link attemptsAt} lists:
 *
 * - **increment** — the most recent attempt met it (see
 *   {@link isMetBy}): it is closed as `completed`, and the next one is the
 *   rule's increment heavier.
 * - **deload** — otherwise, when {@link consecutiveFailures} has reached the
 *   rule's failures before a deload and the deloaded load (cut by the deload
 *   fraction, rounded down to a multiple of the load step, never below the
 *   minimum load) is lower than the current one: it is closed as `revoked`,
 *   and the next one is at the deloaded load.
 * - **hold** — otherwise: no attempt yet, too few failures, or a deload that
 *   would not lower a load already at its floor. Nothing is written.
 *
 * A workout still in progress is never judged. The next `ExerciseRequest`
 * has no attempts yet, so running the step on it holds until its own workouts say
 * otherwise.
 */
const progress = (step: {
  readonly exerciseRequest: Type
  readonly progressionRule: TrainingPlanDefinition.ProgressionRule.Type
  readonly workoutProcedures: readonly WorkoutProcedure.Type[]
  readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
  readonly nextServiceRequestId: string
  readonly authoredOn: DateTime.Utc
}): Either.Either<Progress, ParseResult.ParseError> => {
  const { exerciseRequest, progressionRule } = step
  return pipe(
    Schema.validateEither(
      TrainingPlanDefinition.ProgressionRule.movableLoadSchema(progressionRule)
    )(loadOf(exerciseRequest)),
    Either.flatMap((load) => {
      const attempts = attemptsAt(exerciseRequest, step)
      const value = Load.valueOf(load)
      const moved = pipe(
        Arr.last(attempts),
        Option.filter((latest) => isMetBy(exerciseRequest, latest)),
        Option.map(() => ({
          decision: 'increment' as const,
          value: incrementedLoad(progressionRule, value),
        })),
        Option.orElse(() =>
          pipe(
            Option.some(deloadedLoad(progressionRule, value)),
            Option.filter(
              (deloaded) =>
                deloaded < value &&
                consecutiveFailures(exerciseRequest, attempts) >=
                  TrainingPlanDefinition.ProgressionRule.failuresBeforeDeloadOf(progressionRule)
            ),
            Option.map((deloaded) => ({ decision: 'deload' as const, value: deloaded }))
          )
        )
      )
      return Option.match(moved, {
        onNone: (): Either.Either<Progress, ParseResult.ParseError> =>
          Either.right({ decision: 'hold', current: exerciseRequest, next: Option.none() }),
        onSome: ({ decision, value: nextValue }) =>
          pipe(
            Load.withValue(load, nextValue),
            Either.flatMap((nextLoad) =>
              makeNext({
                exerciseRequest,
                load: nextLoad,
                nextServiceRequestId: step.nextServiceRequestId,
                authoredOn: step.authoredOn,
              })
            ),
            Either.map((next): Progress => ({
              decision,
              current: close(exerciseRequest, CLOSING_STATUS_OF[decision]),
              next: Option.some(next),
            }))
          ),
      })
    })
  )
}

/** The `ServiceRequest`s {@link changeLoad} writes. */
interface LoadChange {
  /** The current `ExerciseRequest`, closed `revoked`. */
  readonly current: Type
  /**
   * The one issued in its place — at the new load, everything else
   * unchanged, `replaces` naming the current one.
   */
  readonly next: Type
}

/**
 * A lifter changing one exercise's load by hand, outside the rule's own
 * steps: the current `ExerciseRequest` is closed and the next one issued in
 * its place at `load`.
 *
 * @param change - The current `ExerciseRequest`, the active one at its
 *   exercise; the training plan definition's rule for the exercise; the load
 *   to work at from now on; the id the app minted for the next
 *   `ServiceRequest`; and when the change was made, its `authoredOn`
 * @returns The current one closed and the next one; or a `ParseError` when
 *   the load is in another unit than the rule moves, or under its minimum
 *   load
 *
 * @remarks
 * The load is checked as a starting load is
 * (`TrainingPlanDefinition.ProgressionRule.startingLoadSchema`), so it need
 * not be a multiple of the rule's load step: the lifter says what is on the
 * bar, and only a deload rounds to the step. The next `ExerciseRequest` has
 * no attempts yet, so its failures count from none — also when the load is
 * the one it already had. Earlier workouts keep reading against the closed
 * one they carried out.
 */
const changeLoad = (change: {
  readonly exerciseRequest: Type
  readonly progressionRule: TrainingPlanDefinition.ProgressionRule.Type
  readonly load: Load.Type
  readonly nextServiceRequestId: string
  readonly authoredOn: DateTime.Utc
}): Either.Either<LoadChange, ParseResult.ParseError> =>
  pipe(
    Schema.validateEither(
      TrainingPlanDefinition.ProgressionRule.startingLoadSchema(change.progressionRule),
      { errors: 'all' }
    )(change.load),
    Either.flatMap((load) =>
      makeNext({
        exerciseRequest: change.exerciseRequest,
        load,
        nextServiceRequestId: change.nextServiceRequestId,
        authoredOn: change.authoredOn,
      })
    ),
    Either.map((next): LoadChange => ({
      // `revoked`: the lifter stopped working at the load before meeting it — not
      // `completed`, which says it was met, nor `entered-in-error`, which voids
      // a request workouts may already have carried out.
      current: close(change.exerciseRequest, 'revoked'),
      next,
    }))
  )

export {
  asksForTheSameWork,
  attemptsAt,
  canDeload,
  changeLoad,
  changeTrainingPlanDefinition,
  close,
  consecutiveFailures,
  currentLoadsOf,
  currentTrainingPlanDefinitionUrlOf,
  ExerciseRequestSchema as Schema,
  ExerciseNotInTrainingPlanDefinition,
  ExerciseWithoutStartingLoad,
  exerciseOf,
  forExercise,
  isFailedSet,
  isMetBy,
  isShortSet,
  loadOf,
  make,
  makeForEachExercise,
  trainingPlanDefinitionUrlOf,
  progress,
  reopen,
  replacedServiceRequestIdsOf,
  repsOf,
  setsOf,
  withdraw,
  WITHDRAWN_STATUS,
}
export type {
  Attempt,
  ClosingStatus,
  Decision,
  LoadChange,
  Progress,
  StartingLoads,
  TrainingPlanDefinitionChange,
  Type,
}
