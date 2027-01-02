/**
 * The one value every picker source converges on and every format's `decode`
 * receives — a file's id, its name and its raw bytes — together with the
 * coding constants one format tags its source files with and the codec that stores
 * a pick as the FHIR `DocumentReference` it is stored as, and reads it back.
 *
 * @remarks
 * Bytes rather than text so the picker stays format-blind: a HAR decodes
 * UTF-8 JSON, a PDF decodes binary. The id is minted once, where the batch is
 * read (`importer-core`'s `claimPicks`), so everything keyed by it survives a
 * settings re-decode, which hands the same files back.
 *
 * The codec is written once here rather than per format, and the per-format
 * constants reach it as a {@link Format} service: {@link FromDocumentReference}
 * carries that requirement in its `R`, and the two places that discharge it are
 * `importer-core`'s Place step (for every source file it mints) and the
 * shell's read of the server's source-file list.
 *
 * @packageDocumentation
 */

import { type WithMandatoryId, withMandatoryId } from '@wildflowerhealthio/fhir-r4/data-types'
import { joinIdComponents, localResourceId } from '@wildflowerhealthio/fhir-r4/identity'
import { DocumentReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Context, type DateTime, Effect, Encoding, type Option, ParseResult, Schema } from 'effect'
import type * as FhirR4 from 'fhir/r4.d.ts'

import { type ContentHash, sha256Base64 } from './sha256.ts'

/**
 * A named blob of bytes — the part of a {@link Type | picked file} that a step
 * which does not yet have an id for it holds.
 *
 * @remarks
 * Named so every picker source (the local file picker, the server list's
 * fetch), `FormatDetector.claiming` and `importer-core`'s `claimPicks` all
 * spell one shape instead of three structural copies of it.
 */
interface NamedBytes {
  /** The file's name, for display and for the source file's attachment title. */
  readonly fileName: string
  /** The file's raw bytes, exactly as they were read. */
  readonly bytes: Uint8Array
  /**
   * The file's modified time on the reviewer's device; `None` for one picked
   * off the server, whose stored source file keeps no such time.
   */
  readonly lastModified: Option.Option<DateTime.Utc>
}

/**
 * A file chosen from one of the picker's sources, with the id its batch gave
 * it.
 *
 * @remarks
 * The id is assigned in exactly one place — `importer-core`'s `claimPicks`,
 * over the whole batch in pick order — so every batch-scoped key and unreadable
 * row derived from it is stable across a settings re-decode.
 */
interface Type extends NamedBytes {
  /** Distinguishes this pick from every other in the batch it was read in. */
  readonly id: string
}

/**
 * A {@link Type | picked file} with its content hash: the SHA-256 of its
 * bytes, which its source file is minted under.
 *
 * @remarks
 * `importer-core`'s `claimPicks` hashes every pick of a batch once, and the
 * pick carries its hash through its format's decode and every settings
 * re-read after, so nothing past the claim hashes it again.
 */
interface WithContentHash extends Type {
  readonly contentHash: ContentHash
}

/**
 * `pickedFile` with the content hash of its bytes, computed now so that
 * nothing after the claim, the mint included, hashes it again.
 *
 * @remarks
 * A runtime that cannot digest is a defect: it could mint no source file
 * either.
 */
const precomputeContentHash = (pickedFile: Type): Effect.Effect<WithContentHash> =>
  Effect.map(Effect.orDie(sha256Base64(pickedFile.bytes)), (contentHash) => ({
    ...pickedFile,
    contentHash,
  }))

/** A `system`/`code` pair — the axis one format's source files are tagged on. */
interface Coding {
  readonly system: string
  readonly code: string
}

/**
 * The per-format constants the codec is parameterised by: which coding an
 * source file is tagged with, what its attachment claims to be, and how its
 * description reads.
 */
interface FormatValue {
  readonly coding: Coding
  readonly contentType: string
  readonly securityLabel?: readonly Coding[] | undefined
  readonly descriptionPrefix: string
}

/**
 * One format's {@link FormatValue}, as the service {@link FromDocumentReference}
 * requires.
 *
 * @remarks
 * `importer-core`'s Place step provides it around every source file it mints
 * for one format, and the shell provides it at its read of a stored source file. No other
 * production code does — which is what keeps the constants an importer lists
 * and the constants its source files are written under the same copy.
 */
class Format extends Context.Tag('importer-fundamentals/PickedFile.Format')<
  Format,
  FormatValue
>() {}

/** The `system|code` search token one format's source files are found by. */
const categoryToken = (format: FormatValue): string =>
  `${format.coding.system}|${format.coding.code}`

/** Whether a `DocumentReference` off the server is one of this format's source files. */
const isSourceFile =
  (format: FormatValue) =>
  (resource: DocumentReference.Type): boolean =>
    resource.category.some((category) =>
      category.coding.some(
        (one) => one.system?.toString() === format.coding.system && one.code === format.coding.code
      )
    )

const IdSchema = Schema.NonEmptyString.pipe(Schema.pattern(/^[A-Za-z0-9\-.]{1,64}$/u)).annotations({
  identifier: `ImportPickedFileId`,
  description: `FHIR resource id of a stored pick; deterministic in the file hash and name.`,
})

/**
 * The picked file as a value: what {@link FromDocumentReference} decodes to,
 * and the shape every field of it is validated against.
 */
const ValueSchema = Schema.Struct({
  // A plain string, not {@link IdSchema}: a picked file's id is the batch slot
  // `claimPicks` stamped it with (`0:report.pdf`), which the mint ignores — only
  // an id *read back off a stored source file* is a FHIR resource id.
  id: Schema.NonEmptyString,
  fileName: Schema.NonEmptyString,
  bytes: Schema.Uint8ArrayFromSelf,
  lastModified: Schema.OptionFromSelf(Schema.DateTimeUtcFromSelf),
})

/**
 * A picked file read back off a stored source file: its strings off the
 * attachment, and no modified time, which a source file does not keep.
 */
const StoredFieldsSchema = Schema.Struct({
  id: IdSchema,
  fileName: Schema.NonEmptyString,
  bytes: Schema.Uint8ArrayFromBase64,
  lastModified: Schema.optionalWith(Schema.DateTimeUtcFromSelf, { as: 'Option' }),
})

const decodeStoredFields = ParseResult.decodeUnknown(StoredFieldsSchema)

/** A source file as stored: a `DocumentReference` with the id it is stored under. */
type SourceFile = WithMandatoryId<DocumentReference.Type>

const decodeResource = Schema.decodeUnknown(withMandatoryId(DocumentReference.Schema))

const hasCoding = (
  concept: {
    readonly coding: readonly { readonly system: unknown; readonly code: string | null }[]
  } | null,
  coding: Coding
): boolean =>
  (concept?.coding ?? []).some(
    (one) => one.system?.toString() === coding.system && one.code === coding.code
  )

/**
 * Why this resource is not one of the format's source files, or `undefined` when it
 * is one.
 *
 * @remarks
 * Every reason names the resource, so a failing list says which row it was —
 * the schema's own issue carries the message, rather than a caller assembling
 * one.
 */
const rejection = (resource: SourceFile, coding: Coding): string | undefined => {
  const named = resource.id
  if (!hasCoding(resource.type, coding) || !resource.category.some((one) => hasCoding(one, coding)))
    return `${named}: Not a ${coding.code} document`
  const attachment = resource.content[0]?.attachment
  if (attachment === undefined) return `${named}: No content entry`
  if (attachment.data === null) return `${named}: Attachment carries no data`
  return undefined
}

const isDocumentReference = Schema.is(Schema.typeSchema(DocumentReference.Schema))

/**
 * A decoded `DocumentReference` with an id, as itself: one with none is no
 * stored source file.
 *
 * @remarks
 * Declared rather than `Schema.typeSchema(DocumentReference.Schema)`, whose
 * encode walks the struct and drops a `null` optional to `undefined` — writing
 * back a resource that no longer matches the type it claims. A declaration's
 * encode is the identity, so what {@link FromDocumentReference} builds is
 * exactly what it yields.
 */
const DocumentReferenceAsItself: Schema.Schema<SourceFile> = Schema.declare(
  (input: unknown): input is SourceFile => isDocumentReference(input) && input.id !== null
)

/** A `DocumentReference` that is one of this format's source files, data and all. */
const SourceFileOfFormat = DocumentReferenceAsItself.pipe(
  Schema.filterEffect((resource) => Effect.map(Format, ({ coding }) => rejection(resource, coding)))
)

/**
 * The source file a pick is stored as, on the wire.
 *
 * @remarks
 * No instant of any kind: the source file states what the file *is*, not when it
 * reached the server, and the stored resource's own `meta.lastUpdated` is what
 * the server list dates a row by.
 */
const wireOf = (
  sourceFileId: string,
  picked: WithContentHash,
  format: FormatValue
): FhirR4.DocumentReference => {
  const { coding, contentType, securityLabel, descriptionPrefix } = format
  return {
    resourceType: 'DocumentReference',
    id: sourceFileId,
    status: 'current',
    type: { coding: [{ system: coding.system, code: coding.code }] },
    category: [{ coding: [{ system: coding.system, code: coding.code }] }],
    description: `${descriptionPrefix}${picked.fileName}`,
    ...(securityLabel === undefined
      ? {}
      : { securityLabel: [{ coding: securityLabel.map((one) => ({ ...one })) }] }),
    content: [
      {
        attachment: {
          contentType,
          data: Encoding.encodeBase64(picked.bytes),
          size: picked.bytes.length,
          hash: picked.contentHash,
          title: picked.fileName,
        },
      },
    ],
  }
}

// SKETCH (source files).
// This file keeps the picked file itself: `NamedBytes`, `Type`,
// `WithContentHash`, `precomputeContentHash`. Everything about the stored
// `DocumentReference` goes:
// - `Coding`, `FormatValue` and the `Format` service: no step is
//   parameterised by a format's constants any more;
// - `mintSourceFile` and `wireOf`: each format's decode writes its own
//   `DocumentReference`;
// - `categoryToken`, `isSourceFile`, and the codec `FromDocumentReference`
//   with `SourceFileOfFormat` and `rejection`. Reading a stored file back is
//   `SourceFile.namedBytesOf` (`source-file.ts`), a plain function with no
//   write leg: nothing encodes a picked file.
/**
 * Mint the source file `picked` is stored as, under its content hash: decide
 * its id, and build the resource.
 *
 * @remarks
 * The id is a SHA-256 of the bytes plus the file name, namespaced by the
 * format's coding system, so re-importing the same file upserts rather than
 * duplicating and two formats never collide on identical bytes. A picked
 * file's own `id`, the batch slot it was read in, takes no part in it: the
 * mint decides the source file's id, and reading the source file back
 * yields that one.
 */
const mintSourceFile = (
  picked: WithContentHash
): Effect.Effect<SourceFile, ParseResult.ParseError, Format> =>
  Effect.flatMap(Format, (format) => {
    const sourceFileId = localResourceId(
      format.coding.system,
      'DocumentReference',
      joinIdComponents([picked.contentHash, picked.fileName])
    )
    return decodeResource(wireOf(sourceFileId, picked, format))
  })

/**
 * The codec: one picked file ⇄ the `DocumentReference` it is stored as.
 *
 * @remarks
 * The read leg accepts only a source file of this format carrying attachment data
 * — {@link SourceFileOfFormat} — and then projects it, so the file read back
 * carries the stored resource's own id. The write leg hashes the picked file
 * ({@link precomputeContentHash}) and mints its source file ({@link mintSourceFile}),
 * ignoring the value's own id and modified time, for a caller holding a picked
 * file that was never hashed. Decoding a source file and encoding it again is
 * therefore the identity on the id.
 */
const FromDocumentReference: Schema.Schema<Type, SourceFile, Format> = Schema.transformOrFail(
  SourceFileOfFormat,
  ValueSchema,
  {
    strict: true,
    decode: (resource) => {
      const attachment = resource.content[0]?.attachment
      return decodeStoredFields({
        id: resource.id,
        fileName: attachment?.title,
        bytes: attachment?.data,
      })
    },
    encode: (picked) =>
      precomputeContentHash(picked).pipe(
        Effect.flatMap(mintSourceFile),
        Effect.mapError(({ issue }) => issue)
      ),
  }
).annotations({
  identifier: `PickedFileFromDocumentReference`,
  description: `One picked file, encoded as the FHIR R4 DocumentReference it is stored as.`,
})

export {
  Format,
  FromDocumentReference,
  categoryToken,
  isSourceFile,
  mintSourceFile,
  precomputeContentHash,
}
export type { Coding, FormatValue, NamedBytes, SourceFile, Type, WithContentHash }
