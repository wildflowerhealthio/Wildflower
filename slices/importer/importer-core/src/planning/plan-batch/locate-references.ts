/**
 * Locate references: which records of an import each record's references
 * name, and which of its logical references point outside the import, in
 * one pass.
 *
 * @packageDocumentation
 */
import { MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import { LogicalReference, ResourceReferences } from '@wildflowerhealthio/fhir-r4/resources'
import { dedupeInOrderBy, groupInOrder, onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, HashMap, HashSet, identity, Option } from 'effect'

import {
  type IncomingRecord,
  IncomingResource,
  FileSetMember,
  type RecordKey,
  RecordKeyIndex,
  RecordReferences,
  RecordKeyed,
} from '../../domain/index.ts'

/** One qualified identifier a record keyed by identifier carries, as the logical reference that names it. */
interface IdentifierOnRecord {
  readonly logicalReference: LogicalReference.Type
  readonly record: IncomingRecord.Type
}

/**
 * One record holding a reference that names another record of the import,
 * built as a `Data` struct so two referrals by one record to one record are
 * equal.
 */
interface Referral {
  readonly referenced: RecordKey.Type
  readonly referrer: RecordKey.Type
}

/**
 * One identifier records of the import carry, as the first logical reference
 * by it, the keys of the records a reference by it could name
 * ({@link contendersAmong}), and the key of its owner: the one there is.
 * `None` when there are several.
 */
interface IdentifierOwner {
  readonly logicalReference: LogicalReference.Type
  readonly contenders: Arr.NonEmptyReadonlyArray<RecordKey.Type>
  readonly owner: Option.Option<RecordKey.Type>
}

/**
 * Every qualified identifier `record`'s resource carries, under its type,
 * when the record is keyed by identifier.
 *
 * @remarks
 * A logical reference names a record by any of its identifiers, as a FHIR
 * conditional reference does. The identifiers of a record with no key
 * identifier name it nowhere, whether it is keyed by source URL or by an
 * batch-scoped key.
 *
 * Which identifiers of its file-set records a record carries is settled
 * once, where its resource is (`IncomingRecord.incomingRecordsOf`): those
 * of the one that prevails and of the decoded ones.
 */
const identifiersCarriedBy = (record: IncomingRecord.Type): readonly IdentifierOnRecord[] => {
  const resource = IncomingResource.resourceOf(record)
  return RecordKeyed.isKeyedByIdentifier(record)
    ? MatchQuery.qualifiedIdentifiersOf(resource).map((identifier): IdentifierOnRecord => ({
        logicalReference: LogicalReference.make(resource.resourceType, identifier),
        record,
      }))
    : []
}

/**
 * The keys of the records a reference by an identifier could name, each once,
 * among the records carrying it (`onRecords`, one entry each time a record's
 * resource carries it).
 *
 * @remarks
 * A decoded record beats an implied record: when any record carrying it is
 * decoded, the implied records are out
 * (`FileSetMember.isImplied`). Several left are all contenders, even when
 * one of them is keyed by that identifier: a reference to it names one of
 * them only once they all go into one record.
 */
const contendersAmong = (
  onRecords: Arr.NonEmptyReadonlyArray<IdentifierOnRecord>
): Arr.NonEmptyReadonlyArray<RecordKey.Type> => {
  const records = Arr.map(onRecords, ({ record }) => record)
  const decodedRecords = records.filter((record) => !FileSetMember.isImplied(record))
  const contenders = Arr.isNonEmptyReadonlyArray(decodedRecords) ? decodedRecords : records
  return Arr.dedupe(Arr.map(contenders, ({ key }) => key))
}

/**
 * Every unlinked reference `record`'s resource holds, at any depth: the
 * resource Group settled for it (`IncomingResource.resourceOf`), so a
 * reference only a copy that did not prevail held is not the record's.
 */
const unlinkedReferencesOf = (record: IncomingRecord.Type): readonly LogicalReference.Type[] =>
  Arr.filterMap(ResourceReferences.collect(IncomingResource.resourceOf(record)), ({ reference }) =>
    LogicalReference.tryFromReference(reference)
  )

/**
 * The records of the import `record`'s resource names, other than itself,
 * each as one {@link Referral}: by a provisional literal, a source URL or a
 * logical reference, as `RecordKeyIndex.namedRecordKeysIn` reads them, so a
 * record references the records its references land on.
 */
const referralsBy = (
  recordKeyIndex: RecordKeyIndex.Type,
  record: IncomingRecord.Type
): readonly Referral[] =>
  Arr.filterMap(
    [
      ...HashMap.values(
        RecordKeyIndex.namedRecordKeysIn(recordKeyIndex, IncomingResource.resourceOf(record))
      ),
    ],
    (referenced) =>
      RecordKeyed.sameKey(record, referenced)
        ? Option.none()
        : Option.some(Data.struct({ referenced, referrer: RecordKeyed.keyOf(record) }))
  )

/**
 * Each identifier `records` carry beside its owner, in the order the
 * identifiers are first carried: which record owns an identifier is decided
 * here, once ({@link contendersAmong}).
 */
const identifierOwnersOf = (records: readonly IncomingRecord.Type[]): readonly IdentifierOwner[] =>
  groupInOrder(records.flatMap(identifiersCarriedBy), ({ logicalReference }) =>
    LogicalReference.key(logicalReference)
  ).map(({ items: onRecords }) => {
    const contenders = contendersAmong(onRecords)
    return {
      logicalReference: Arr.headNonEmpty(onRecords).logicalReference,
      contenders,
      owner: onlyElement(contenders),
    }
  })

/** The identifiers among `identifierOwners` that have an owner, each as the logical reference that names it, beside its key. */
const ownedIdentifiersAmong = (
  identifierOwners: readonly IdentifierOwner[]
): readonly RecordReferences.NamedRecord[] =>
  Arr.filterMap(identifierOwners, ({ logicalReference, owner }) =>
    Option.map(owner, (key) => ({ logicalReference, key }))
  )

/** The identifiers among `identifierOwners` that several records share and none owns, each as the logical reference by it, beside the keys of the records it could name. */
const sharedIdentifiersAmong = (
  identifierOwners: readonly IdentifierOwner[]
): readonly RecordReferences.SharedReference[] =>
  identifierOwners
    .filter(({ owner }) => Option.isNone(owner))
    .map(({ logicalReference, contenders }) => ({ logicalReference, keys: contenders }))

/** The identifiers among `identifierOwners` that several records carry and none owns: a reference by one could mean any of them. */
const ambiguousIdentifiersAmong = (
  identifierOwners: readonly IdentifierOwner[]
): HashSet.HashSet<LogicalReference.Key> =>
  HashSet.fromIterable(
    Arr.filterMap(identifierOwners, ({ logicalReference, owner }) =>
      Option.isNone(owner) ? Option.some(LogicalReference.key(logicalReference)) : Option.none()
    )
  )

/**
 * Which records of the import each record references and which logical
 * references point outside the import, for the server to be asked about.
 *
 * @param identifierOwners - Each identifier the records carry, beside its
 *   owner ({@link identifierOwnersOf})
 * @param recordKeyIndex - The import's record key index, of the records and
 *   the identifiers that have an owner ({@link ownedIdentifiersAmong}) or
 *   are shared ({@link sharedIdentifiersAmong})
 * @param records - The import's records, in plan order
 *
 * @remarks
 * One pass, in two steps, each grouping in the order its items first come
 * (`groupInOrder`): read the records each record's resource
 * names through the record key index, by provisional literal, source URL or logical
 * reference, each holder and the record it names once (a
 * {@link Referral}), which gives `referrers`, each record's holders in plan
 * order, each once; and group the logical references the records hold that
 * no record of the import carries the identifier of, each once by its
 * first-seen value, which gives `external`. A reference whose identifier
 * several records share is neither: the server is not asked about it, and it
 * lands once those records go into one. A record's referrers are the
 * holders of a reference naming it other than itself, so a record that only
 * names itself is not referenced. Only each record's own resource is read,
 * never a copy of it that did not prevail. The record references hold the
 * index the referrers were read through (`recordKeyIndex`), the import's
 * one, so Resolve reads it and makes none.
 */
const locateReferences = (
  identifierOwners: readonly IdentifierOwner[],
  recordKeyIndex: RecordKeyIndex.Type,
  records: readonly IncomingRecord.Type[]
): RecordReferences.Type => {
  const identifierKeys = HashSet.fromIterable(
    identifierOwners.map(({ logicalReference }) => LogicalReference.key(logicalReference))
  )
  const distinctReferrals = dedupeInOrderBy(
    records.flatMap((record) => referralsBy(recordKeyIndex, record)),
    identity
  )
  const external = groupInOrder(records.flatMap(unlinkedReferencesOf), LogicalReference.key)
    .filter(({ key }) => !HashSet.has(identifierKeys, key))
    .map(({ items }) => Arr.headNonEmpty(items))
  return RecordReferences.make({
    referrers: HashMap.fromIterable(
      groupInOrder(distinctReferrals, ({ referenced }) => referenced).map(
        ({ key, items: referrals }) =>
          [key, Arr.map(referrals, ({ referrer }) => referrer)] as const
      )
    ),
    named: ownedIdentifiersAmong(identifierOwners),
    shared: sharedIdentifiersAmong(identifierOwners),
    external,
    recordKeyIndex,
  })
}

export {
  ambiguousIdentifiersAmong,
  identifierOwnersOf,
  locateReferences,
  ownedIdentifiersAmong,
  sharedIdentifiersAmong,
}
export type { IdentifierOwner }
