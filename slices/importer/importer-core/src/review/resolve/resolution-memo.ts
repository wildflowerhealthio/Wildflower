/**
 * A resolution memo: what resolving an import plan found for each record,
 * held by the objects it was found from, beside the instant and the plan's
 * records it was found under. Resolving a plan again gives back the same
 * object for each record nothing it is resolved from has changed for.
 *
 * @packageDocumentation
 */
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  type FhirResourceWithId,
  ResourceAttachments,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { MetaSource } from '@wildflowerhealthio/importer-fundamentals'
import { groupInOrder, WeakTupleMap } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, type DateTime, Function, HashMap, Option } from 'effect'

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
 * An index of record keys: the keys of a plan's records under each spelling
 * of one kind that names them. A `Spelling` may be of any type. The index
 * is made with the function that gives a spelling its text (`textOf`) and
 * holds the keys under that text. So its callers hand it spellings, and
 * never the text.
 *
 * @remarks
 * Two spellings with the same text are one spelling: two `URL`s of one
 * `href`, two identifiers of one system and value. A `HashMap` keyed by the
 * spellings themselves would hold each object apart.
 */
interface RecordKeyIndex<Spelling> {
  readonly textOf: (spelling: Spelling) => string
  readonly recordKeysByText: HashMap.HashMap<string, readonly RecordKey.Type[]>
}

/**
 * The index of `named`: each spelling beside a record key it names. The
 * keys under one spelling are in the order given.
 */
const recordKeyIndexOf = <Spelling>(
  textOf: (spelling: Spelling) => string,
  named: readonly (readonly [Spelling, RecordKey.Type])[]
): RecordKeyIndex<Spelling> => ({
  textOf,
  recordKeysByText: HashMap.fromIterable(
    groupInOrder(named, ([spelling]) => textOf(spelling)).map(
      ({ key: text, items: namedByText }) =>
        [text, namedByText.map(([, recordKey]) => recordKey)] as const
    )
  ),
})

/** The record keys `index` holds under `spelling`; none when it holds none. */
const recordKeysUnder = <Spelling>(
  { textOf, recordKeysByText }: RecordKeyIndex<Spelling>,
  spelling: Spelling
): readonly RecordKey.Type[] =>
  Option.getOrElse(HashMap.get(recordKeysByText, textOf(spelling)), () => [])

/** The record keys `index` holds under each of `spellings`, one spelling's after another's. */
const recordKeysUnderEach = <Spelling>(
  index: RecordKeyIndex<Spelling>,
  spellings: readonly Spelling[]
): readonly RecordKey.Type[] => spellings.flatMap((spelling) => recordKeysUnder(index, spelling))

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
  readonly byProvisionalLiteral: RecordKeyIndex<string>
  readonly byIdentifier: RecordKeyIndex<IdentifierAndReference.QualifiedIdentifierType>
  readonly bySourceUrl: RecordKeyIndex<URL>
}

/** The text the records named by an identifier are held under: its system and its value. */
const identifierTextOf = ({
  system,
  value,
}: IdentifierAndReference.QualifiedIdentifierType): string => `${system.href}|${value}`

/** The text the records read from a source URL are held under: its `href`. */
const sourceUrlTextOf = ({ href }: URL): string => href

/** The keys of `plan`'s records by each spelling that names them ({@link RecordKeysBySpelling}). */
const recordKeysBySpellingOf = (plan: ImportPlan.Type): RecordKeysBySpelling => {
  const byIdentifier = recordKeyIndexOf(
    identifierTextOf,
    plan.recordReferences.named.map(
      ({ logicalReference, key }) => [logicalReference.identifier[0], key] as const
    )
  )
  /** The keys held under each provisional literal of `record`: its key, then the keys of the records its key identifier names. */
  const keysUnderProvisionalLiteralsOf = (
    record: IncomingRecord.Type
  ): readonly RecordKey.Type[] => [
    record.key,
    ...recordKeysUnderEach(byIdentifier, Option.toArray(IncomingRecord.keyIdentifierOf(record))),
  ]
  return {
    byProvisionalLiteral: recordKeyIndexOf(
      Function.identity,
      plan.entries.flatMap(({ record }) =>
        Arr.cartesian(record.provisionalLiterals, keysUnderProvisionalLiteralsOf(record))
      )
    ),
    byIdentifier,
    bySourceUrl: recordKeyIndexOf(
      sourceUrlTextOf,
      Arr.filterMap(plan.entries, ({ record }) =>
        Option.map(
          IncomingRecord.sourceUrlOf(record),
          (sourceUrl) => [sourceUrl, record.key] as const
        )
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
 * - A reference's literal can be a record's provisional literal or its
 *   source URL.
 * - A reference's identifier, when qualified, can name records.
 * - An attachment's URL can be a record's source URL.
 * - `meta.source` can be a record's provisional literal.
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
  { byProvisionalLiteral, byIdentifier, bySourceUrl }: RecordKeysBySpelling,
  resource: FhirResource
): readonly RecordKey.Type[] => {
  const references = ResourceReferences.collect(resource).map(({ reference }) => reference)
  const referenceLiterals = Arr.filterMap(references, ({ reference: literal }) =>
    Option.fromNullable(literal)
  )
  const referenceIdentifiers = Arr.filterMap(references, ({ identifier }) =>
    Option.filter(Option.fromNullable(identifier), IdentifierAndReference.isQualifiedIdentifier)
  )
  const possibleProvisionalLiterals = [
    ...referenceLiterals,
    ...Option.toArray(MetaSource.sourceOf(resource)),
  ]
  const possibleSourceUrls = Arr.filterMap(
    [...referenceLiterals, ...attachmentUrlsOf(resource)],
    (text) => Option.fromNullable(URL.parse(text))
  )
  return Arr.dedupe([
    ...recordKeysUnderEach(byProvisionalLiteral, possibleProvisionalLiterals),
    ...recordKeysUnderEach(byIdentifier, referenceIdentifiers),
    ...recordKeysUnderEach(bySourceUrl, possibleSourceUrls),
  ])
}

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
