import {
  type BundleDecodeError,
  fetchAllResourcePages,
  fetchObservationBasedOnOrPartOfPage,
  type ObservationBasedOnOrPartOfFirstPage,
  type ObservationResource,
  type ResourcePage,
  type ResourcePageCycleError,
  type ResourcePageRequestError,
  type SmartClient,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  Observation,
  type Procedure,
  type ServiceRequest,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  ExerciseRequest,
  ExerciseSetObservation,
  WorkoutProcedure,
} from '@wildflowerhealthio/strength-core'
import { Array as Arr, type Effect, Schema } from 'effect'

/**
 * Reading a lifter's record off the FHIR server: every page of each search,
 * each resource decoded into `strength-core`'s narrowed type, and every
 * resource that did not decode counted rather than dropped in silence. A
 * withdrawn resource (an `entered-in-error` workout, request or set) is left
 * out before decoding and is not counted.
 *
 * @packageDocumentation
 */

/** A failed read: a page request, a page that is not a bundle, or a `next` link that loops. */
type ReadFailure = ResourcePageRequestError | BundleDecodeError | ResourcePageCycleError

/** The resources a whole read decoded as the lifting type, and how many it could not. */
interface DecodedResources<A> {
  readonly resources: readonly A[]
  readonly unreadableCount: number
}

/**
 * Decode every resource of a whole read through a lifting `Schema`, counting
 * the page entries that did not decode as FHIR beside the resources the
 * schema refused.
 */
const decodeEvery = <A, I>(
  schema: Schema.Schema<A, I>,
  read: Omit<ResourcePage<I>, 'nextPageUrl'>
): DecodedResources<A> => {
  const decode = Schema.decodeEither(schema)
  const [refused, resources] = Arr.partitionMap(read.items, (item) => decode(item))
  return { resources, unreadableCount: refused.length + read.droppedEntryCount }
}

/**
 * The sets of a whole `Observation` read: retracted observations left out
 * before decoding — withdrawn, not unreadable — and the rest decoded as
 * {@link decodeEvery} decodes.
 */
const decodeExerciseSetObservations = (
  read: Omit<ResourcePage<ObservationResource>, 'nextPageUrl'>
): DecodedResources<ExerciseSetObservation.Type> =>
  decodeEvery(ExerciseSetObservation.Schema, {
    ...read,
    items: read.items.filter(
      (observation) => !Observation.RETRACTED_STATUSES.has(observation.status)
    ),
  })

/**
 * The `ExerciseRequest`s of a whole `ServiceRequest` read: those withdrawn
 * (`ExerciseRequest.WITHDRAWN_STATUS`) left out before decoding, as a
 * retracted set is, and the rest decoded as {@link decodeEvery} decodes.
 */
const decodeExerciseRequests = (
  read: Omit<ResourcePage<ServiceRequest.Type>, 'nextPageUrl'>
): DecodedResources<ExerciseRequest.Type> =>
  decodeEvery(ExerciseRequest.Schema, {
    ...read,
    items: read.items.filter(({ status }) => status !== ExerciseRequest.WITHDRAWN_STATUS),
  })

/**
 * The workouts of a whole `Procedure` read: those withdrawn
 * (`WorkoutProcedure.WITHDRAWN_STATUS`) left out before decoding, as a
 * retracted set is, and the rest decoded as {@link decodeEvery} decodes.
 */
const decodeWorkoutProcedures = (
  read: Omit<ResourcePage<Procedure.Type>, 'nextPageUrl'>
): DecodedResources<WorkoutProcedure.Type> =>
  decodeEvery(WorkoutProcedure.Schema, {
    ...read,
    items: read.items.filter(({ status }) => status !== WorkoutProcedure.WITHDRAWN_STATUS),
  })

/** Every page of the sets one first page names. */
const fetchEveryObservation = (
  first: ObservationBasedOnOrPartOfFirstPage
): Effect.Effect<
  Omit<ResourcePage<ObservationResource>, 'nextPageUrl'>,
  ReadFailure,
  SmartClient
> => fetchAllResourcePages(fetchObservationBasedOnOrPartOfPage, first)

/**
 * How many per-resource searches run at once: one per active
 * `ExerciseRequest` (a handful) or per completed workout (a history's worth).
 */
const SEARCH_CONCURRENCY = 4

export {
  decodeEvery,
  type DecodedResources,
  decodeExerciseRequests,
  decodeExerciseSetObservations,
  decodeWorkoutProcedures,
  fetchEveryObservation,
  type ReadFailure,
  SEARCH_CONCURRENCY,
}
