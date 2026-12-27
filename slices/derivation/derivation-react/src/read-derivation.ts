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
import { Effect } from 'effect'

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
  readonly stored: EveryPageRead<DerivedObservation.Stored>
}

/** `query` as a paged search of stored resources, a page pinned at {@link RESOURCE_PAGE_SIZE}. */
const pagedReadOf = (
  query: Derivation.Query
): PagedResourceRead<
  FhirResourceWithId,
  typeof StoredResourceSchema.Encoded,
  Derivation.Query
> => ({
  resourceType: query.resourceType,
  schema: StoredResourceSchema,
  firstPageQuery: ({ parameters }) =>
    new URLSearchParams({ ...parameters, _count: String(RESOURCE_PAGE_SIZE) }).toString(),
})

/** Every page of what `query` finds; a failed page fails the whole read. */
const fetchEveryPage = (
  query: Derivation.Query
): Effect.Effect<Omit<ResourcePage<FhirResourceWithId>, 'nextPageUrl'>, ReadFailure, SmartClient> =>
  fetchAllResourcePages((cursor) => fetchResourcePage(pagedReadOf(query), cursor), query)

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
    const [sourcePages, storedPages] = yield* Effect.all(
      [
        Effect.forEach(Derivation.sourceQueriesFor(derivation, patientId), fetchEveryPage, {
          concurrency: 'unbounded',
        }),
        fetchEveryPage(Derivation.storedQuery(derivation, patientId)),
      ],
      { concurrency: 'unbounded' }
    )
    const sourcesFound = sourcePages.flatMap(({ items }) => items)
    const sources = Derivation.decodeSources(derivation, patientId, sourcesFound)
    const stored = Derivation.decodeStored(derivation, patientId, storedPages.items)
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
      stored: { ...stored, undecodedEntryCount: storedPages.droppedEntryCount },
    }
  })

export { readDerivation }
export type { DerivationRead, EveryPageRead, ReadFailure, SourcesRead }
