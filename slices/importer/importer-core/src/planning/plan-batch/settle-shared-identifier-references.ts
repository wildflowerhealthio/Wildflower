/**
 * Settle shared-identifier references: a reference by an identifier several
 * records of an import share is put on the one of them its own file set has.
 *
 * @packageDocumentation
 */
import { LogicalReference, ResourceReferences } from '@wildflowerhealthio/fhir-r4/resources'
import type { FileSetId } from '@wildflowerhealthio/importer-fundamentals'
import { onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, HashMap, Option, pipe } from 'effect'

import { FileSetMember, FileSetRecord, IncomingRecord } from '../../domain/index.ts'
import type { FormatKind } from '../../formats/index.ts'
import type { CarriedIdentifier } from './locate-references.ts'

/**
 * The one of `contenders` the file set of `fileSetId` means by an identifier
 * they share: the only one it holds, or, when it holds none, the only one it
 * names (`FileSetMember.Appearance`). `None` when it has none of them, or
 * more than one.
 */
const contenderOfFileSet = (
  contenders: readonly IncomingRecord.Type[],
  fileSetId: FileSetId.Type<FormatKind>
): Option.Option<IncomingRecord.Type> => {
  const held = contenders.filter((record) => FileSetMember.heldBy(record).includes(fileSetId))
  const named = contenders.filter((record) => FileSetMember.memberOf(record).includes(fileSetId))
  return onlyElement(Arr.isNonEmptyReadonlyArray(held) ? held : named)
}

/**
 * `fileSetRecords` with each reference by an identifier several records
 * share (`sharedIdentifiers`) put on the one of them its own file set has
 * ({@link contenderOfFileSet}): the reference gains that record's provisional
 * literal, and keeps its `type`, `identifier` and `display`. A file set that
 * has none of them, or more than one, leaves its reference as it is.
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
 * names a person only other files hold says nothing of which of them it
 * means, so its reference is left naming none.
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
  if (Arr.isEmptyReadonlyArray(sharedIdentifiers)) return fileSetRecords

  const contendersByLogicalReference = HashMap.fromIterable(
    sharedIdentifiers.map(
      ({ logicalReference, contenders }) =>
        [LogicalReference.key(logicalReference), contenders] as const
    )
  )
  return fileSetRecords.map((fileSetRecord) => {
    const resource = ResourceReferences.mapReferences(fileSetRecord.resource, (heldReference) =>
      pipe(
        LogicalReference.tryFromReference(heldReference),
        Option.flatMap((unlinkedReference) =>
          HashMap.get(contendersByLogicalReference, LogicalReference.key(unlinkedReference))
        ),
        Option.flatMap((contenders) => contenderOfFileSet(contenders, fileSetRecord.fileSetId)),
        Option.map((named) => ({
          ...heldReference,
          reference: IncomingRecord.provisionalLiteralOf(named),
        })),
        Option.getOrElse(() => heldReference)
      )
    )
    return resource === fileSetRecord.resource
      ? fileSetRecord
      : FileSetRecord.withReferencesOf(fileSetRecord, resource)
  })
}

export { settleSharedIdentifierReferences }
