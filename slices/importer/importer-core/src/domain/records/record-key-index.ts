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
import { Array as Arr, Function, HashMap, Option } from 'effect'

import * as FileSetMember from './file-set-member.ts'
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

/**
 * Who holds a reference, as a reference is read from there: a record of the
 * import, or `None` for one of none, as a server record is. A logical
 * reference is read from a record as its file set means it
 * (`FileSetMember.takenFrom`).
 */
type Holder = Option.Option<FileSetMember.Type>

/**
 * The keys of an import's records by everything a reference, an
 * attachment's URL or `meta.source` can name one by: a provisional literal,
 * an identifier, a source URL. The records do not change with a plan's
 * choices, so these do not either.
 *
 * @remarks
 * A logical reference gives the key of the one record the import names by it
 * (`RecordReferences.Type`'s `named`), or what several share it
 * ({@link recordKeyNamedByLogicalReference} says which it names then).
 */
interface Type {
  /** Under each provisional literal, the key of the one record Place wrote under it. */
  readonly byProvisionalLiteral: HashMap.HashMap<string, RecordKey.Type>
  /** The logical references by each identifier the records carry: one for each type of record that carries it. */
  readonly byIdentifier: TextKeyedMap.Type<
    IdentifierAndReference.QualifiedIdentifierType,
    Arr.NonEmptyReadonlyArray<LogicalReference.Type>
  >
  readonly bySourceUrl: RecordKeysBy<URL>
  /** The key of the record each logical reference names, by `LogicalReference.key`. */
  readonly byLogicalReference: HashMap.HashMap<LogicalReference.Key, RecordKey.Type>
  /** The logical references several records share, by `LogicalReference.key` (`RecordReferences.Type`'s `shared`). */
  readonly bySharedReference: HashMap.HashMap<
    LogicalReference.Key,
    RecordReferences.SharedReference
  >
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
 * `named` and `shared`, the record or records each logical reference by an
 * identifier they carry could name (`RecordReferences.Type`'s): the keys of
 * the records by each provisional literal, identifier and source URL that
 * names them, and each record's key identifier.
 *
 * @throws When two records share a provisional literal ({@link onlyRecordKeyUnder}).
 */
const make = ({
  records,
  named,
  shared,
}: {
  readonly records: readonly IncomingRecord.Type[]
  readonly named: readonly RecordReferences.NamedRecord[]
  readonly shared: readonly RecordReferences.SharedReference[]
}): Type => ({
  byProvisionalLiteral: recordKeyByProvisionalLiteral(records),
  byIdentifier: TextKeyedMap.fromGroupedEntries({
    textOf: identifierTextOf,
    entries: [...named, ...shared].map(
      ({ logicalReference }) => [logicalReference.identifier[0], logicalReference] as const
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
  bySharedReference: HashMap.fromIterable(
    shared.map(
      (sharedReference) =>
        [LogicalReference.key(sharedReference.logicalReference), sharedReference] as const
    )
  ),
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

/** The records that share `unlinkedReference`, when several do; `None` when at most one record of the import could be the one it names. */
const sharedReferenceOf = (
  { bySharedReference }: Type,
  unlinkedReference: LogicalReference.Type
): Option.Option<RecordReferences.SharedReference> =>
  HashMap.get(bySharedReference, LogicalReference.key(unlinkedReference))

/**
 * The key of the record `unlinkedReference` names, held by `holder`: the one
 * record of the import it could name (`RecordReferences.Type`'s `named`),
 * and, when several share it, the only one of them the holder's own file set
 * holds. `None` when the import holds no such record, and when several share
 * it and the holder's file set holds none of them, or more than one.
 *
 * @remarks
 * A file means its own record by a number it writes on both. So four labs'
 * results that name their patient by one health card number are each on
 * that lab's own Patient, and go where it goes. A file that names a person
 * only other files hold says nothing of which of them it means.
 */
const recordKeyNamedByLogicalReference = (
  recordKeyIndex: Type,
  holder: Holder,
  unlinkedReference: LogicalReference.Type
): Option.Option<RecordKey.Type> =>
  HashMap.get(recordKeyIndex.byLogicalReference, LogicalReference.key(unlinkedReference)).pipe(
    Option.orElse(() =>
      Option.flatMap(
        Option.all([sharedReferenceOf(recordKeyIndex, unlinkedReference), holder]),
        ([{ keyByFileSet }, recordHolding]) =>
          HashMap.get(keyByFileSet, FileSetMember.takenFrom(recordHolding))
      )
    )
  )

/**
 * The keys of the records `unlinkedReference`, held by `holder`, is one of:
 * when it names none ({@link recordKeyNamedByLogicalReference}) and several
 * share it, those, at least two. None otherwise.
 */
const recordKeysSharing = (
  recordKeyIndex: Type,
  holder: Holder,
  unlinkedReference: LogicalReference.Type
): readonly RecordKey.Type[] =>
  Option.isSome(recordKeyNamedByLogicalReference(recordKeyIndex, holder, unlinkedReference))
    ? []
    : Option.match(sharedReferenceOf(recordKeyIndex, unlinkedReference), {
        onNone: () => [],
        onSome: ({ keys }) => keys,
      })

/**
 * The keys of the records `resource`, held by `holder`, can reach, each once. Its references
 * can reach records, and so can its attachments' URLs and its
 * `meta.source`.
 *
 * - A reference's literal can be a record's provisional literal or its
 *   source URL. A provisional literal also reaches the records its
 *   record's key identifier names, whatever their type: a reference that
 *   lands on that record's stub is looked up again by that identifier,
 *   under the reference's own type.
 * - A reference's identifier, when qualified, can name a record, or be
 *   shared by several, each then reached.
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
  recordKeyIndex: Type,
  holder: Holder,
  resource: FhirResource
): readonly RecordKey.Type[] => {
  const { byProvisionalLiteral, byIdentifier, bySourceUrl, keyIdentifiers } = recordKeyIndex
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
  /** The keys of the records a reference by one of `identifiers` could land on, whatever its type. */
  const recordKeysByEach = (
    identifiers: readonly IdentifierAndReference.QualifiedIdentifierType[]
  ): readonly RecordKey.Type[] =>
    identifiers
      .flatMap((identifier) => TextKeyedMap.listAt(byIdentifier, identifier))
      .flatMap((logicalReference) => [
        ...Option.toArray(
          recordKeyNamedByLogicalReference(recordKeyIndex, holder, logicalReference)
        ),
        ...recordKeysSharing(recordKeyIndex, holder, logicalReference),
      ])
  /** `key`, then the keys of the records its record's key identifier names. */
  const withKeyIdentifierNames = (key: RecordKey.Type): readonly RecordKey.Type[] => [
    key,
    ...recordKeysByEach(Option.toArray(HashMap.get(keyIdentifiers, key))),
  ]
  return dedupeInOrderBy(
    [
      ...Arr.filterMap(possibleProvisionalLiterals, (provisionalLiteral) =>
        HashMap.get(byProvisionalLiteral, provisionalLiteral)
      ).flatMap(withKeyIdentifierNames),
      ...recordKeysByEach(referenceIdentifiers),
      ...possibleSourceUrls.flatMap((sourceUrl) => TextKeyedMap.listAt(bySourceUrl, sourceUrl)),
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
 * The key of the record of the import `heldReference` names, as `holder`
 * holds it before it is resolved: by its literal
 * ({@link recordKeyUnderLiteral}), else by its logical reference
 * ({@link recordKeyNamedByLogicalReference}). `None` when it names none of
 * them.
 *
 * @remarks
 * It reads the index as the reference table does when it lands a
 * reference (`ReferenceTable.resolve`), so the record a reference names is
 * the one it is resolved to.
 */
const recordKeyNamedBy = (
  recordKeyIndex: Type,
  holder: Holder,
  heldReference: ReferenceType
): Option.Option<RecordKey.Type> =>
  Option.fromNullable(heldReference.reference).pipe(
    Option.flatMap((literal) => recordKeyUnderLiteral(recordKeyIndex, literal)),
    Option.orElse(() =>
      LogicalReference.tryFromReference(heldReference).pipe(
        Option.flatMap((unlinkedReference) =>
          recordKeyNamedByLogicalReference(recordKeyIndex, holder, unlinkedReference)
        )
      )
    )
  )

/**
 * Whether `heldReference`, held by `holder`, names one of several records of
 * the import, so which is not known: it names none
 * ({@link recordKeyNamedBy}), and several share its logical reference
 * ({@link recordKeysSharing}).
 */
const namesOneOfSeveralRecords = (
  recordKeyIndex: Type,
  holder: Holder,
  heldReference: ReferenceType
): boolean =>
  Option.isNone(recordKeyNamedBy(recordKeyIndex, holder, heldReference)) &&
  Option.exists(
    LogicalReference.tryFromReference(heldReference),
    (unlinkedReference) => recordKeysSharing(recordKeyIndex, holder, unlinkedReference).length > 0
  )

/** The key of the record of the import named by each reference of a resource that names one, by the reference's path. */
type NamedRecordKeys = HashMap.HashMap<string, RecordKey.Type>

/** The key of the record each reference of `resource`, held by `holder`, names ({@link recordKeyNamedBy}), by its path. */
const namedRecordKeysIn = (
  recordKeyIndex: Type,
  holder: Holder,
  resource: FhirResource
): NamedRecordKeys =>
  HashMap.fromIterable(
    Arr.filterMap(ResourceReferences.collect(resource), ({ path, reference }) =>
      Option.map(recordKeyNamedBy(recordKeyIndex, holder, reference), (key) => [path, key] as const)
    )
  )

export {
  make,
  namedRecordKeysIn,
  namesOneOfSeveralRecords,
  reachableFrom,
  recordKeyNamedBy,
  recordKeyNamedByLogicalReference,
  recordKeysSharing,
  recordKeyUnderProvisionalLiteral,
  recordKeysUnderSourceUrl,
}
export type { Holder, NamedRecordKeys, Type }
