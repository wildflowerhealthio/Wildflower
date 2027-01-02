// SKETCH (source files). A new file: signatures only, nothing here runs.
/**
 * How a picked file's bytes sit in a `DocumentReference`, and how a stored
 * document is known for a file that can be picked again.
 *
 * @remarks
 * Both halves are here because they are one decision: the server's list of
 * stored files reads back what every format's decode wrote. It is no
 * builder. A format's decode writes its source file's `DocumentReference`
 * as it writes its Patient, and calls these for the parts every format
 * must write alike. Nothing here is run over a format's records.
 *
 * @packageDocumentation
 */
import type { CodeableConcept, IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type { DocumentReference } from '@wildflowerhealthio/fhir-r4/resources'
import type { Either, Option, ParseResult } from 'effect'

import type * as PickedFile from './picked-file.ts'

/** A source file as a decode writes it: a `DocumentReference` with no id yet. */
type Decoded = WithoutId<DocumentReference.Type>

/** A source file as stored: a `DocumentReference` under its id. */
type Stored = WithMandatoryId<DocumentReference.Type>

// What a decode calls.

/**
 * The category every format's source files carry, whatever the format: the
 * one thing that marks a stored document as a file that was imported and
 * can be picked again. A format says what kind of file it is in `type`,
 * with its own coding.
 */
declare const category: CodeableConcept.Type

/**
 * The `content` of the source file that stores `pickedFile`: one attachment
 * holding its bytes, their hash and size, its name as `title`, and
 * `contentType`.
 */
declare const contentOf: (
  pickedFile: PickedFile.WithContentHash,
  contentType: string
) => DocumentReference.Type['content']

/** The hash of `pickedFile`'s bytes as an identifier: the same for the same bytes, whatever the file is called. */
declare const contentHashIdentifierOf: (
  pickedFile: PickedFile.WithContentHash
) => IdentifierAndReference.QualifiedIdentifierType

/**
 * The id `sourceFile` is written under when it is added as new: the one its
 * key derives (`ProvisionalId.derived`), `None` when it has no key.
 *
 * @remarks
 * For the two places a decode must say a source file's id before anything
 * has one: `MetaSource.referenceTo`, and a field that holds the id as text
 * (DICOM's `gridfsFileId`). How an id is derived stays in `ProvisionalId`.
 */
declare const idWhenAddedOf: (sourceFile: Decoded) => Option.Option<string>

// What a reader of stored documents calls (the server's list of stored files).

/** The `system|code` search token stored source files are found by. */
declare const categoryToken: string

/** Whether a stored `DocumentReference` is a source file: it carries {@link category}. */
declare const isSourceFile: (resource: DocumentReference.Type) => boolean

/**
 * The file `stored` holds, as it was picked: its name and bytes off the
 * attachment {@link contentOf} wrote, and no modified time, which a source
 * file does not keep. A `ParseError` for a document with no inline data.
 */
declare const namedBytesOf: (
  stored: Stored
) => Either.Either<PickedFile.NamedBytes, ParseResult.ParseError>

export {
  category,
  categoryToken,
  contentHashIdentifierOf,
  contentOf,
  idWhenAddedOf,
  isSourceFile,
  namedBytesOf,
}
export type { Decoded, Stored }
