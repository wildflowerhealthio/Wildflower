import {
  Derivation,
  DerivationPlan,
  type DerivedObservation,
} from '@wildflowerhealthio/derivation-core'
import {
  type BundleDecodeError,
  fetchAllResourcePages,
  fetchResourcePage,
  type PagedResourceRead,
  RESOURCE_PAGE_SIZE,
  type ResourcePage,
  type ResourcePageCycleError,
  type ResourcePageRequestError,
  type SmartClient,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  type FhirResourceWithId,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Effect, Either, Option, Schema } from 'effect'

/** A failed read: a page request, a page that is not a bundle, or a `next` link that loops. */
type ReadFailure = ResourcePageRequestError | BundleDecodeError | ResourcePageCycleError

/**
 * What every page of a rule's searches found, as the rule reads it: each
 * resource decoded or left out with the decode's reason, and the entries
 * that were no FHIR resource at all.
 */
interface EveryPageRead<A> extends Derivation.Read<A> {
  /** Entries the server sent that did not decode as a stored FHIR resource, so are in neither list. */
  readonly undecodedEntryCount: number
}

/** What the search for a rule's stored values found, read. */
interface StoredRead extends EveryPageRead<DerivedObservation.Stored> {
  /**
   * The ids of the undecoded entries that still name themselves an
   * Observation with an id: the one test of whether such an entry could be a
   * value, since Generate writes each value at its own id. The undecoded
   * entries this leaves out name no such id, so could be any value.
   */
  readonly undecodedObservationIds: ReadonlyArray<string>
}

/** What the rule's source searches found, read. */
interface SourcesRead extends EveryPageRead<FhirResourceWithId> {
  /**
   * Every resource the searches found, before the rule picked what it reads:
   * also those in neither list, as a source the rule no longer reads (a
   * retracted span) or another patient's. A page tells by it a resource the
   * server still holds from one the searches did not find.
   */
  readonly found: ReadonlyArray<FhirResourceWithId>
}

/**
 * One rule's reading of one patient's record: the plan, and what it was made
 * from as it was read.
 */
interface DerivationRead {
  readonly plan: DerivationPlan.Type
  /** What the rule's source searches found. */
  readonly sources: SourcesRead
  /** What the search for its stored values found. */
  readonly stored: StoredRead
}

/** `query` as a paged search whose entries decode through `schema`, a page pinned at {@link RESOURCE_PAGE_SIZE}. */
const pagedReadOf = <A, I>(
  schema: Schema.Schema<A, I>,
  query: Derivation.Query
): PagedResourceRead<A, I, Derivation.Query> => ({
  resourceType: query.resourceType,
  schema,
  firstPageQuery: ({ parameters }) =>
    new URLSearchParams({ ...parameters, _count: String(RESOURCE_PAGE_SIZE) }).toString(),
})

/** Every page of what `query` finds, each entry through `schema`; a failed page fails the whole read. */
const fetchEveryPage = <A, I>(
  schema: Schema.Schema<A, I>,
  query: Derivation.Query
): Effect.Effect<Omit<ResourcePage<A>, 'nextPageUrl'>, ReadFailure, SmartClient> =>
  fetchAllResourcePages((cursor) => fetchResourcePage(pagedReadOf(schema, query), cursor), query)

/** Only what names an entry as an Observation: enough to match it to a value by id when it decodes no further. */
const LooseObservationIdentity = Schema.Struct({
  resourceType: Schema.Literal('Observation'),
  id: Schema.String,
})

const decodeLooseObservationIdentity = Schema.decodeUnknownOption(LooseObservationIdentity)

const decodeStoredResource = Schema.decodeUnknownEither(StoredResourceSchema)

/**
 * Every page of `query`'s stored values: the entries that decode as stored
 * resources, and of those that do not, how many there are and the ids of
 * those that still name themselves an Observation.
 */
const fetchStoredEntries = (
  query: Derivation.Query
): Effect.Effect<
  Pick<StoredRead, 'undecodedEntryCount' | 'undecodedObservationIds'> & {
    readonly found: ReadonlyArray<FhirResourceWithId>
  },
  ReadFailure,
  SmartClient
> =>
  fetchEveryPage(Schema.Unknown, query).pipe(
    // Every entry decodes as unknown, so the page drops none: what does not
    // decode as a stored resource is counted here.
    Effect.map(({ items }) => {
      const [undecoded, found] = Arr.partitionMap(items, (entry) =>
        Either.mapLeft(decodeStoredResource(entry), () => entry)
      )
      return {
        found,
        undecodedEntryCount: undecoded.length,
        undecodedObservationIds: Arr.filterMap(undecoded, (entry) =>
          Option.map(decodeLooseObservationIdentity(entry), ({ id }) => id)
        ),
      }
    })
  )

/**
 * Read every page of `derivation`'s source searches and of its stored search
 * for `patientId`, and make the plan.
 *
 * @remarks
 * Every page, or none: a partial read would find stored values whose sources
 * it missed and plan to withdraw them, so a failed page fails the read.
 */
const readDerivation = <Source extends FhirResourceWithId>(
  derivation: Derivation.Type<Source>,
  patientId: string
): Effect.Effect<DerivationRead, ReadFailure, SmartClient> =>
  Effect.gen(function* () {
    const [sourcePages, storedEntries] = yield* Effect.all(
      [
        Effect.forEach(
          Derivation.sourceQueriesFor(derivation, patientId),
          (query) => fetchEveryPage(StoredResourceSchema, query),
          { concurrency: 'unbounded' }
        ),
        fetchStoredEntries(Derivation.storedQuery(derivation, patientId)),
      ],
      { concurrency: 'unbounded' }
    )
    const sourcesFound = sourcePages.flatMap(({ items }) => items)
    const sources = Derivation.decodeSources(derivation, patientId, sourcesFound)
    const { found: storedFound, ...storedUndecoded } = storedEntries
    const stored = Derivation.decodeStored(derivation, patientId, storedFound)
    return {
      plan: DerivationPlan.make(
        stored.decoded,
        Derivation.run(derivation, sources.decoded, Derivation.contextFor(patientId))
      ),
      sources: {
        ...sources,
        found: sourcesFound,
        undecodedEntryCount: sourcePages.reduce(
          (total, { droppedEntryCount }) => total + droppedEntryCount,
          0
        ),
      },
      stored: { ...stored, ...storedUndecoded },
    }
  })

export { readDerivation }
export type { DerivationRead, EveryPageRead, ReadFailure, SourcesRead, StoredRead }
