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
interface Carried {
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
 * One identifier records of the import carry: the first logical reference
 * that names it, and the key of the record it names, `None` when it names
 * none ({@link namedRecordKeyOf}).
 */
interface Identified {
  readonly logicalReference: LogicalReference.Type
  readonly named: Option.Option<RecordKey.Type>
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
const carriedBy = (record: IncomingRecord.Type): readonly Carried[] => {
  const resource = IncomingResource.resourceOf(record)
  return RecordKeyed.isKeyedByIdentifier(record)
    ? MatchQuery.qualifiedIdentifiersOf(resource).map((identifier): Carried => ({
        logicalReference: LogicalReference.make(resource.resourceType, identifier),
        record,
      }))
    : []
}

/**
 * The key of the record an identifier names, among the records carrying it
 * (`carrying`, one entry each time a record's resource carries it); `None`
 * when it names none.
 *
 * @remarks
 * A decoded record beats an implied record: when any record carrying it is
 * decoded, the implied records are out
 * (`FileSetMember.isImplied`). Then the one left is named, and several
 * left name none, even when one of them is keyed by that identifier: a
 * reference to it stays logical until two incoming records can be merged
 * (#1470).
 */
const namedRecordKeyOf = (
  carrying: Arr.NonEmptyReadonlyArray<Carried>
): Option.Option<RecordKey.Type> => {
  const records = dedupeInOrderBy(
    carrying.map(({ record }) => record),
    ({ key }) => key
  )
  const decodedRecords = records.filter((record) => !FileSetMember.isImplied(record))
  const impliedRecords = records.filter(FileSetMember.isImplied)
  const contenders = decodedRecords.length > 0 ? decodedRecords : impliedRecords
  return Option.map(onlyElement(contenders), ({ key }) => key)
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
 * Each identifier `records` carry and the record it names, in the order the
 * identifiers are first carried: which record an identifier names is decided
 * here, once ({@link namedRecordKeyOf}).
 */
const identifiedIn = (records: readonly IncomingRecord.Type[]): readonly Identified[] =>
  groupInOrder(records.flatMap(carriedBy), ({ logicalReference }) =>
    LogicalReference.key(logicalReference)
  ).map(({ items: carrying }) => ({
    logicalReference: Arr.headNonEmpty(carrying).logicalReference,
    named: namedRecordKeyOf(carrying),
  }))

/** Those of `identified` that name a record, each beside its key. */
const namedAmong = (identified: readonly Identified[]): readonly RecordReferences.NamedRecord[] =>
  Arr.filterMap(identified, ({ logicalReference, named }) =>
    Option.map(named, (key) => ({ logicalReference, key }))
  )

/**
 * Which records of the import each record references and which logical
 * references point outside the import, for the server to be asked about.
 *
 * @param identified - The identifiers the records carry ({@link identifiedIn})
 * @param recordKeyIndex - The import's record key index, of the records and
 *   the identified that name one ({@link namedAmong})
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
 * several records carry and none is named by is neither: it is linked to
 * none, and the server is not asked about it. A record's referrers are the
 * holders of a reference naming it other than itself, so a record that only
 * names itself is not referenced. Only each record's own resource is read,
 * never a copy of it that did not prevail. The record references hold the
 * index the referrers were read through (`recordKeyIndex`), the import's
 * one, so Resolve reads it and makes none.
 */
const locateReferences = (
  identified: readonly Identified[],
  recordKeyIndex: RecordKeyIndex.Type,
  records: readonly IncomingRecord.Type[]
): RecordReferences.Type => {
  const carriedKeys = HashSet.fromIterable(
    identified.map(({ logicalReference }) => LogicalReference.key(logicalReference))
  )
  const distinctReferrals = dedupeInOrderBy(
    records.flatMap((record) => referralsBy(recordKeyIndex, record)),
    identity
  )
  const external = groupInOrder(records.flatMap(unlinkedReferencesOf), LogicalReference.key)
    .filter(({ key }) => !HashSet.has(carriedKeys, key))
    .map(({ items }) => Arr.headNonEmpty(items))
  return RecordReferences.make({
    referrers: HashMap.fromIterable(
      groupInOrder(distinctReferrals, ({ referenced }) => referenced).map(
        ({ key, items: referrals }) =>
          [key, Arr.map(referrals, ({ referrer }) => referrer)] as const
      )
    ),
    named: namedAmong(identified),
    external,
    recordKeyIndex,
  })
}

export { identifiedIn, locateReferences, namedAmong }
