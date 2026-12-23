/**
 * An incoming record: what an import says of one record, however many of its
 * file sets brought it.
 *
 * @packageDocumentation
 */
import { IdentifierUnion } from '@wildflowerhealthio/fhir-r4/clients'
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResourceWithoutId, hasIdentifier } from '@wildflowerhealthio/fhir-r4/resources'
import type { ProvisionalId } from '@wildflowerhealthio/importer-fundamentals'
import { type Group, groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, DateTime, Option, Order } from 'effect'

import * as FileSetMember from './file-set-member.ts'
import * as FileSetRecord from './file-set-record.ts'
import * as IncomingResource from './incoming-resource.ts'
import * as RecordDesignation from './record-designation.ts'
import type * as RecordKey from './record-key.ts'
import * as RecordKeyed from './record-keyed.ts'

/**
 * One record of an import, as Group settles it from the file-set records
 * under its key ({@link incomingRecordsOf}).
 *
 * @remarks
 * What the record is comes from the one of them that prevails
 * ({@link leastToMostPrevailing}): `resource` but for its identifiers,
 * `provisionalId`, `designation`, `sourceUrl` and the file set it is taken
 * from (`membership.takenFrom`).
 * `membership.appearances` and the last two fields have one entry per file-set
 * record.
 * What the others say is dropped but for their identifiers
 * ({@link withIdentifiersAdded}) and, for a `MedicationDispense`, who they
 * say it is for (`settleMedicationDispenseSubjects`).
 * Nothing after Group reads a file-set record of the record.
 *
 * A class, so that it is record keyed (`RecordKeyed.Type`), holds an
 * incoming resource (`IncomingResource.Type`), a designation
 * (`RecordDesignation.Type`) and is a member of file sets
 * (`FileSetMember.Type`), and only
 * {@link incomingRecordsOf} and {@link withMedicationDispenseSubject} make one.
 */
class IncomingRecord
  extends Data.Class<{
    /** The key its file-set records share (`RecordKey.Type`). */
    readonly key: RecordKey.Type
    /**
     * What the import says of the record: the resource of the file-set record
     * that prevails, carrying as well every qualified identifier another
     * decoded one carries and it lacks, after its own; for a
     * `MedicationDispense`, on the person the import says it is for
     * (`settleMedicationDispenseSubjects`).
     */
    readonly resource: FhirResourceWithoutId
    /** The id Place gave the record: that of the file-set record that prevails. */
    readonly provisionalId: ProvisionalId.Type
    /** The record's designation (`RecordDesignation.Type`): that of the file-set record that prevails. */
    readonly designation: string
    /** The URL a source served the record at. */
    readonly sourceUrl: Option.Option<URL>
    /**
     * The record's membership of file sets (`FileSetMember.Membership`): the
     * appearance of each file-set record of it, in plan order, taken from the
     * file set of the one that prevails.
     */
    readonly membership: FileSetMember.Membership
    /**
     * The literal reference each file-set record of the record has under its
     * provisional id, `<Type>/<id>`, in plan order: how the other resources of
     * that file set, a format's hooks and `meta.source` name the record.
     */
    readonly provisionalLiterals: Arr.NonEmptyReadonlyArray<string>
    /** The batch-scoped key of each file-set record of the record, in plan order. */
    readonly batchScopedKeys: Arr.NonEmptyReadonlyArray<string>
  }>
  implements RecordKeyed.Type, IncomingResource.Type, RecordDesignation.Type, FileSetMember.Type
{
  /** The record's own key: the one every later step answers with. */
  [RecordKeyed.symbol](): RecordKey.Type {
    return this.key
  }

  /** The resource Group settled for the record: `resource`. */
  [IncomingResource.symbol](): FhirResourceWithoutId {
    return this.resource
  }

  /** The designation Group settled for the record: `designation`. */
  [RecordDesignation.symbol](): string {
    return this.designation
  }

  /** The membership Group settled for the record: `membership`. */
  [FileSetMember.symbol](): FileSetMember.Membership {
    return this.membership
  }
}

/** An incoming record ({@link IncomingRecord}). */
type Type = IncomingRecord

/**
 * The order of one record's file-set records whose last is the one that
 * prevails: implied ones before decoded ones, then those with no `fileSetAsOf`
 * first and the rest from oldest to newest. A sort of them from plan
 * order (`Array.sort` is stable) leaves equal ones in plan order.
 *
 * @remarks
 * A decoded resource says more than an implied one does, however old it is.
 * Among equal ones the last wins, as a transaction bundle keeps the last
 * entry under one id.
 */
const leastToMostPrevailing: Order.Order<FileSetRecord.Type> = Order.combine(
  Order.mapInput(Order.boolean, ({ isImplied }) => !isImplied),
  Order.mapInput(Option.getOrder(DateTime.Order), ({ fileSetAsOf }) => fileSetAsOf)
)

/**
 * The resource `to` with identifiers added from the file-set records `from`:
 * its own first, then each qualified identifier a decoded one of them
 * carries and it lacks (`IdentifierUnion.union`); `to` itself for a type with
 * no `identifier` element.
 *
 * @remarks
 * Each file that brings a record may know it by other identifiers. Only one
 * file's resource becomes the record ({@link leastToMostPrevailing}), so
 * without this the identifiers only the other files know would be lost, and
 * with them the references that name the record by one and the server
 * search that finds it by one.
 */
const withIdentifiersAdded = ({
  to,
  from,
}: {
  /** The resource that gains the identifiers, keeping its own first. */
  readonly to: FhirResourceWithoutId
  /** The file-set records of the same incoming record; an implied one among them gives none. */
  readonly from: Arr.NonEmptyReadonlyArray<FileSetRecord.Type>
}): FhirResourceWithoutId =>
  hasIdentifier(to)
    ? {
        ...to,
        identifier: IdentifierUnion.union(
          to.identifier,
          from.filter(({ isImplied }) => !isImplied).map(({ resource }) => resource)
        ),
      }
    : to

/**
 * The record the file-set records of one key, in plan order, are: under
 * that key, what the one that prevails says of it
 * ({@link leastToMostPrevailing}), with every identifier, appearance,
 * provisional literal and batch-scoped key of them all.
 */
const fromFileSetRecordsOfOneKey = ({
  key,
  items: fileSetRecords,
}: Group<RecordKey.Type, FileSetRecord.Type>): Type => {
  const prevailing = Arr.lastNonEmpty(Arr.sort(fileSetRecords, leastToMostPrevailing))
  return new IncomingRecord({
    key,
    resource: withIdentifiersAdded({ to: prevailing.resource, from: fileSetRecords }),
    provisionalId: prevailing.provisionalId,
    designation: RecordDesignation.designationOf(prevailing),
    sourceUrl: prevailing.sourceUrl,
    membership: {
      appearances: Arr.flatMap(
        fileSetRecords,
        (fileSetRecord) => FileSetMember.membershipOf(fileSetRecord).appearances
      ),
      takenFrom: FileSetMember.takenFrom(prevailing),
    },
    provisionalLiterals: Arr.map(fileSetRecords, FileSetRecord.provisionalLiteralOf),
    batchScopedKeys: Arr.map(fileSetRecords, ({ batchScopedKey }) => batchScopedKey),
  })
}

/**
 * The incoming records `fileSetRecords` are, each where its first file-set
 * record is: file-set records with equal keys are one record
 * (`RecordKey.Type` says why), settled from them all
 * ({@link fromFileSetRecordsOfOneKey}).
 *
 * @param fileSetRecords - Every file-set record of the import, in plan order
 *
 * @remarks
 * The only place a record is made of file-set records.
 */
const incomingRecordsOf = (fileSetRecords: readonly FileSetRecord.Type[]): readonly Type[] =>
  groupInOrder(fileSetRecords, RecordKeyed.keyOf).map(fromFileSetRecordsOfOneKey)

/**
 * `record` on `subject`, or on no one, when it is a `MedicationDispense`; any
 * other record as it is. For Group alone, which reads who a fill is for from
 * records under other keys too (`settleMedicationDispenseSubjects`).
 */
const withMedicationDispenseSubject = (
  record: Type,
  subject: Option.Option<ReferenceType>
): Type => {
  const { resource } = record
  if (resource.resourceType !== 'MedicationDispense') return record
  return new IncomingRecord({
    key: record.key,
    resource: { ...resource, subject: Option.getOrNull(subject) },
    provisionalId: record.provisionalId,
    designation: record.designation,
    sourceUrl: record.sourceUrl,
    membership: record.membership,
    provisionalLiterals: record.provisionalLiterals,
    batchScopedKeys: record.batchScopedKeys,
  })
}

/** The id Place gave the record. */
const provisionalIdOf = (record: Type): ProvisionalId.Type => record.provisionalId

/**
 * The order records merge into one existing record in: decoded records
 * (`FileSetMember.isImplied` false) before implied records, so a sort keeping equal
 * records in place (`Array.sort` is stable) leaves each group in plan order.
 *
 * @remarks
 * A decoded record says more than an implied record does, and an implied record is
 * written only when something written names it, so no merge a decoded
 * record makes may wait on one. Plan order itself does
 * not change: only the order in which the records merging into one
 * existing record are merged. How new each record's file set is does not count
 * here: {@link leastToMostPrevailing} orders the file-set records of one
 * record, and these are different records.
 */
const mergeOrder: Order.Order<FileSetMember.Type> = Order.mapInput(
  Order.boolean,
  FileSetMember.isImplied
)

/**
 * `values` in merge order ({@link mergeOrder}), each a record or a value
 * that holds one: decoded records first, implied records after, each group in
 * the order `values` came in, which for values in plan order is plan order.
 */
const inMergeOrder = <A extends FileSetMember.Type>(values: readonly A[]): readonly A[] => {
  const [decoded, implied] = Arr.partition(values, FileSetMember.isImplied)
  return [...decoded, ...implied]
}

/** The URL a source served the record at. */
const sourceUrlOf = (record: Type): Option.Option<URL> => record.sourceUrl

/**
 * The literal reference Place gives the record, `<Type>/<id>` under its
 * provisional id ({@link provisionalIdOf}).
 *
 * @remarks
 * A record keyed by its source URL has an id minted in each file set that
 * brought it (`provisionalLiterals` lists them all); the record is under
 * the id of the file-set record that prevails.
 */
const provisionalLiteralOf = (record: Type): string =>
  IncomingResource.literalReferenceUnder(record, record.provisionalId.id)

/**
 * The literal reference an identity match of the record from an earlier import
 * sits under ({@link provisionalLiteralOf}), when its provisional id is
 * `Derived`.
 */
const literalReferenceIfDerived = (record: Type): Option.Option<string> =>
  Option.liftPredicate(provisionalLiteralOf(record), () => record.provisionalId._tag === 'Derived')

export {
  incomingRecordsOf,
  inMergeOrder,
  literalReferenceIfDerived,
  leastToMostPrevailing,
  mergeOrder,
  sourceUrlOf,
  provisionalIdOf,
  provisionalLiteralOf,
  withMedicationDispenseSubject,
}
export type { Type }
