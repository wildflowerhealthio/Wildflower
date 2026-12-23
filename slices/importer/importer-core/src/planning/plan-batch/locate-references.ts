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
import { Array as Arr, Data, Either, HashMap, identity, Option } from 'effect'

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
 * that names it, and the keys of the records it could name
 * ({@link contendingRecordKeysOf}). It names the one there is, and none of
 * several.
 */
interface Identified {
  readonly logicalReference: LogicalReference.Type
  readonly contenders: Arr.NonEmptyReadonlyArray<RecordKey.Type>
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
 * The keys of the records an identifier could name, each once, among the
 * records carrying it (`carrying`, one entry each time a record's resource
 * carries it).
 *
 * @remarks
 * A decoded record beats an implied record: when any record carrying it is
 * decoded, the implied records are out
 * (`FileSetMember.isImplied`). Several left are all contenders, even when
 * one of them is keyed by that identifier: a reference to it names one of
 * them only once they all go into one record.
 */
const contendingRecordKeysOf = (
  carrying: Arr.NonEmptyReadonlyArray<Carried>
): Arr.NonEmptyReadonlyArray<RecordKey.Type> => {
  const records = Arr.map(carrying, ({ record }) => record)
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
 * Which records of the import each record references and which logical
 * references point outside the import, for the server to be asked about.
 *
 * @param records - The import's records, in plan order
 *
 * @remarks
 * One pass, in three steps, each grouping in the order its items first come
 * (`groupInOrder`): decide once per identifier which records it could name
 * ({@link contendingRecordKeysOf}), which gives `named`, each identifier with
 * one by its first-seen logical reference, in the order the
 * identifiers are first carried, and `shared`, each with several; read the records each record's resource
 * names through the import's record key index (`RecordKeyIndex.make` of
 * the records, `named` and `shared`), by provisional literal, source URL or logical
 * reference, each holder and the record it names once (a
 * {@link Referral}), which gives `referrers`, each record's holders in plan
 * order, each once; and group the logical references the records hold that
 * no record of the import carries the identifier of, each once by its
 * first-seen value, which gives `external`. A reference whose identifier
 * several records share names none and is not external: the server is not
 * asked about it, and it lands once those records go into one. A record's referrers are the
 * holders of a reference naming it other than itself, so a record that only
 * names itself is not referenced. Only each record's own resource is read,
 * never a copy of it that did not prevail. The record references hold the
 * index the referrers were read through (`recordKeyIndex`), the import's
 * one, so Resolve reads it and makes none.
 */
const locateReferences = (records: readonly IncomingRecord.Type[]): RecordReferences.Type => {
  const identified = groupInOrder(records.flatMap(carriedBy), ({ logicalReference }) =>
    LogicalReference.key(logicalReference)
  ).map(
    ({ key, items: carrying }) =>
      [
        key,
        {
          logicalReference: Arr.headNonEmpty(carrying).logicalReference,
          contenders: contendingRecordKeysOf(carrying),
        } satisfies Identified,
      ] as const
  )
  const byIdentifier = HashMap.fromIterable(identified)
  const [shared, named] = Arr.partitionMap(identified, ([, { logicalReference, contenders }]) =>
    Option.match(onlyElement(contenders), {
      onNone: () => Either.left({ logicalReference, keys: contenders }),
      onSome: (key) => Either.right({ logicalReference, key }),
    })
  )
  const recordKeyIndex = RecordKeyIndex.make(records, named, shared)
  const distinctReferrals = dedupeInOrderBy(
    records.flatMap((record) => referralsBy(recordKeyIndex, record)),
    identity
  )
  const external = groupInOrder(records.flatMap(unlinkedReferencesOf), LogicalReference.key)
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
    shared,
    external,
    recordKeyIndex,
  })
}

export { locateReferences }
