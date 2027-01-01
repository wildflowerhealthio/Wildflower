/**
 * SKETCH (source files). New file. Nothing here compiles or runs.
 *
 * A source file: the `DocumentReference` that stores one picked file's
 * bytes. Each format's decode makes its own, as decoded records of the file
 * set, and from there on they are records like any other. Nothing after the
 * decode knows a source file from a prescription.
 *
 * @remarks
 * What follows from "a record like any other":
 *
 * - **Its id** is derived as any record's is, from its own id at its source
 *   (`DecodedRecord.sourceRecordId` once the joining change is in, the first
 *   identifier until then). {@link of} gives it the identifier
 *   `<format coding system>|<content hash>:<file name>`, which derives the id
 *   a source file has today, so a file stored by an earlier import is still
 *   updated, not stored twice.
 * - **What it points at** (`subject`, `context.related`, `author`, `date`,
 *   anything else) is written by the decode, naming the set's other records
 *   as its records name each other. The plan lands those references with all
 *   the others, so a source file's `subject` goes where its Patient goes:
 *   into a combined record, or onto the server's.
 * - **How many there are** is the decode's choice. One for each picked file
 *   is the ordinary case. A format may store a file once for each patient it
 *   names ({@link Config.storedFor}), or leave a file out.
 * - **Which file a record was read from** is said by the decode:
 *   {@link readFrom} writes `meta.source` and the decode calls it on the
 *   records it chooses. The plan already lands `meta.source` as a reference
 *   (`ReferenceTable`, `RecordKeyIndex`).
 * - **On the plan page** it is a `DocumentReference` row of its file set's
 *   section, named by its `description`, ticked and unticked like any row.
 *
 * @packageDocumentation
 */
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type { DocumentReference } from '@wildflowerhealthio/fhir-r4/resources'
import type { Option } from 'effect'

import type * as DecodedRecord from './decoded-record.ts'
import type * as MetaSource from './meta-source.ts'
import type * as PickedFile from './picked-file.ts'

/**
 * What a decode says of one source file beyond the bytes: everything a
 * format knows about the file it read.
 */
interface Config {
  /**
   * What tells this source file from the others its picked file is stored
   * as, and so part of its identifier and id: the person it is stored for,
   * say, as that person's own id at the source. `None` for a picked file
   * stored once, whose id is then the one it has today.
   */
  readonly storedFor: Option.Option<string>
  /**
   * The fields the format fills in: `subject`, `context`, `author`, `date`,
   * `description`, `masterIdentifier` (DICOM: the SOP Instance UID),
   * `securityLabel`. References are written as the set's records write
   * theirs. Laid over what {@link of} builds, so a format states only what
   * it knows.
   */
  readonly fields: Partial<
    Pick<
      DocumentReference.Type,
      | 'author'
      | 'context'
      | 'date'
      | 'description'
      | 'masterIdentifier'
      | 'securityLabel'
      | 'subject'
    >
  >
}

/**
 * The decoded record of the source file `pickedFile` is stored as: a
 * `DocumentReference` tagged with `format`'s coding, holding the file's
 * bytes, hash, size and name, with `config.fields` laid over it.
 *
 * Its `fileSetScopedKey` is `source-file/<file name>`, with `storedFor`
 * after it when stated, which is the key it has today.
 *
 * The one helper every format shares. A format that wants a source file of
 * another shape writes the `DocumentReference` itself; nothing reads this
 * module to recognize one.
 */
declare const of: (
  pickedFile: PickedFile.WithContentHash,
  format: PickedFile.FormatValue,
  config: Config
) => DecodedRecord.Type

/** The identifier {@link of} gives a source file, which its id is derived from. */
declare const identifierOf: (
  pickedFile: PickedFile.WithContentHash,
  format: PickedFile.FormatValue,
  storedFor: Option.Option<string>
) => IdentifierAndReference.QualifiedIdentifierType

/**
 * The `meta.source` that names `sourceFile`, under the id Place will derive
 * for it. For a field that holds a source file's id as text and is no
 * reference, so nothing lands it: DICOM's `gridfsFileId`.
 */
declare const referenceTo: (sourceFile: DecodedRecord.Type) => MetaSource.Reference

/** `record` with its `meta.source` naming `sourceFile`: the file it was read from. */
declare const readFrom: (
  sourceFile: DecodedRecord.Type
) => (record: DecodedRecord.Type) => DecodedRecord.Type

export { identifierOf, of, readFrom, referenceTo }
export type { Config }
