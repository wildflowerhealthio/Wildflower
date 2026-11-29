/**
 * An import's stored match: its records and its external references
 * matched against the store, once, for the plan's suggestions, or matched
 * against no store at all.
 *
 * @packageDocumentation
 */
import {
  type BatchReadRejected,
  type BatchSubmitFailure,
  type FhirR4ResourcesHttpApiClient,
  MatchQuery,
  readInBatch,
  ResourceMatch,
} from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId, LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { StoredMatch } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Effect, HashMap, Option, type ParseResult } from 'effect'
import * as ImportedRecord from './pipeline/4-group/imported-record.ts'

/** What finding an import's stored match can fail with: any failed search or read. */
type StoredMatchFailure =
  | ResourceMatch.Failure
  | BatchSubmitFailure
  | BatchReadRejected
  | ParseResult.ParseError

/**
 * How an import finds what the store holds of its records and of its
 * external references (`RecordReferences.Type`'s `external`):
 * {@link findStoredMatch} against the FHIR server, or {@link noStore}.
 */
type FindStoredMatch<E, R> = (
  records: readonly ImportedRecord.Type[],
  externalReferences: readonly LogicalReference.Type[]
) => Effect.Effect<StoredMatch.Type, E, R>

/** There is no store: nothing stored matches, and nothing is sent. */
const noStore: FindStoredMatch<never, never> = () => Effect.succeed(StoredMatch.empty)

/**
 * The stored record under each of `records`' derived stage ids
 * (`ImportedRecord.literalReferenceIfDerived`), in record order, `None` for a
 * record whose id is minted or under whose id nothing is stored: one batch
 * of reads, sent only when there is one.
 */
const storedUnderDerivedIdsOf = (
  records: readonly ImportedRecord.Type[]
): Effect.Effect<
  readonly Option.Option<FhirResourceWithId>[],
  StoredMatchFailure,
  FhirR4ResourcesHttpApiClient
> => {
  const reads = Arr.filterMap(records, (record) =>
    Option.map(
      ImportedRecord.literalReferenceIfDerived(record),
      (literalReference) => [record.key, literalReference] as const
    )
  )
  return Effect.map(
    readInBatch(reads.map(([, literalReference]) => literalReference)),
    (stored) => {
      const storedByKey = HashMap.fromIterable(
        Arr.zipWith(reads, stored, ([key], storedResource) => [key, storedResource] as const)
      )
      return records.map(({ key }) => HashMap.get(storedByKey, key).pipe(Option.flatten))
    }
  )
}

/**
 * What the store holds of `records` and of `externalReferences`: one
 * `ResourceMatch.findCandidates` over every record, by its resource
 * (`ImportedRecord.resourceOf`), and every external reference,
 * every grade; then one batch of reads for the stored records under the
 * derived stage ids of every record that has one.
 *
 * @param records - The import's records, each with its copies
 * @param externalReferences - The references that point outside the import
 *   (`RecordReferences.Type`'s `external`)
 * @returns The stored match; fails when any search or read fails, since a
 *   failed search is not "no match"
 *
 * @remarks
 * The searches answer in the order they were asked, records first, so the
 * answers split at the number of records.
 */
const findStoredMatch: FindStoredMatch<StoredMatchFailure, FhirR4ResourcesHttpApiClient> = (
  records,
  externalReferences
) =>
  Effect.gen(function* () {
    const queries: readonly MatchQuery.Type[] = [
      ...records.map((record) => MatchQuery.fromResource(ImportedRecord.resourceOf(record))),
      ...externalReferences.map(MatchQuery.fromLogicalReference),
    ]
    const candidates = yield* ResourceMatch.findCandidates(queries, {
      onlyCertainMatches: false,
      count: Option.none(),
    })
    const [candidatesOfRecords, candidatesOfExternalReferences] = Arr.splitAt(
      candidates,
      records.length
    )
    const storedUnderDerivedIds = yield* storedUnderDerivedIdsOf(records)
    return StoredMatch.make({
      records: Arr.zipWith(
        records,
        Arr.zip(candidatesOfRecords, storedUnderDerivedIds),
        ({ key }, [recordCandidates, storedUnderDerivedId]) => ({
          key,
          entry: StoredMatch.makeEntry(recordCandidates, storedUnderDerivedId),
        })
      ),
      externalReferences: Arr.zipWith(
        externalReferences,
        candidatesOfExternalReferences,
        (externalReference, referenceCandidates) => ({
          externalReference,
          candidates: referenceCandidates,
        })
      ),
    })
  })

export { findStoredMatch, noStore }
export type { FindStoredMatch, StoredMatchFailure }
