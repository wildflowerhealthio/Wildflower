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
import { Array as Arr, Data, HashMap, identity, Option } from 'effect'

import {
  type IncomingRecord,
  IncomingResource,
  FileSetMember,
  type FileSetRecord,
  type RecordKey,
  RecordKeyIndex,
  RecordReferences,
  RecordKeyed,
} from '../../domain/index.ts'

/**
 * One record beside the file-set records that are it, in plan order: what
 * Group holds of a record while it finds the references between records.
 */
interface GroupedRecord {
  readonly record: IncomingRecord.Type
  readonly fileSetRecords: Arr.NonEmptyReadonlyArray<FileSetRecord.Type>
}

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
 * Every qualified identifier the file-set records of `record` carry, under
 * its type, when the record is keyed by identifier.
 *
 * @remarks
 * A logical reference names a record by any of its identifiers, as a FHIR
 * conditional reference does. The identifiers of a record with no key
 * identifier name it nowhere, whether it is keyed by source URL or by an
 * batch-scoped key.
 *
 * Read off the file-set records, not the record's own resource. That
 * resource carries the identifiers of the file-set record that prevails
 * and of the decoded ones (`IncomingRecord.fromFileSetRecords`), so an
 * identifier only an implied file-set record carries is not on it, and
 * names the record all the same. Place builds an implied record with its
 * key identifier alone, which every file-set record of the record carries,
 * so the two differ for no record Place makes.
 */
const carriedBy = ({ record, fileSetRecords }: GroupedRecord): readonly Carried[] =>
  RecordKeyed.isKeyedByIdentifier(record)
    ? fileSetRecords.flatMap(({ resource }) =>
        MatchQuery.qualifiedIdentifiersOf(resource).map((identifier): Carried => ({
          logicalReference: LogicalReference.make(resource.resourceType, identifier),
          record,
        }))
      )
    : []

/**
 * The key of the record an identifier names, among the records carrying it
 * (`carrying`, one entry per file-set record's identifier); `None` when it
 * names none.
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
 * Which records of the import each record references and which logical
 * references point outside the import, for the server to be asked about.
 *
 * @param records - The import's records, in plan order, each beside the
 *   file-set records that are it ({@link GroupedRecord})
 *
 * @remarks
 * One pass, in three steps, each grouping in the order its items first come
 * (`groupInOrder`): decide once per identifier which record it names
 * ({@link namedRecordKeyOf}), which gives `named`, each identifier that
 * names a record by its first-seen logical reference, in the order the
 * identifiers are first carried; read the records each record's resource
 * names through the import's record key index (`RecordKeyIndex.make` of
 * the records and `named`), by provisional literal, source URL or logical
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
const locateReferences = (records: readonly GroupedRecord[]): RecordReferences.Type => {
  const identified = groupInOrder(records.flatMap(carriedBy), ({ logicalReference }) =>
    LogicalReference.key(logicalReference)
  ).map(
    ({ key, items: carrying }) =>
      [
        key,
        {
          logicalReference: Arr.headNonEmpty(carrying).logicalReference,
          named: namedRecordKeyOf(carrying),
        } satisfies Identified,
      ] as const
  )
  const byIdentifier = HashMap.fromIterable(identified)
  const named = Arr.filterMap(identified, ([, { logicalReference, named: namedKey }]) =>
    Option.map(namedKey, (key): RecordReferences.NamedRecord => ({ logicalReference, key }))
  )
  const recordKeyIndex = RecordKeyIndex.make(
    records.map(({ record }) => record),
    named
  )
  const distinctReferrals = dedupeInOrderBy(
    records.flatMap(({ record }) => referralsBy(recordKeyIndex, record)),
    identity
  )
  const external = groupInOrder(
    records.flatMap(({ record }) => unlinkedReferencesOf(record)),
    LogicalReference.key
  )
    .filter(({ key }) => !HashMap.has(byIdentifier, key))
    .map(({ items }) => Arr.headNonEmpty(items))
  return RecordReferences.make({
    referrers: HashMap.fromIterable(
      groupInOrder(distinctReferrals, ({ referenced }) => referenced).map(
        ({ key, items: referrals }) =>
          [key, Arr.map(referrals, ({ referrer }) => referrer)] as const
      )
    ),
    named,
    external,
    recordKeyIndex,
  })
}

export { locateReferences }
export type { GroupedRecord }
