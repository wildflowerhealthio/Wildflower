/**
 * A resolution memo: what resolving an import plan found for each record,
 * held by the objects it was found from, beside the instant and the plan's
 * records it was found under. Resolving a plan again gives back the same
 * object for each record nothing it is resolved from has changed for.
 *
 * @packageDocumentation
 */
import { IdentifierAndReference, type ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  type FhirResourceWithId,
  ResourceAttachments,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { MetaSource } from '@wildflowerhealthio/importer-fundamentals'
import { WeakTupleMap } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, type DateTime, Equal, HashMap, Option, pipe } from 'effect'

import {
  type ImportPlan,
  IncomingRecord,
  type PlanEntry,
  type RecordKey,
} from '../../domain/index.ts'
import type { Contribution } from '../../merging/index.ts'
import type * as ExistingWrites from './existing-writes.ts'
import type * as PlanResolution from './plan-resolution.ts'

/**
 * The keys of a plan's records by each spelling a reference, an
 * attachment's URL or `meta.source` can name one by. The plan's records do
 * not change with its choices, so these do not either.
 *
 * @remarks
 * A provisional literal gives its record's key and the keys of the records
 * its key identifier names. A reference that lands on the record's stub
 * is looked up again by that identifier, under the reference's own type.
 * An identifier gives the keys of the records it names, whatever their
 * type.
 */
interface RecordKeysBySpelling {
  readonly byProvisionalLiteral: HashMap.HashMap<string, readonly RecordKey.Type[]>
  readonly byIdentifier: HashMap.HashMap<string, readonly RecordKey.Type[]>
  readonly bySourceUrl: HashMap.HashMap<string, readonly RecordKey.Type[]>
}

/** The key the records named by an identifier are held under: its system and its value. */
const identifierKeyOf = ({
  system,
  value,
}: IdentifierAndReference.QualifiedIdentifierType): string => `${system.href}|${value}`

/** The key of `identifier` when it is qualified ({@link identifierKeyOf}); `None` otherwise. */
const qualifiedIdentifierKeyOf = (
  identifier: IdentifierAndReference.IdentifierType | null
): Option.Option<string> =>
  pipe(
    Option.fromNullable(identifier),
    Option.filter(IdentifierAndReference.isQualifiedIdentifier),
    Option.map(identifierKeyOf)
  )

/** `pairs` grouped: each key beside every value it comes with, in order. */
const groupedPairs = <A>(
  pairs: readonly (readonly [string, A])[]
): HashMap.HashMap<string, readonly A[]> =>
  Arr.reduce(pairs, HashMap.empty<string, readonly A[]>(), (grouped, [key, value]) =>
    HashMap.modifyAt(grouped, key, (values) =>
      Option.some([...Option.getOrElse(values, (): readonly A[] => []), value])
    )
  )

/** The keys of `plan`'s records by each spelling that names them ({@link RecordKeysBySpelling}). */
const recordKeysBySpellingOf = (plan: ImportPlan.Type): RecordKeysBySpelling => {
  const byIdentifier = groupedPairs(
    plan.recordReferences.named.map(
      ({ logicalReference, key }) => [identifierKeyOf(logicalReference.identifier[0]), key] as const
    )
  )
  /** `record`'s key beside the keys of the records its key identifier names. */
  const withNamedByKeyIdentifier = (record: IncomingRecord.Type): readonly RecordKey.Type[] => [
    record.key,
    ...pipe(
      IncomingRecord.keyIdentifierOf(record),
      Option.flatMap((keyIdentifier) => HashMap.get(byIdentifier, identifierKeyOf(keyIdentifier))),
      Option.getOrElse((): readonly RecordKey.Type[] => [])
    ),
  ]
  return {
    byProvisionalLiteral: groupedPairs(
      plan.entries.flatMap(({ record }) =>
        record.provisionalLiterals.map(
          (provisionalLiteral) => [provisionalLiteral, withNamedByKeyIdentifier(record)] as const
        )
      )
    ).pipe(HashMap.map((named) => named.flat())),
    byIdentifier,
    bySourceUrl: groupedPairs(
      Arr.filterMap(plan.entries, ({ record }) =>
        Option.map(IncomingRecord.sourceUrlOf(record), ({ href }) => [href, record.key] as const)
      )
    ),
  }
}

/**
 * The memo of one plan's resolution at one instant.
 *
 * - `reachableRecordsFound`: by a resource, the keys of the records it can
 *   reach ({@link reachableRecordsOf}).
 * - `landedRecordsFound`: by an entry, then the entries of the records its
 *   resource as reviewed can reach, the record landed.
 * - `existingWritesFound`: by the contributions to one existing record in
 *   merge order, then the entries of the records the existing record can
 *   reach, what is written for it. A contribution is never an entry, so
 *   where the one list ends and the other starts is never in doubt.
 * - `resolvedRecordsFound`: each record resolved, by its landed record and
 *   what is written for it, when something is.
 *
 * @remarks
 * Like the plan's differences memo, a value that is filled as it is read:
 * every key is made of objects that never change, and the same objects
 * always give the same value. The instant and the plan's records are not
 * in any key: the memo is made with them ({@link of}), and a plan it is
 * read with is that plan with other choices.
 */
interface Type {
  readonly now: DateTime.DateTime
  readonly recordKeysBySpelling: RecordKeysBySpelling
  readonly reachableRecordsFound: WeakTupleMap.Type<
    readonly [FhirResource],
    readonly RecordKey.Type[]
  >
  readonly landedRecordsFound: WeakTupleMap.Type<
    readonly [PlanEntry.Type, ...PlanEntry.Type[]],
    PlanResolution.LandedRecord
  >
  readonly existingWritesFound: WeakTupleMap.Type<
    readonly [Contribution.Type, ...(Contribution.Type | PlanEntry.Type)[]],
    Option.Option<ExistingWrites.Write>
  >
  readonly resolvedRecordsFound: WeakTupleMap.Type<
    readonly [PlanResolution.LandedRecord, ...FhirResourceWithId[]],
    PlanResolution.ResolvedRecord
  >
}

/**
 * The memo of `plan`'s resolution at `now`, nothing found yet.
 *
 * @remarks
 * The caller keeps one rule: a plan resolved by this memo is `plan` with
 * other choices or edits (`ImportPlan.choose`, `reset`, `setEdit`), so its
 * records are `plan`'s. A read again makes a new memo.
 */
const of = (now: DateTime.DateTime, plan: ImportPlan.Type): Type => ({
  now,
  recordKeysBySpelling: recordKeysBySpellingOf(plan),
  reachableRecordsFound: WeakTupleMap.make(),
  landedRecordsFound: WeakTupleMap.make(),
  existingWritesFound: WeakTupleMap.make(),
  resolvedRecordsFound: WeakTupleMap.make(),
})

/** The keys of the records `reference` can reach: by its literal, as a provisional literal or a source URL, and by its identifier. */
const reachableByReference = (
  { byProvisionalLiteral, byIdentifier, bySourceUrl }: RecordKeysBySpelling,
  reference: ReferenceType
): readonly RecordKey.Type[] => [
  ...pipe(
    Option.fromNullable(reference.reference),
    Option.map((literal) => [
      ...Option.getOrElse(HashMap.get(byProvisionalLiteral, literal), () => []),
      ...pipe(
        Option.fromNullable(URL.parse(literal)),
        Option.flatMap(({ href }) => HashMap.get(bySourceUrl, href)),
        Option.getOrElse((): readonly RecordKey.Type[] => [])
      ),
    ]),
    Option.getOrElse((): readonly RecordKey.Type[] => [])
  ),
  ...pipe(
    qualifiedIdentifierKeyOf(reference.identifier),
    Option.flatMap((identifierKey) => HashMap.get(byIdentifier, identifierKey)),
    Option.getOrElse((): readonly RecordKey.Type[] => [])
  ),
]

/** The URL of each attachment of `resource`. */
const attachmentUrlsOf = (resource: FhirResource): readonly string[] => {
  const urls: string[] = []
  ResourceAttachments.mapUrls(resource, (url) => {
    urls.push(url)
    return url
  })
  return urls
}

/**
 * The keys of the records `resource` can reach, each once. Its references
 * can reach records, and so can its attachments' URLs and its
 * `meta.source`.
 *
 * @remarks
 * A record a resource can reach is one whose target resolving the resource
 * can read. Every spelling `ReferenceTable.resolve` looks up names one of
 * these records or an external reference. An external reference lands the
 * same way for every plan of one read. So `resource` resolves the same way
 * by two plans of one read whose entries for these records are the same.
 * These records can be more than the ones it names
 * (`RecordReferences.Type`'s `named`).
 */
const reachableRecordsIn = (
  recordKeysBySpelling: RecordKeysBySpelling,
  resource: FhirResource
): readonly RecordKey.Type[] =>
  Arr.dedupeWith(
    [
      ...ResourceReferences.collect(resource).flatMap(({ reference }) =>
        reachableByReference(recordKeysBySpelling, reference)
      ),
      ...attachmentUrlsOf(resource).flatMap((url) =>
        pipe(
          Option.fromNullable(URL.parse(url)),
          Option.flatMap(({ href }) => HashMap.get(recordKeysBySpelling.bySourceUrl, href)),
          Option.getOrElse((): readonly RecordKey.Type[] => [])
        )
      ),
      ...pipe(
        MetaSource.sourceOf(resource),
        Option.flatMap((source) => HashMap.get(recordKeysBySpelling.byProvisionalLiteral, source)),
        Option.getOrElse((): readonly RecordKey.Type[] => [])
      ),
    ],
    Equal.equals
  )

/**
 * The keys of the records `resource` can reach ({@link reachableRecordsIn}):
 * the ones `memo` holds for it. When it holds none, they are found and held
 * there.
 */
const reachableRecordsOf = (memo: Type, resource: FhirResource): readonly RecordKey.Type[] =>
  WeakTupleMap.getOrInsertComputed(memo.reachableRecordsFound, [resource], () =>
    reachableRecordsIn(memo.recordKeysBySpelling, resource)
  )

export { of, reachableRecordsOf }
export type { Type }
