/**
 * A record key index: the keys of an import's records under everything a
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
import {
  dedupeInOrderBy,
  groupInOrder,
  onlyElement,
  TextKeyedMap,
} from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Function, HashMap, HashSet, Option } from 'effect'

import * as IncomingRecord from './incoming-record.ts'
import * as IncomingResource from './incoming-resource.ts'
import type * as RecordKey from './record-key.ts'
import * as RecordKeyed from './record-keyed.ts'
import type * as RecordReferences from './record-references.ts'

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
 * The keys of an import's records by everything a reference, an
 * attachment's URL or `meta.source` can name one by: a provisional literal,
 * an identifier, a source URL. The records do not change with a plan's
 * choices, so these do not either.
 *
 * @remarks
 * An identifier gives the keys of the records it names, whatever their
 * type. A logical reference gives the key of the one record the import
 * names by it (`RecordReferences.Type`'s `named`).
 */
interface Type {
  /** Under each provisional literal, the key of the one record Place wrote under it. */
  readonly byProvisionalLiteral: HashMap.HashMap<string, RecordKey.Type>
  readonly byIdentifier: RecordKeysBy<IdentifierAndReference.QualifiedIdentifierType>
  readonly bySourceUrl: RecordKeysBy<URL>
  /** The key of the record each logical reference names, by `LogicalReference.key`. */
  readonly byLogicalReference: HashMap.HashMap<LogicalReference.Key, RecordKey.Type>
  /**
   * The logical references that name one of several records and so none:
   * by an identifier several records carry and none owns.
   */
  readonly ambiguousLogicalReferences: HashSet.HashSet<LogicalReference.Key>
  /** Each record's key identifier, by its key; a record with none is absent. */
  readonly keyIdentifiers: HashMap.HashMap<
    RecordKey.Type,
    IdentifierAndReference.QualifiedIdentifierType
  >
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

/**
 * The key of the one record `recordKeys` are of, the keys of the records
 * Place wrote under `provisionalLiteral`.
 *
 * @throws When they are of two records. A provisional literal is derived
 *   from what its record is keyed by, or from a source file's bytes, or
 *   minted for it, and a file picked twice is set aside (`claimPicks`), so
 *   two records sharing one is a defect.
 */
const onlyRecordKeyUnder = (
  provisionalLiteral: string,
  recordKeys: Arr.NonEmptyReadonlyArray<RecordKey.Type>
): RecordKey.Type =>
  Option.getOrThrowWith(
    onlyElement(Arr.dedupe(recordKeys)),
    () => new Error(`Two records of the import share the provisional literal ${provisionalLiteral}`)
  )

/**
 * The key of the one record of `records` written under each of their
 * provisional literals.
 *
 * @throws When two records share one ({@link onlyRecordKeyUnder}).
 */
const recordKeyByProvisionalLiteral = (
  records: readonly IncomingRecord.Type[]
): HashMap.HashMap<string, RecordKey.Type> => {
  const recordKeysByProvisionalLiteral = groupInOrder(
    records.flatMap((record) =>
      record.provisionalLiterals.map(
        (provisionalLiteral) => [provisionalLiteral, RecordKeyed.keyOf(record)] as const
      )
    ),
    ([provisionalLiteral]) => provisionalLiteral
  )
  return HashMap.fromIterable(
    recordKeysByProvisionalLiteral.map(
      ({ key: provisionalLiteral, items }) =>
        [
          provisionalLiteral,
          onlyRecordKeyUnder(
            provisionalLiteral,
            Arr.map(items, ([, recordKey]) => recordKey)
          ),
        ] as const
    )
  )
}

/** The text the records read from a source URL are held under: its `href`. */
const sourceUrlTextOf = ({ href }: URL): string => href

/**
 * The record key index of an import's `records`, in plan order, and of
 * `named`, the record each logical reference by an identifier names
 * (`RecordReferences.Type`'s): the keys of the records by each
 * provisional literal, identifier and source URL that names them, and each
 * record's key identifier.
 *
 * @param ambiguousLogicalReferences - The logical references by an
 *   identifier several records carry and none owns
 *
 * @throws When two records share a provisional literal ({@link onlyRecordKeyUnder}).
 */
const make = (
  records: readonly IncomingRecord.Type[],
  named: readonly RecordReferences.NamedRecord[],
  ambiguousLogicalReferences: HashSet.HashSet<LogicalReference.Key>
): Type => ({
  byProvisionalLiteral: recordKeyByProvisionalLiteral(records),
  byIdentifier: TextKeyedMap.fromGroupedEntries({
    textOf: identifierTextOf,
    entries: named.map(
      ({ logicalReference, key }) => [logicalReference.identifier[0], key] as const
    ),
  }),
  bySourceUrl: TextKeyedMap.fromGroupedEntries({
    textOf: sourceUrlTextOf,
    entries: Arr.filterMap(records, (record) =>
      Option.map(
        IncomingRecord.sourceUrlOf(record),
        (sourceUrl) => [sourceUrl, RecordKeyed.keyOf(record)] as const
      )
    ),
  }),
  byLogicalReference: HashMap.fromIterable(
    named.map(({ logicalReference, key }) => [LogicalReference.key(logicalReference), key] as const)
  ),
  ambiguousLogicalReferences,
  keyIdentifiers: HashMap.fromIterable(
    Arr.filterMap(records, (record) =>
      Option.map(
        IncomingResource.keyIdentifierOf(record),
        (identifier) => [RecordKeyed.keyOf(record), identifier] as const
      )
    )
  ),
})

/** The key of the record Place wrote under `provisionalLiteral`; `None` when it wrote none. */
const recordKeyUnderProvisionalLiteral = (
  { byProvisionalLiteral }: Type,
  provisionalLiteral: string
): Option.Option<RecordKey.Type> => HashMap.get(byProvisionalLiteral, provisionalLiteral)

/**
 * The keys of the records read from `url`, a literal or an
 * `Attachment.url`, as their source URL, in plan order; none when it is
 * not an absolute URL.
 *
 * @remarks
 * When no record has a source URL, as in most groups of files, `url` is
 * not parsed.
 */
const recordKeysUnderSourceUrl = ({ bySourceUrl }: Type, url: string): readonly RecordKey.Type[] =>
  TextKeyedMap.isEmpty(bySourceUrl)
    ? []
    : Option.fromNullable(URL.parse(url)).pipe(
        Option.map((sourceUrl) => TextKeyedMap.listAt(bySourceUrl, sourceUrl)),
        Option.getOrElse(() => [])
      )

/** The key of the one record the import names by `unlinkedReference` (`RecordReferences.Type`'s `named`). */
const recordKeyNamedByLogicalReference = (
  { byLogicalReference }: Type,
  unlinkedReference: LogicalReference.Type
): Option.Option<RecordKey.Type> =>
  HashMap.get(byLogicalReference, LogicalReference.key(unlinkedReference))

/**
 * The keys of the records `resource` can reach, each once. Its references
 * can reach records, and so can its attachments' URLs and its
 * `meta.source`.
 *
 * - A reference's literal can be a record's provisional literal or its
 *   source URL. A provisional literal also reaches the records its
 *   record's key identifier names, whatever their type: a reference that
 *   lands on that record's stub is looked up again by that identifier,
 *   under the reference's own type.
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
  { byProvisionalLiteral, byIdentifier, bySourceUrl, keyIdentifiers }: Type,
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
  /** `key`, then the keys of the records its record's key identifier names. */
  const withKeyIdentifierNames = (key: RecordKey.Type): readonly RecordKey.Type[] => [
    key,
    ...recordKeysUnderEach(byIdentifier, Option.toArray(HashMap.get(keyIdentifiers, key))),
  ]
  return dedupeInOrderBy(
    [
      ...Arr.filterMap(possibleProvisionalLiterals, (provisionalLiteral) =>
        HashMap.get(byProvisionalLiteral, provisionalLiteral)
      ).flatMap(withKeyIdentifierNames),
      ...recordKeysUnderEach(byIdentifier, referenceIdentifiers),
      ...recordKeysUnderEach(bySourceUrl, possibleSourceUrls),
    ],
    Function.identity
  )
}

/**
 * The key of the record `literal` names: the record written under it, as a
 * provisional literal, else the first record read from it, as a source URL.
 */
const recordKeyUnderLiteral = (
  recordKeyIndex: Type,
  literal: string
): Option.Option<RecordKey.Type> =>
  recordKeyUnderProvisionalLiteral(recordKeyIndex, literal).pipe(
    Option.orElse(() => Arr.head(recordKeysUnderSourceUrl(recordKeyIndex, literal)))
  )

/**
 * The key of the record of the import `heldReference` names, as a record
 * holds it before it is resolved: by its literal
 * ({@link recordKeyUnderLiteral}), else by its logical reference, the
 * record the import names by it. `None` when it names none of them.
 *
 * @remarks
 * It reads the index as the reference table does when it lands a
 * reference (`ReferenceTable.resolve`), so the record a reference names is
 * the one it is resolved to. Several records can carry one identifier: the
 * import names at most one of them by it.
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
          recordKeyNamedByLogicalReference(recordKeyIndex, unlinkedReference)
        )
      )
    )
  )

/**
 * SKETCH (#1470). A reference is looked up in its holder's own file set
 * first: `recordKeyNamedBy` takes the holder's file set
 * (`FileSetMember.takenFrom`), and a logical reference names the record of
 * that file set with the identifier when exactly one has it, before the
 * import's one owner of it is asked for. So a lab's results are on that
 * lab file's own Patient though four files carry the health card number,
 * and they go where that Patient goes: into the one record once combined,
 * or with it when kept separate. A reference to a person no record of its
 * own file set is stays as it is today: the owner, else one of several.
 *
 * The index gains `byLogicalReferenceInFileSet`, and `reachableFrom` counts
 * those records too.
 */

/**
 * Whether `heldReference` names one of several records of the import, so
 * which is not known: it names none ({@link recordKeyNamedBy}), and its
 * logical reference is by an identifier several records carry and none
 * owns.
 */
const namesOneOfSeveralRecords = (recordKeyIndex: Type, heldReference: ReferenceType): boolean =>
  Option.isNone(recordKeyNamedBy(recordKeyIndex, heldReference)) &&
  Option.exists(LogicalReference.tryFromReference(heldReference), (unlinkedReference) =>
    HashSet.has(recordKeyIndex.ambiguousLogicalReferences, LogicalReference.key(unlinkedReference))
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

export {
  make,
  namedRecordKeysIn,
  namesOneOfSeveralRecords,
  reachableFrom,
  recordKeyNamedBy,
  recordKeyNamedByLogicalReference,
  recordKeyUnderProvisionalLiteral,
  recordKeysUnderSourceUrl,
}
export type { NamedRecordKeys, Type }
