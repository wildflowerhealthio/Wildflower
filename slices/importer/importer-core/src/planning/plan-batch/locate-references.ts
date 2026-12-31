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
import { Array as Arr, Data, Either, HashMap, HashSet, identity, Option } from 'effect'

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
 * by it, and the records a reference by it could name
 * ({@link contendersAmong}). One is named; of several, a file set says which
 * it means when it holds only one of them.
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

/** Whether `record` is of a person, whom a same-person question can ask about: a Patient or a Practitioner. */
const isPerson = (record: IncomingRecord.Type): boolean =>
  ['Patient', 'Practitioner'].includes(IncomingResource.resourceTypeOf(record))

/**
 * The records a reference by an identifier could name, each once, among the
 * records carrying it (`onRecords`, one entry each time a record's resource
 * carries it).
 *
 * @remarks
 * A decoded record beats an implied record: when any record carrying it is
 * decoded, the implied records are out (`FileSetMember.isImplied`). Not for a
 * person ({@link isPerson}): whether someone a file only names is the person
 * another file holds under that number is asked
 * (`SamePersonQuestion`), and no rule about files answers it. Several left
 * are all contenders, even when one of them is keyed by that identifier.
 */
const contendersAmong = (
  onRecords: Arr.NonEmptyReadonlyArray<IdentifierOnRecord>
): Arr.NonEmptyReadonlyArray<IncomingRecord.Type> => {
  const records = Arr.dedupeWith(
    Arr.map(onRecords, ({ record }) => record),
    RecordKeyed.sameKey
  )
  if (isPerson(Arr.headNonEmpty(records))) return records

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
        RecordKeyIndex.namedRecordKeysIn(
          recordKeyIndex,
          Option.some(record),
          IncomingResource.resourceOf(record)
        )
      ),
    ],
    (referenced) =>
      RecordKeyed.sameKey(record, referenced)
        ? Option.none()
        : Option.some(Data.struct({ referenced, referrer: RecordKeyed.keyOf(record) }))
  )

/** The references of `record`'s resource that are one of several records' and name none of them (`RecordKeyIndex.recordKeysSharing`). */
const unclearReferralsBy = (
  recordKeyIndex: RecordKeyIndex.Type,
  record: IncomingRecord.Type
): readonly RecordReferences.UnclearReferral[] =>
  Arr.filterMap(ResourceReferences.collect(IncomingResource.resourceOf(record)), ({ reference }) =>
    Option.map(
      Option.liftPredicate(
        RecordKeyIndex.recordKeysSharing(recordKeyIndex, Option.some(record), reference),
        Arr.isNonEmptyReadonlyArray
      ),
      (keys) => ({ referrer: RecordKeyed.keyOf(record), keys })
    )
  )

/**
 * Each identifier `records` carry beside the records a reference by it could
 * name, in the order the identifiers are first carried: decided here, once
 * ({@link contendersAmong}).
 */
const identifiersCarriedAmong = (
  records: readonly IncomingRecord.Type[]
): readonly CarriedIdentifier[] =>
  groupInOrder(records.flatMap(identifiersCarriedBy), ({ logicalReference }) =>
    LogicalReference.key(logicalReference)
  ).map(({ items: onRecords }) => ({
    logicalReference: Arr.headNonEmpty(onRecords).logicalReference,
    contenders: contendersAmong(onRecords),
  }))

/**
 * Under each file set that has only one of `contenders`, that one's key: the
 * one it holds, or, when it holds none, the one it only names
 * (`FileSetMember.membershipOf`).
 */
const onlyContenderByFileSet = (
  contenders: Arr.NonEmptyReadonlyArray<IncomingRecord.Type>
): RecordReferences.SharedReference['keyByFileSet'] =>
  HashMap.fromIterable(
    Arr.filterMap(
      groupInOrder(
        contenders.flatMap((record) =>
          FileSetMember.memberOf(record).map((fileSetId) => ({ fileSetId, record }))
        ),
        ({ fileSetId }) => fileSetId
      ),
      ({ key: fileSetId, items }) =>
        Option.map(
          onlyElement(
            items.some(({ record }) => FileSetMember.heldBy(record).includes(fileSetId))
              ? items.filter(({ record }) => FileSetMember.heldBy(record).includes(fileSetId))
              : items
          ),
          ({ record }) => [fileSetId, RecordKeyed.keyOf(record)] as const
        )
    )
  )

/** What the references by `carriedIdentifiers` name: `named`, those that could name one record alone, and `shared`, those several share. */
const namedAndSharedOf = (
  carriedIdentifiers: readonly CarriedIdentifier[]
): Pick<RecordReferences.Type, 'named' | 'shared'> => {
  const [shared, named] = Arr.partitionMap(
    carriedIdentifiers,
    ({
      logicalReference,
      contenders,
    }): Either.Either<RecordReferences.NamedRecord, RecordReferences.SharedReference> =>
      Option.match(onlyElement(contenders), {
        onNone: () =>
          Either.left({
            logicalReference,
            keys: Arr.map(contenders, RecordKeyed.keyOf),
            keyByFileSet: onlyContenderByFileSet(contenders),
          }),
        onSome: (record) => Either.right({ logicalReference, key: RecordKeyed.keyOf(record) }),
      })
  )
  return { named, shared }
}

/**
 * Which records of the import each record references and which logical
 * references point outside the import, for the server to be asked about.
 *
 * @param namedAndShared - What the references by each identifier the records
 *   carry name ({@link namedAndSharedOf})
 * @param recordKeyIndex - The import's record key index, of the records and
 *   `namedAndShared`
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
 * first-seen value, which gives `external`. A reference several records
 * share, and the holder's file set does not say which it means, is neither:
 * it names none, and the server is not asked about it. A record's referrers are the
 * holders of a reference naming it other than itself, so a record that only
 * names itself is not referenced. Only each record's own resource is read,
 * never a copy of it that did not prevail. The record references hold the
 * index the referrers were read through (`recordKeyIndex`), the import's
 * one, so Resolve reads it and makes none.
 */
const locateReferences = (
  { named, shared }: Pick<RecordReferences.Type, 'named' | 'shared'>,
  recordKeyIndex: RecordKeyIndex.Type,
  records: readonly IncomingRecord.Type[]
): RecordReferences.Type => {
  const identifierKeys = HashSet.fromIterable(
    [...named, ...shared].map(({ logicalReference }) => LogicalReference.key(logicalReference))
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
    named,
    shared,
    unclearReferrals: records.flatMap((record) => unclearReferralsBy(recordKeyIndex, record)),
    external,
    recordKeyIndex,
  })
}

export { identifiersCarriedAmong, locateReferences, namedAndSharedOf }
