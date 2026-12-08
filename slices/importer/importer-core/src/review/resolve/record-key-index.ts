/**
 * A record key index: the keys of a plan's records under everything a
 * resource can name a record by (a provisional literal, an identifier, a
 * source URL), and the two rules read from it: which records a resource can
 * reach, and which record each of its references names.
 *
 * @packageDocumentation
 */
import { IdentifierAndReference, type ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  LogicalReference,
  ResourceAttachments,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { MetaSource } from '@wildflowerhealthio/importer-fundamentals'
import { dedupeInOrderBy, TextKeyedMap } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Function, HashMap, Option } from 'effect'

import { type ImportPlan, IncomingRecord, type RecordKey } from '../../domain/index.ts'

/**
 * The record keys under each index key of one kind (`TextKeyedMap`): a
 * caller hands it an index key, and the map turns it into the text the
 * record keys are held under.
 *
 * @typeParam IndexKey - What the record keys are looked up by: a
 *   provisional literal, a qualified identifier or a source URL
 */
type RecordKeysBy<IndexKey> = TextKeyedMap.Type<IndexKey, Arr.NonEmptyReadonlyArray<RecordKey.Type>>

/** The record keys `recordKeysBy` holds under each of `indexKeys`, one index key's after another's. */
const recordKeysUnderEach = <IndexKey>(
  recordKeysBy: RecordKeysBy<IndexKey>,
  indexKeys: readonly IndexKey[]
): readonly RecordKey.Type[] =>
  indexKeys.flatMap((indexKey) => TextKeyedMap.listAt(recordKeysBy, indexKey))

/**
 * The keys of a plan's records by everything a reference, an attachment's
 * URL or `meta.source` can name one by: a provisional literal, an
 * identifier, a source URL. The plan's records do not change with its
 * choices, so these do not either.
 *
 * @remarks
 * A provisional literal gives its record's key and the keys of the records
 * its key identifier names. A reference that lands on the record's stub
 * is looked up again by that identifier, under the reference's own type.
 * An identifier gives the keys of the records it names, whatever their
 * type. A logical reference gives the key of the one record the plan says
 * it names (`RecordReferences.Type`'s `named`).
 */
interface Type {
  /** Under each provisional literal, the key of the record Place wrote under it, then the keys of the records its key identifier names. */
  readonly byProvisionalLiteral: RecordKeysBy<string>
  readonly byIdentifier: RecordKeysBy<IdentifierAndReference.QualifiedIdentifierType>
  readonly bySourceUrl: RecordKeysBy<URL>
  /** The key of the record each logical reference names, by `LogicalReference.key`. */
  readonly byLogicalReference: HashMap.HashMap<LogicalReference.Key, RecordKey.Type>
}

/**
 * The text the records named by an identifier are held under: its system
 * and its value as JSON, a text no other system and value give.
 *
 * @remarks
 * Spelt as `LogicalReference.key` spells a logical reference, without the
 * resource type. An identifier here names records whatever their type, so
 * it is not a logical reference and has no `LogicalReference.key`.
 */
const identifierTextOf = ({
  system,
  value,
}: IdentifierAndReference.QualifiedIdentifierType): string => JSON.stringify([system.href, value])

/** The text the records read from a source URL are held under: its `href`. */
const sourceUrlTextOf = ({ href }: URL): string => href

/**
 * The record key index of `plan`: the keys of its records by each
 * provisional literal, identifier and source URL that names them.
 */
const fromPlan = (plan: ImportPlan.Type): Type => {
  const byIdentifier = TextKeyedMap.fromGroupedEntries({
    textOf: identifierTextOf,
    entries: plan.recordReferences.named.map(
      ({ logicalReference, key }) => [logicalReference.identifier[0], key] as const
    ),
  })
  /** The keys held under each provisional literal of `record`: its key, then the keys of the records its key identifier names. */
  const keysUnderProvisionalLiteralsOf = (
    record: IncomingRecord.Type
  ): readonly RecordKey.Type[] => [
    record.key,
    ...recordKeysUnderEach(byIdentifier, Option.toArray(IncomingRecord.keyIdentifierOf(record))),
  ]
  return {
    byProvisionalLiteral: TextKeyedMap.fromGroupedEntries({
      textOf: Function.identity,
      entries: plan.entries.flatMap(({ record }) =>
        Arr.cartesian(record.provisionalLiterals, keysUnderProvisionalLiteralsOf(record))
      ),
    }),
    byIdentifier,
    bySourceUrl: TextKeyedMap.fromGroupedEntries({
      textOf: sourceUrlTextOf,
      entries: Arr.filterMap(plan.entries, ({ record }) =>
        Option.map(
          IncomingRecord.sourceUrlOf(record),
          (sourceUrl) => [sourceUrl, record.key] as const
        )
      ),
    }),
    byLogicalReference: HashMap.fromIterable(
      plan.recordReferences.named.map(
        ({ logicalReference, key }) => [LogicalReference.key(logicalReference), key] as const
      )
    ),
  }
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
 * can read. Everything `ReferenceTable.resolve` looks up (a provisional
 * literal, a logical reference, a source URL) names one of these records
 * or an external reference. An external reference lands the same way for
 * every plan of one read. So `resource` resolves the same way by two plans
 * of one read whose entries for these records are the same. These records
 * can be more than the ones it names (`RecordReferences.Type`'s `named`).
 */
const reachableFrom = (
  { byProvisionalLiteral, byIdentifier, bySourceUrl }: Type,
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
    [...referenceLiterals, ...ResourceAttachments.collectUrls(resource)],
    (text) => Option.fromNullable(URL.parse(text))
  )
  return dedupeInOrderBy(
    [
      ...recordKeysUnderEach(byProvisionalLiteral, possibleProvisionalLiterals),
      ...recordKeysUnderEach(byIdentifier, referenceIdentifiers),
      ...recordKeysUnderEach(bySourceUrl, possibleSourceUrls),
    ],
    Function.identity
  )
}

/**
 * The key of the record `literal` names: the record written under it, as
 * a provisional literal, else the record read from it, as a source URL.
 */
const recordKeyUnderLiteral = (
  { byProvisionalLiteral, bySourceUrl }: Type,
  literal: string
): Option.Option<RecordKey.Type> =>
  Arr.head(TextKeyedMap.listAt(byProvisionalLiteral, literal)).pipe(
    Option.orElse(() =>
      Option.fromNullable(URL.parse(literal)).pipe(
        Option.flatMap((sourceUrl) => Arr.head(TextKeyedMap.listAt(bySourceUrl, sourceUrl)))
      )
    )
  )

/**
 * The key of the record of the import `heldReference` names, as a record
 * holds it before it is resolved: by its literal
 * ({@link recordKeyUnderLiteral}), else by its logical reference, the
 * record the plan says it names. `None` when it names none of them.
 *
 * @remarks
 * It follows where resolving lands a reference (`landReferences`), so the
 * record a reference names is the one it is resolved to. Several records
 * can carry one identifier: the plan names at most one of them by it.
 */
const recordKeyNamedBy = (
  recordKeyIndex: Type,
  heldReference: ReferenceType
): Option.Option<RecordKey.Type> =>
  Option.fromNullable(heldReference.reference).pipe(
    Option.flatMap((literal) => recordKeyUnderLiteral(recordKeyIndex, literal)),
    Option.orElse(() =>
      LogicalReference.tryFromReference(heldReference).pipe(
        Option.flatMap((unlinkedReference) =>
          HashMap.get(recordKeyIndex.byLogicalReference, LogicalReference.key(unlinkedReference))
        )
      )
    )
  )

/** The key of the record of the import named by each reference of a resource that names one, by the reference's path. */
type NamedRecordKeys = HashMap.HashMap<string, RecordKey.Type>

/** The key of the record each reference of `resource` names ({@link recordKeyNamedBy}), by its path. */
const namedRecordKeysIn = (recordKeyIndex: Type, resource: FhirResource): NamedRecordKeys =>
  HashMap.fromIterable(
    Arr.filterMap(ResourceReferences.collect(resource), ({ path, reference }) =>
      Option.map(recordKeyNamedBy(recordKeyIndex, reference), (key) => [path, key] as const)
    )
  )

export { fromPlan, namedRecordKeysIn, reachableFrom }
export type { NamedRecordKeys, Type }
