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
  SamePersonQuestion,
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
 * by it, and the records a reference by it could name
 * ({@link contendersAmong}). One contender alone owns the identifier: every
 * reference by it names that record. Several share it.
 */
interface CarriedIdentifier {
  readonly logicalReference: LogicalReference.Type
  readonly contenders: Arr.NonEmptyReadonlyArray<IncomingRecord.Type>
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
 * The records a reference by an identifier could name, each once, among the
 * records carrying it (`onRecords`, one entry each time a record's resource
 * carries it).
 *
 * @remarks
 * A decoded record beats an implied record: when any record carrying it is
 * decoded, the implied records are out (`FileSetMember.isImplied`). Not so
 * for the types a same-person question asks about
 * (`SamePersonQuestion.isOfTypeAskedAbout`): whether the person one file
 * only names is the person another file holds is the reviewer's to say, so
 * both stay. Several left all stay, even when one of them is keyed by that
 * identifier. They are all of one type, which a logical reference states.
 */
const contendersAmong = (
  onRecords: Arr.NonEmptyReadonlyArray<IdentifierOnRecord>
): Arr.NonEmptyReadonlyArray<IncomingRecord.Type> => {
  const records = Arr.dedupeWith(
    Arr.map(onRecords, ({ record }) => record),
    RecordKeyed.sameKey
  )
  if (SamePersonQuestion.isOfTypeAskedAbout(Arr.headNonEmpty(records))) return records

  const decodedRecords = records.filter((record) => !FileSetMember.isImplied(record))
  return Arr.isNonEmptyReadonlyArray(decodedRecords) ? decodedRecords : records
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
 * Each identifier `records` carry beside the records a reference by it could
 * name, in the order the identifiers are first carried: who could be named
 * by an identifier is decided here, once ({@link contendersAmong}).
 */
const carriedIdentifiersAmong = (
  records: readonly IncomingRecord.Type[]
): readonly CarriedIdentifier[] =>
  groupInOrder(records.flatMap(identifiersCarriedBy), ({ logicalReference }) =>
    LogicalReference.key(logicalReference)
  ).map(({ items: onRecords }) => ({
    logicalReference: Arr.headNonEmpty(onRecords).logicalReference,
    contenders: contendersAmong(onRecords),
  }))

/** The identifiers among `carriedIdentifiers` one record alone owns, each as the logical reference that names it, beside its key. */
const ownedIdentifiersAmong = (
  carriedIdentifiers: readonly CarriedIdentifier[]
): readonly RecordReferences.NamedRecord[] =>
  Arr.filterMap(carriedIdentifiers, ({ logicalReference, contenders }) =>
    Option.map(onlyElement(contenders), (owner) => ({
      logicalReference,
      key: RecordKeyed.keyOf(owner),
    }))
  )

/** The identifiers among `carriedIdentifiers` several records share: a reference by one could mean any of them. */
const sharedIdentifiersAmong = (
  carriedIdentifiers: readonly CarriedIdentifier[]
): readonly CarriedIdentifier[] =>
  carriedIdentifiers.filter(({ contenders }) => contenders.length > 1)

/**
 * Which records of the import each record references and which logical
 * references point outside the import, for the server to be asked about.
 *
 * @param carriedIdentifiers - Each identifier the records carry, beside the
 *   records a reference by it could name ({@link carriedIdentifiersAmong})
 * @param recordKeyIndex - The import's record key index, of the records and
 *   the identifiers that have an owner ({@link ownedIdentifiersAmong})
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
 * first-seen value, which gives `external`. A reference by an identifier
 * several records share, which its file set means none of them by
 * (`settleSharedIdentifierReferences`), is neither: it is linked to none,
 * and the server is not asked about it. A record's referrers are the
 * holders of a reference naming it other than itself, so a record that only
 * names itself is not referenced. Only each record's own resource is read,
 * never a copy of it that did not prevail. The record references hold the
 * index the referrers were read through (`recordKeyIndex`), the import's
 * one, so Resolve reads it and makes none.
 */
const locateReferences = (
  carriedIdentifiers: readonly CarriedIdentifier[],
  recordKeyIndex: RecordKeyIndex.Type,
  records: readonly IncomingRecord.Type[]
): RecordReferences.Type => {
  const identifierKeys = HashSet.fromIterable(
    carriedIdentifiers.map(({ logicalReference }) => LogicalReference.key(logicalReference))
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
    named: ownedIdentifiersAmong(carriedIdentifiers),
    external,
    recordKeyIndex,
  })
}

export { carriedIdentifiersAmong, locateReferences, ownedIdentifiersAmong, sharedIdentifiersAmong }
export type { CarriedIdentifier }
