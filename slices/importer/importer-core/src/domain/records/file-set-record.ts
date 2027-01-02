/**
 * A file-set record: one file set's record of an entity, as Place finished
 * it, before anything is chosen.
 *
 * @packageDocumentation
 */
import type { IdentifierAndReference, ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResourceWithId,
  type FhirResourceWithoutId,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  type DecodedFileSet,
  type FileImporter,
  FormatDecode,
  ProvisionalId,
  type FileSetId,
} from '@wildflowerhealthio/importer-fundamentals'
import { Data, type DateTime, Option } from 'effect'

import type { FormatKind } from '../../formats/index.ts'
import * as FileSetMember from './file-set-member.ts'
import * as IncomingResource from './incoming-resource.ts'
import * as RecordDesignation from './record-designation.ts'
import * as RecordKey from './record-key.ts'
import * as RecordKeyed from './record-keyed.ts'

/** What a file-set record is made of: every field of {@link FileSetRecord}. */
interface Parts {
  /** The id of the file set the file-set record came from. */
  readonly fileSetId: FileSetId.Type<FormatKind>
  /** The time its file set as a whole is as of (`DecodedFileSet.asOf`), however old the record itself is. */
  readonly fileSetAsOf: Option.Option<DateTime.Utc>
  /** The file-set record's batch-scoped key, unique within the batch. */
  readonly batchScopedKey: string
  /** The file-set record's designation (`RecordDesignation.Type`): the handle the plan shows it under when its resource gives no name. */
  readonly designation: string
  /** Whether the file-set record is implied, built from a reference to the record (`DecodedFileSet.RecordWithProvisionalId`'s `isImplied`): its file set names the record and does not hold it (`FileSetMember.Appearance`). */
  readonly isImplied: boolean
  readonly resource: FhirResourceWithoutId
  /** The URL a source served the record at (`DecodedRecord.Type`'s `sourceUrl`). */
  readonly sourceUrl: Option.Option<URL>
  /** The id the record's source keeps it under (`DecodedRecord.Type`'s `sourceRecordId`). */
  readonly sourceRecordId: Option.Option<IdentifierAndReference.QualifiedIdentifierType>
  /** The id Place gave the file-set record (`ProvisionalId`). */
  readonly provisionalId: ProvisionalId.Type
}

/**
 * One file set's record of an entity: the record as Place
 * finished it (placed, linked to its source files and stamped, its
 * references as decoded), detached, beside where it came from, how the plan
 * shows it, and the id Place gave it.
 *
 * @remarks
 * A class, so that it holds an incoming resource (`IncomingResource.Type`),
 * is record keyed (`RecordKeyed.Type`), holds a designation
 * (`RecordDesignation.Type`) and the file set it is in
 * (`FileSetMember.Type`), and only {@link fromRecordWithProvisionalId},
 * {@link fromSourceFile} and {@link withReferencesMapped} make one.
 */
class FileSetRecord
  extends Data.Class<Parts>
  implements IncomingResource.Type, RecordKeyed.Type, RecordDesignation.Type, FileSetMember.Type
{
  /** The file-set record's own resource. */
  [IncomingResource.symbol](): FhirResourceWithoutId {
    return this.resource
  }

  /**
   * The file-set record's key (`RecordKey.make`): what it is grouped by
   * (`RecordKey.Type`).
   */
  [RecordKeyed.symbol](): RecordKey.Type {
    return RecordKey.make({
      resourceType: this.resource.resourceType,
      sourceRecordId: this.sourceRecordId,
      sourceUrl: this.sourceUrl,
      batchScopedKey: this.batchScopedKey,
    })
  }

  /** The file-set record's own designation: `designation`. */
  [RecordDesignation.symbol](): string {
    return this.designation
  }

  /** The file-set record's one appearance: its file set, which holds the record unless the file-set record is implied. */
  [FileSetMember.symbol](): FileSetMember.Membership {
    return {
      appearances: [{ fileSetId: this.fileSetId, holds: !this.isImplied }],
      takenFrom: this.fileSetId,
    }
  }
}

/** A file-set record ({@link FileSetRecord}). */
type Type = FileSetRecord

/**
 * The file-set record with exactly these parts, taken as given. Place's two
 * makers ({@link fromRecordWithProvisionalId}, {@link fromSourceFile}) decide them; a
 * test that needs a file-set record of its own making builds it here.
 */
const fromParts = (parts: Parts): Type => new FileSetRecord(parts)

/**
 * A record's designation (`RecordDesignation.Type`), the one handle every
 * record of a set is reviewed under, read off its provisional id: for a
 * record with a derived id, the literal reference Place writes it under,
 * `<Type>/<id>`; for one with a minted id, which changes on every
 * re-decode, its type and its batch-scoped key,
 * `<Type> (<batchScopedKey>)`.
 */
const designationUnder = (
  resourceType: FhirResourceWithoutId['resourceType'],
  provisionalId: ProvisionalId.Type,
  batchScopedKey: string
): string =>
  ProvisionalId.match(provisionalId, {
    Derived: (derived) => ProvisionalId.literalReference(resourceType, derived),
    Minted: () => `${resourceType} (${batchScopedKey})`,
  })

/**
 * The file-set record of `placed`, a record of the file set of `fileSetId`, as Place finished it:
 * keyed by its batch-scoped key, `keyPrefix` before its file-set-scoped key
 * (`FormatDecode.batchScopedKey`), and
 * designated by {@link designationUnder}.
 *
 * @param fileSetId - The id of the file set the record came from
 * @param fileSetAsOf - The time that file set is as of (`DecodedFileSet.asOf`)
 * @param keyPrefix - What every batch-scoped key of the file set starts with (`FileSet.keyPrefixOf`)
 * @param placed - The record as `DecodedFileSet.recordsWithProvisionalIdsOf` placed it, beside its provisional id
 * @param finishedResource - The record's resource under its provisional id, as the
 *   format's hooks linked it and Place stamped it
 */
const fromRecordWithProvisionalId = (
  fileSetId: FileSetId.Type<FormatKind>,
  fileSetAsOf: Option.Option<DateTime.Utc>,
  keyPrefix: string,
  {
    fileSetScopedKey,
    resource,
    sourceUrl,
    sourceRecordId,
    provisionalId,
    isImplied,
  }: DecodedFileSet.RecordWithProvisionalId,
  finishedResource: FhirResourceWithId
): Type => {
  const batchScopedKey = FormatDecode.batchScopedKey(keyPrefix, fileSetScopedKey)
  return new FileSetRecord({
    fileSetId,
    fileSetAsOf,
    batchScopedKey,
    designation: designationUnder(resource.resourceType, provisionalId, batchScopedKey),
    isImplied,
    resource: { ...finishedResource, id: null },
    sourceUrl,
    sourceRecordId,
    provisionalId,
  })
}

/**
 * The file-set record of the source file one picked file of the file set of `fileSetId` is
 * stored as, as Place finished it (minted, carrying what the file
 * identified itself as, linked to the set's records), its content-derived id
 * its provisional id.
 */
const fromSourceFile = (
  fileSetId: FileSetId.Type<FormatKind>,
  fileSetAsOf: Option.Option<DateTime.Utc>,
  { pickedFile, sourceFile }: FileImporter.PickedSourceFile
): Type =>
  new FileSetRecord({
    fileSetId,
    fileSetAsOf,
    batchScopedKey: FormatDecode.sourceFileKey(pickedFile),
    designation: pickedFile.fileName,
    isImplied: false,
    resource: { ...sourceFile, id: null },
    sourceUrl: Option.none(),
    sourceRecordId: Option.none(),
    provisionalId: ProvisionalId.Derived({ id: sourceFile.id }),
  })

/**
 * `fileSetRecord` with `rewrite` applied to every reference its resource
 * holds (`ResourceReferences.mapReferences`), and nothing else of it
 * changed; `fileSetRecord` itself when no reference changes. For Group
 * alone, which puts a reference by an identifier several records share on
 * the one its file set means (`settleSharedIdentifierReferences`).
 */
const withReferencesMapped = (
  fileSetRecord: Type,
  rewrite: (reference: ReferenceType) => ReferenceType
): Type => {
  const resource = ResourceReferences.mapReferences(fileSetRecord.resource, rewrite)
  return resource === fileSetRecord.resource
    ? fileSetRecord
    : new FileSetRecord({
        fileSetId: fileSetRecord.fileSetId,
        fileSetAsOf: fileSetRecord.fileSetAsOf,
        batchScopedKey: fileSetRecord.batchScopedKey,
        designation: fileSetRecord.designation,
        isImplied: fileSetRecord.isImplied,
        resource,
        sourceUrl: fileSetRecord.sourceUrl,
        sourceRecordId: fileSetRecord.sourceRecordId,
        provisionalId: fileSetRecord.provisionalId,
      })
}

/** The literal reference Place gives `fileSetRecord`, `<Type>/<id>` under its provisional id. */
const provisionalLiteralOf = ({ resource, provisionalId }: Type): string =>
  ProvisionalId.literalReference(resource.resourceType, provisionalId)

export {
  fromParts,
  fromRecordWithProvisionalId,
  fromSourceFile,
  provisionalLiteralOf,
  withReferencesMapped,
}
export type { Parts, Type }
