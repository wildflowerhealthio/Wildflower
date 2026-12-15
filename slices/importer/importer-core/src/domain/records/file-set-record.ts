/**
 * A file-set record: one copy of a record, as one file set of an import brought
 * it through Place, before anything is chosen.
 *
 * @packageDocumentation
 */
import type { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  type DecodedFileSet,
  type FileImporter,
  FormatDecode,
  ProvisionalId,
} from '@wildflowerhealthio/importer-fundamentals'
import { Data, Option } from 'effect'

import type { FormatKind } from '../../formats/index.ts'
import * as FileSetMember from './file-set-member.ts'
import * as IncomingResource from './incoming-resource.ts'
import * as RecordDesignation from './record-designation.ts'
import * as RecordKey from './record-key.ts'
import * as RecordKeyed from './record-keyed.ts'

/** What a file-set record is made of: every field of {@link FileSetRecord}. */
interface Parts {
  /**
   * The id of the file set the copy came from: a `FileSet.Id`, spelled
   * `FormatDecode.Id` because `records/` comes before `batch/`.
   */
  readonly fileSetId: FormatDecode.Id<FormatKind>
  /** The copy's importer-assigned key, unique within the batch. */
  readonly importerAssignedKey: string
  /** The copy's designation (`RecordDesignation.Type`): the handle the plan shows it under when its resource gives no name. */
  readonly designation: string
  /** Whether the copy is a placeholder, built from a reference to the record (`DecodedFileSet.RecordWithProvisionalId`'s `isPlaceholder`): its file set names the record and does not hold it (`FileSetMember.Appearance`). */
  readonly isPlaceholder: boolean
  readonly resource: DetachedResource.Type
  /** The URL a source served the record at (`DecodedRecord.Type`'s `sourceUrl`). */
  readonly sourceUrl: Option.Option<URL>
  /** The id Place gave the copy (`ProvisionalId`). */
  readonly provisionalId: ProvisionalId.Type
}

/**
 * One copy of a record, from one file set: the record as Place
 * finished it (placed, linked to its source files and stamped, its
 * references as decoded), detached, beside where it came from, how the plan
 * shows it, and the id Place gave it.
 *
 * @remarks
 * A class, so that it holds an incoming resource (`IncomingResource.Type`),
 * is record keyed (`RecordKeyed.Type`), holds a designation
 * (`RecordDesignation.Type`) and the file set it is in
 * (`FileSetMember.Type`), and only {@link fromRecordWithProvisionalId} and
 * {@link fromSourceFile} make one.
 */
class FileSetRecord
  extends Data.Class<Parts>
  implements IncomingResource.Type, RecordKeyed.Type, RecordDesignation.Type, FileSetMember.Type
{
  /** The copy's own resource. */
  [IncomingResource.symbol](): DetachedResource.Type {
    return this.resource
  }

  /**
   * The key of the record the copy is a copy of (`RecordKey.make`): copies
   * with equal keys are one record.
   */
  [RecordKeyed.symbol](): RecordKey.Type {
    return RecordKey.make({
      resource: this.resource,
      sourceUrl: this.sourceUrl,
      importerAssignedKey: this.importerAssignedKey,
    })
  }

  /** The copy's own designation: `designation`. */
  [RecordDesignation.symbol](): string {
    return this.designation
  }

  /** The copy's one appearance: its file set, which holds the record unless the copy is a placeholder. */
  [FileSetMember.symbol](): FileSetMember.Membership {
    return {
      appearances: [{ fileSetId: this.fileSetId, holds: !this.isPlaceholder }],
      takenFrom: this.fileSetId,
    }
  }
}

/** A file-set record ({@link FileSetRecord}). */
type Type = FileSetRecord

/**
 * The file-set record with exactly these parts, taken as given. Place's two
 * makers ({@link fromRecordWithProvisionalId}, {@link fromSourceFile}) decide them; a
 * test that needs a copy of its own making builds it here.
 */
const fromParts = (parts: Parts): Type => new FileSetRecord(parts)

/**
 * A record's designation (`RecordDesignation.Type`), the one handle every
 * record of a set is reviewed under, read off its provisional id: for a keyed record, the literal reference Place
 * writes it under, `<Type>/<id>`, its derived id; for a keyless record, whose
 * minted id changes on every re-decode, its type and its importer-assigned key, `<Type>
 * (<importerAssignedKey>)`.
 */
const designationUnder = (
  resourceType: DetachedResource.Type['resourceType'],
  provisionalId: ProvisionalId.Type,
  importerAssignedKey: string
): string =>
  ProvisionalId.match(provisionalId, {
    Derived: (derived) => ProvisionalId.literalReference(resourceType, derived),
    Minted: () => `${resourceType} (${importerAssignedKey})`,
  })

/**
 * The copy of a record of the file set of `fileSetId`, as Place finished it:
 * keyed by its importer-assigned key, `keyPrefix` before its local key
 * (`FormatDecode.importerAssignedKey`), and
 * designated by {@link designationUnder}.
 *
 * @param fileSetId - The id of the file set the record came from
 * @param keyPrefix - What every importer-assigned key of the file set starts with (`FileSet.keyPrefixOf`)
 * @param placed - The record as `DecodedFileSet.recordsWithProvisionalIdsOf` placed it, beside its provisional id
 * @param finishedResource - The record's resource under its provisional id, as the
 *   format's hooks linked it and Place stamped it
 */
const fromRecordWithProvisionalId = (
  fileSetId: FormatDecode.Id<FormatKind>,
  keyPrefix: string,
  { record, provisionalId, isPlaceholder }: DecodedFileSet.RecordWithProvisionalId,
  finishedResource: FhirResourceWithId
): Type => {
  const importerAssignedKey = FormatDecode.importerAssignedKey(keyPrefix, record.localKey)
  return new FileSetRecord({
    fileSetId,
    importerAssignedKey,
    designation: designationUnder(record.resource.resourceType, provisionalId, importerAssignedKey),
    isPlaceholder,
    resource: { ...finishedResource, id: null },
    sourceUrl: record.sourceUrl,
    provisionalId,
  })
}

/**
 * The copy of the source file one picked file of the file set of `fileSetId` is
 * stored as, as Place finished it (minted, carrying what the file
 * identified itself as, linked to the set's records), its content-derived id
 * its provisional id.
 */
const fromSourceFile = (
  fileSetId: FormatDecode.Id<FormatKind>,
  { pickedFile, sourceFile }: FileImporter.PickedSourceFile
): Type =>
  new FileSetRecord({
    fileSetId,
    importerAssignedKey: FormatDecode.sourceFileKey(pickedFile),
    designation: pickedFile.fileName,
    isPlaceholder: false,
    resource: { ...sourceFile, id: null },
    sourceUrl: Option.none(),
    provisionalId: ProvisionalId.Derived({ id: sourceFile.id }),
  })

/** The literal reference Place gives `copy`, `<Type>/<id>` under its provisional id. */
const provisionalLiteralOf = ({ resource, provisionalId }: Type): string =>
  ProvisionalId.literalReference(resource.resourceType, provisionalId)

export { fromParts, fromRecordWithProvisionalId, fromSourceFile, provisionalLiteralOf }
export type { Parts, Type }
