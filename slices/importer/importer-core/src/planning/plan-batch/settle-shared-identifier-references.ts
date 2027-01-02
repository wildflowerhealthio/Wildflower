/**
 * Settle shared-identifier references: a reference by an identifier several
 * records of an import share is put on the one of them the file set that
 * states it means.
 *
 * @packageDocumentation
 */
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import { LogicalReference, ResourceReferences } from '@wildflowerhealthio/fhir-r4/resources'
import type { FileSetId } from '@wildflowerhealthio/importer-fundamentals'
import { groupInOrder, onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, HashMap, Option, pipe } from 'effect'

import {
  FileSetMember,
  FileSetRecord,
  IncomingRecord,
  IncomingResource,
  type RecordKey,
  RecordKeyed,
} from '../../domain/index.ts'
import type { FormatKind } from '../../formats/index.ts'
import type { CarriedIdentifier } from './locate-references.ts'

/** The records that share each shared identifier, by the `LogicalReference.key` of the reference by it. */
type ContendersByLogicalReference = HashMap.HashMap<
  LogicalReference.Key,
  Arr.NonEmptyReadonlyArray<IncomingRecord.Type>
>

/**
 * The one of `contenders`, the records that share an identifier, the file
 * set of `fileSetId` means by it. The first of these that finds any:
 *
 * 1. The contenders it holds: the only one, and none when it holds several.
 * 2. The contenders only it and other file sets name, held by none
 *    (`FileSetMember.isImplied`), that it names: the only one.
 * 3. The contenders any file set holds: the only one. A file set that says
 *    nothing of its own means the one record the import holds.
 */
const contenderMeantBy = (
  fileSetId: FileSetId.Type<FormatKind>,
  contenders: readonly IncomingRecord.Type[]
): Option.Option<IncomingRecord.Type> => {
  const heldHere = contenders.filter((record) => FileSetMember.heldBy(record).includes(fileSetId))
  if (Arr.isNonEmptyReadonlyArray(heldHere)) return onlyElement(heldHere)

  const [held, implied] = Arr.partition(contenders, FileSetMember.isImplied)
  const impliedHere = implied.filter((record) => FileSetMember.memberOf(record).includes(fileSetId))
  return onlyElement(Arr.isNonEmptyReadonlyArray(impliedHere) ? impliedHere : held)
}

/** The logical reference `heldReference` is, when it is by an identifier several records share; beside those records. */
const sharedReferenceOf = (
  contendersByLogicalReference: ContendersByLogicalReference,
  heldReference: ReferenceType
): Option.Option<{
  readonly key: LogicalReference.Key
  readonly contenders: Arr.NonEmptyReadonlyArray<IncomingRecord.Type>
}> =>
  pipe(
    LogicalReference.tryFromReference(heldReference),
    Option.map(LogicalReference.key),
    Option.flatMap((key) =>
      Option.map(HashMap.get(contendersByLogicalReference, key), (contenders) => ({
        key,
        contenders,
      }))
    )
  )

/**
 * The record each shared reference the copy of `fileSetId` holds is settled
 * on, by `LogicalReference.key`: the one record the copies of its record
 * mean by it ({@link contenderMeantBy}). A copy that means none has no say.
 * A reference none of them means any by is absent. So is one they mean
 * different records by, unless no file set holds any of those
 * (`FileSetMember.isImplied`): the copies are one source record naming one
 * person, each file set has its own record of whom it names, and the copy
 * is settled on its own.
 *
 * @param copies - The file-set records of one record
 */
const settledByLogicalReference = (
  contendersByLogicalReference: ContendersByLogicalReference,
  copies: Arr.NonEmptyReadonlyArray<FileSetRecord.Type>,
  fileSetId: FileSetId.Type<FormatKind>
): HashMap.HashMap<LogicalReference.Key, IncomingRecord.Type> => {
  const meantByCopies = copies.flatMap((copy) =>
    Arr.filterMap(ResourceReferences.collect(IncomingResource.resourceOf(copy)), ({ reference }) =>
      Option.flatMap(
        sharedReferenceOf(contendersByLogicalReference, reference),
        ({ key, contenders }) =>
          Option.map(contenderMeantBy(copy.fileSetId, contenders), (meant) => ({
            key,
            meant,
            isOfThisCopy: copy.fileSetId === fileSetId,
          }))
      )
    )
  )
  return HashMap.fromIterable(
    Arr.filterMap(
      groupInOrder(meantByCopies, ({ key }) => key),
      ({ key, items }) =>
        pipe(
          onlyElement(
            Arr.dedupeWith(
              Arr.map(items, ({ meant }) => meant),
              RecordKeyed.sameKey
            )
          ),
          Option.orElse(() =>
            items.every(({ meant }) => FileSetMember.isImplied(meant))
              ? Option.map(
                  Arr.findFirst(items, ({ isOfThisCopy }) => isOfThisCopy),
                  ({ meant }) => meant
                )
              : Option.none()
          ),
          Option.map((settledOn) => [key, settledOn] as const)
        )
    )
  )
}

/**
 * `fileSetRecords` with each reference by an identifier several records
 * share (`sharedIdentifiers`) put on the one of them its file set means
 * ({@link contenderMeantBy}): the reference gains that record's provisional
 * literal, and keeps its `type`, `identifier` and `display`. A record
 * several file sets bring is put on the one record its copies mean, a copy
 * that means none having no say. A reference no copy means any record by is
 * left as it is, and so is one they mean different records by when a file
 * set holds any of those ({@link settledByLogicalReference}).
 *
 * @param sharedIdentifiers - The identifiers several records of the import
 *   share (`sharedIdentifiersAmong`)
 * @param fileSetRecords - Every file-set record of the import, in plan order
 *
 * @remarks
 * A file means its own record by a number it writes on both. So two labs'
 * results that name their patient by one health card number are each on
 * that lab's own Patient, and go where it goes: into one record when the
 * reviewer says the two are one person, and to two when not. A file that
 * states a number two other files each hold someone under, and neither
 * holds nor names anyone by it itself, says nothing of which of them it
 * means, so its reference is left naming none.
 *
 * Every copy of a record is asked, not the one that prevails alone, so
 * which files are newer, or picked first, never decides whose a record is.
 * Two captures of one prescription that each name its prescriber by a
 * printed name are the exception: each has an implied Practitioner of its
 * own, both are the one doctor the prescription names, and the record
 * references the one its prevailing copy names. Left unsettled, it
 * referenced neither, so neither doctor was written.
 *
 * It is done here, on each file set's own record and before anything reads
 * a reference, since only here is it known which file set states a
 * reference. Once the reference holds the literal, it names that record
 * wherever it is copied to: a fill's `subject` taken from its prescription,
 * a record combined from several.
 */
const settleSharedIdentifierReferences = (
  sharedIdentifiers: readonly CarriedIdentifier[],
  fileSetRecords: readonly FileSetRecord.Type[]
): readonly FileSetRecord.Type[] => {
  const contendersByLogicalReference: ContendersByLogicalReference = HashMap.fromIterable(
    sharedIdentifiers.map(
      ({ logicalReference, contenders }) =>
        [LogicalReference.key(logicalReference), contenders] as const
    )
  )
  const copiesByRecord: HashMap.HashMap<
    RecordKey.Type,
    Arr.NonEmptyReadonlyArray<FileSetRecord.Type>
  > = HashMap.fromIterable(
    groupInOrder(fileSetRecords, RecordKeyed.keyOf).map(
      ({ key, items: copies }) => [key, copies] as const
    )
  )
  return fileSetRecords.map((fileSetRecord) => {
    const settled = HashMap.get(copiesByRecord, RecordKeyed.keyOf(fileSetRecord)).pipe(
      Option.map((copies) =>
        settledByLogicalReference(contendersByLogicalReference, copies, fileSetRecord.fileSetId)
      ),
      Option.getOrElse(() => HashMap.empty<LogicalReference.Key, IncomingRecord.Type>())
    )
    return HashMap.isEmpty(settled)
      ? fileSetRecord
      : FileSetRecord.withReferencesMapped(fileSetRecord, (heldReference) =>
          pipe(
            LogicalReference.tryFromReference(heldReference),
            Option.flatMap((unlinkedReference) =>
              HashMap.get(settled, LogicalReference.key(unlinkedReference))
            ),
            Option.map((settledOn) => ({
              ...heldReference,
              reference: IncomingRecord.provisionalLiteralOf(settledOn),
            })),
            Option.getOrElse(() => heldReference)
          )
        )
  })
}

export { settleSharedIdentifierReferences }
