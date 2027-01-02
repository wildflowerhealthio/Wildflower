import { IdentifierAndReference, withForbiddenId } from '@wildflowerhealthio/fhir-r4/data-types'
import { localResourceId } from '@wildflowerhealthio/fhir-r4/identity'
import {
  DocumentReferenceContext,
  Observation,
  Patient,
  type FhirResourceWithoutId,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  DecodeFunction,
  FileImporter,
  FileSetNote,
  type DecodedRecord,
  FormatDecode,
  MetaSource,
  PickedFile,
  Section,
  SectionedList,
  FileSetId,
  DecodedResource,
} from '@wildflowerhealthio/importer-fundamentals'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import {
  Array as Arr,
  Effect,
  Either,
  FastCheck as fc,
  Option,
  Order,
  ParseResult,
  Schema,
} from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { fileSetRecordsOf, FileSet, type FileSetRecord } from '../../domain/index.ts'
import { fileSetsOf } from './file-sets-of.ts'
import type { PlacingFormat } from './place-decoded.ts'

// The source file schema itself — the mint, the encode, the read-back — is
// `importer-fundamentals`' `picked-file.ts`'s and is tested there. What this
// file covers is Place's own steps, as `fileSetsOf` runs them
// over a decode: what each set contributes, the source files it mints, the
// links and stamps, and what a rejecting set does to its neighbours.

const SYSTEM = 'https://example.test/fhir/CodeSystem/source-file'

/** The FHIR server the test decoders' Patients are detached from. */
const FAKE_BASE_URL = 'https://example.test/fhir'

/** A Patient its source calls `id`, detached as a decoder hands it over. */
const fakeResource = (id: string): FhirResourceWithoutId =>
  Schema.decodeUnknownSync(withForbiddenId(Patient.Schema))({
    resourceType: 'Patient',
    identifier: [{ system: `${FAKE_BASE_URL}/Patient`, value: id }],
  })

/** The id Place stores {@link fakeResource}`(id)` under. */
const fakeResourceId = (id: string): string =>
  localResourceId(`${FAKE_BASE_URL}/Patient`, 'Patient', id)

/** A pick as `claimPicks` stamps it: its slot in the batch, then its name. */
const pickedFile = (index: number, fileName: string, bytes: Uint8Array): PickedFile.Type => ({
  id: `${index}:${fileName}`,
  fileName,
  bytes,
  lastModified: Option.none(),
})

/** One pick, in slot 0 — what a single-file decode is handed. */
const oneFile = (fileName: string, bytes: Uint8Array): PickedFile.Type =>
  pickedFile(0, fileName, bytes)

const emptyFileError = (fileName: string): ParseResult.ParseError =>
  new ParseResult.ParseError({
    issue: new ParseResult.Type(Schema.Unknown.ast, fileName, 'empty file'),
  })

/** One file's bytes as one resource each — the per-file decode every set of one runs. */
const decodeBytes = <P extends PickedFile.Type>(
  file: P
): Effect.Effect<DecodedFileSet.Type<P>, ParseResult.ParseError> =>
  file.bytes.length === 0
    ? Effect.fail(emptyFileError(file.fileName))
    : Effect.succeed({
        pickedFiles: [DecodedFileSet.unidentified(file)],
        sectionedList: SectionedList.make([
          Section.make(
            file.fileName,
            [...file.bytes].map((byte, index) => ({
              fileSetScopedKey: `${file.fileName}:${index}`,
              resource: fakeResource(`${byte}`),
              sourceUrl: Option.none(),
              sourceRecordId: DecodedResource.firstIdentifierOf(fakeResource(`${byte}`)),
            }))
          ),
        ]),
        notes: [],
        asOfTimes: [],
        answeredDecodeDiagnosticQuestions: [],
      })

const testFormat = 'har'
const sourceFileFormat: PickedFile.FormatValue = {
  coding: { system: SYSTEM, code: 'example' },
  contentType: 'application/octet-stream',
  descriptionPrefix: 'Example: ',
}

/**
 * What a format's decode and Place over it bring, as these tests read it:
 * every file-set record, in plan order; the notes of each file set read; and a row per
 * picked file in no file set or in a file set that could not be read, those
 * in no file set first.
 */
interface Placed {
  readonly fileSetRecords: readonly FileSetRecord.Type[]
  readonly notes: readonly {
    readonly fileSetId: FileSet.Type['id']
    readonly notes: readonly FileSetNote.Type[]
  }[]
  readonly unreadableFiles: readonly UnreadableRow[]
}

/** One picked file nothing was read from, by its id and title, and why. */
interface UnreadableRow {
  readonly id: string
  readonly title: string
  readonly error: ParseResult.ParseError | FileImporter.SourceFileNotFound
}

/** The {@link UnreadableRow} of `file`, claimed by `format` and not read because of `error`. */
const unreadableRowOf = (
  format: string,
  file: PickedFile.Type,
  error: UnreadableRow['error']
): UnreadableRow => ({ id: FormatDecode.makeFileId(format, file), title: file.fileName, error })

/** `decoded` and the file sets Place made of it, read as {@link Placed}. */
const placedOf = (
  decoded: FormatDecode.Decoded<typeof testFormat>,
  fileSets: readonly FileSet.Type[]
): Placed => ({
  fileSetRecords: fileSetRecordsOf({ fileSets }),
  notes: fileSets.filter(FileSet.isRead).map(({ id: fileSetId, notes }) => ({ fileSetId, notes })),
  unreadableFiles: [
    ...decoded.unreadableFiles.map(({ format, pickedFile: file, error }) =>
      unreadableRowOf(format, file, error)
    ),
    ...fileSets.flatMap((fileSet) =>
      FileSet.isRead(fileSet)
        ? []
        : fileSet.pickedFiles.map((file) => unreadableRowOf(testFormat, file, fileSet.error))
    ),
  ],
})

/** A format's decode, then Place over it, as `readPickedFiles` runs them: each file hashed first. */
type DecodeAndImport = (files: readonly PickedFile.Type[], settings: null) => Effect.Effect<Placed>

const decodeAndImport =
  (
    importer: PlacingFormat,
    decode: DecodeFunction.Type<null, typeof testFormat>
  ): DecodeAndImport =>
  (files, settings) =>
    Effect.forEach(files, PickedFile.precomputeContentHash).pipe(
      Effect.flatMap((hashedFiles) => decode(hashedFiles, settings)),
      Effect.flatMap((decoded) =>
        Effect.map(fileSetsOf(importer, settings, decoded), (fileSets) =>
          placedOf(decoded, fileSets)
        )
      )
    )

const decodeEachByte = DecodeFunction.make({
  format: testFormat,
  decodeFileSet: (pickedFiles) => decodeBytes(pickedFiles[0]),
})

const decode = decodeAndImport({ sourceFileFormat }, decodeEachByte)

/** A second format over the same system, to check that recognition is per-coding. */
const otherSourceFileFormat: PickedFile.FormatValue = {
  ...sourceFileFormat,
  coding: { system: SYSTEM, code: 'other-example' },
}

const otherDecode = decodeAndImport({ sourceFileFormat: otherSourceFileFormat }, decodeEachByte)

const fileArbitrary: fc.Arbitrary<PickedFile.Type> = fc
  .record({
    fileName: fc.stringMatching(/^[a-z0-9]{1,12}\.bin$/u),
    bytes: fc.uint8Array({ maxLength: 6 }),
  })
  .map((one) => oneFile(one.fileName, one.bytes))

/** The same files re-slotted as one batch, the way `claimPicks` numbers a batch's picks. */
const asBatch = (files: readonly PickedFile.Type[]): readonly PickedFile.Type[] =>
  files.map((file, index) => pickedFile(index, file.fileName, file.bytes))

/** A source file's file-set record as the source file it stores, under the id Place minted it. */
const sourceFileOf = ({ resource, provisionalId }: FileSetRecord.Type): PickedFile.SourceFile => {
  if (resource.resourceType !== 'DocumentReference')
    throw expect.fail('Expected a source file DocumentReference')
  return { ...resource, id: provisionalId.id }
}

/** The file-set records of `result` that are source files, in the order they came. */
const sourceFileRecordsOf = (
  result: Pick<Placed, 'fileSetRecords'>
): readonly FileSetRecord.Type[] =>
  result.fileSetRecords.filter(({ resource }) => resource.resourceType === 'DocumentReference')

/** The file-set records of `result` read out of its files, the source files left out. */
const nonSourceFileRecordsOf = (
  result: Pick<Placed, 'fileSetRecords'>
): readonly FileSetRecord.Type[] =>
  result.fileSetRecords.filter(({ resource }) => resource.resourceType !== 'DocumentReference')

/** Every note's text of `result`, set by set. */
const notesOf = (result: Pick<Placed, 'notes'>): readonly string[] =>
  result.notes.flatMap(({ notes }) => notes.map(({ text }) => text))

/** The source file a single-pick decode leads with. */
const mintedSourceFile = async (
  formatDecode: DecodeAndImport,
  file: PickedFile.Type
): Promise<PickedFile.SourceFile> => {
  const result = await Effect.runPromise(formatDecode([file], null))
  const [first] = result.fileSetRecords
  if (first === undefined) throw expect.fail('Expected a source file’s file-set record')
  return sourceFileOf(first)
}

const readBack = (
  format: PickedFile.FormatValue,
  resource: PickedFile.SourceFile
): Promise<PickedFile.Type> =>
  Effect.runPromise(
    Schema.decode(PickedFile.FromDocumentReference)(resource).pipe(
      Effect.provideService(PickedFile.Format, format)
    )
  )

describe('the source files Place mints', () => {
  it('reads its own minted source file back, bytes and name recovered', async () => {
    const file = oneFile('scan.bin', new Uint8Array([1, 2]))
    const resource = await mintedSourceFile(decode, file)

    expect(PickedFile.isSourceFile(sourceFileFormat)(resource)).toBe(true)
    const back = await readBack(sourceFileFormat, resource)
    expect(back.fileName).toBe('scan.bin')
    expect(back.bytes).toEqual(file.bytes)
    expect(back.id).toBe(resource.id)
  })

  it("does not claim another format's source file, though they share a system", async () => {
    const file = oneFile('scan.bin', new Uint8Array([1, 2]))
    const theirs = await mintedSourceFile(otherDecode, file)

    expect(PickedFile.isSourceFile(sourceFileFormat)(theirs)).toBe(false)
    const outcome = await Effect.runPromise(
      Effect.either(
        Schema.decode(PickedFile.FromDocumentReference)(theirs).pipe(
          Effect.provideService(PickedFile.Format, sourceFileFormat)
        )
      )
    )
    expect(outcome._tag).toBe('Left')
  })

  it('should mint a pick into a labeled file-set record keyed by the pick', async () => {
    const file = oneFile('scan.bin', new Uint8Array([1, 2]))
    const result = await Effect.runPromise(decode([file], null))
    const labeled = result.fileSetRecords[0]

    expect(labeled?.batchScopedKey).toBe(`${FormatDecode.keyPrefix(file)}source-file/scan.bin`)
    expect(labeled?.designation).toBe('scan.bin')
  })

  it('should carry no upload instant on the source file it mints', async () => {
    const resource = await mintedSourceFile(decode, oneFile('scan.bin', new Uint8Array([1, 2])))
    expect(resource.date).toBeNull()
    expect(resource.content[0]?.attachment.creation).toBeNull()
  })

  it('should mint a source file for every pick, however it was picked', async () => {
    const result = await Effect.runPromise(
      decode(
        asBatch([oneFile('a.bin', new Uint8Array([1])), oneFile('b.bin', new Uint8Array([2]))]),
        null
      )
    )
    expect(sourceFileRecordsOf(result)).toHaveLength(2)
  })

  it('should mint the same id for the same bytes and name on every import', async () => {
    const file = oneFile('scan.bin', new Uint8Array([7]))
    const first = await mintedSourceFile(decode, file)
    const second = await mintedSourceFile(decode, file)
    expect(first.id).toBe(second.id)
  })
})

/** A `Reference` naming one resource, built from the schema's own empty value. */
const referenceValue = (reference: string): typeof IdentifierAndReference.ReferenceSchema.Type => ({
  ...IdentifierAndReference.emptyReference,
  reference,
})

const emptyContext = Schema.decodeSync(DocumentReferenceContext.Schema)({})

/** A format whose source files name the first resource the set decoded to. */
const linkingDecode = decodeAndImport(
  {
    sourceFileFormat,
    // The decode's own resources name the links, so a format never parses its
    // file twice to derive one.
    linkSourceFile: (sourceFile, fileSetResources): PickedFile.SourceFile => {
      const first = SectionedList.rows(fileSetResources)[0]
      if (first === undefined) return sourceFile
      const reference = referenceValue(`Patient/${first.id}`)
      return {
        ...sourceFile,
        subject: reference,
        context: { ...(sourceFile.context ?? emptyContext), related: [reference] },
      }
    },
  },
  decodeEachByte
)

describe('the source file a format links off its import', () => {
  it('should list the source file the format returned, links and all', async () => {
    const sourceRow = await mintedSourceFile(
      linkingDecode,
      oneFile('scan.bin', new Uint8Array([9]))
    )
    expect(sourceRow.subject?.reference).toBe(`Patient/${fakeResourceId('9')}`)
    expect(sourceRow.context?.related.map((one) => one.reference)).toEqual([
      `Patient/${fakeResourceId('9')}`,
    ])
  })

  it('should keep the minted id, and stamp meta.source with it', async () => {
    const file = oneFile('scan.bin', new Uint8Array([9]))
    const minted = await mintedSourceFile(decode, file)
    const linked = await mintedSourceFile(linkingDecode, file)
    expect(linked.id).toBe(minted.id)

    const result = await Effect.runPromise(linkingDecode([file], null))
    const extracted = nonSourceFileRecordsOf(result).map(({ resource }) => resource.meta?.source)
    expect(extracted).toEqual([`DocumentReference/${minted.id}`])
  })
})

describe("decode and import (across a format's files)", () => {
  it('property: readable files produce file-set records, unreadable files are collected, in pick order', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fileArbitrary, { maxLength: 6 }), async (picked) => {
        const files = asBatch(picked)
        const result = await Effect.runPromise(decode(files, null))
        const readable = files.filter((file) => file.bytes.length > 0)
        const unreadable = files.filter((file) => file.bytes.length === 0)
        expect(result.unreadableFiles.length).toBe(unreadable.length)
        for (const [index, entry] of result.unreadableFiles.entries()) {
          expect(entry.title).toBe(unreadable[index]?.fileName)
        }
        // Each readable file contributes its source file and a record per byte —
        // every pick mints, whatever it came from.
        expect(sourceFileRecordsOf(result).length).toBe(readable.length)
        expect(nonSourceFileRecordsOf(result).length).toBe(
          readable.reduce((total, file) => total + file.bytes.length, 0)
        )
      }),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })

  it('property: a pick leads with its source file and every extracted resource points at it', async () => {
    await fc.assert(
      fc.asyncProperty(
        fileArbitrary.filter((file) => file.bytes.length > 0),
        async (file) => {
          const result = await Effect.runPromise(decode([file], null))
          const [sourceFile, ...extracted] = result.fileSetRecords
          expect(sourceFile?.batchScopedKey).toBe(
            `${FormatDecode.keyPrefix(file)}source-file/${file.fileName}`
          )
          expect(sourceFile?.resource.resourceType).toBe('DocumentReference')
          expect(extracted.length).toBe(file.bytes.length)
          for (const entry of extracted) {
            expect(entry.resource.meta?.source).toBe(
              `DocumentReference/${sourceFile?.provisionalId.id}`
            )
          }
        }
      ),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })

  it("should link every record to each picked file of its set and that file's source file", async () => {
    const seen: (readonly FileImporter.PickedSourceFile[])[] = []
    const linking = decodeAndImport(
      {
        sourceFileFormat,
        linkToSourceFiles: (resource, sourceFiles) => {
          seen.push(sourceFiles)
          return Effect.succeed(resource)
        },
      },
      decodeEachByte
    )
    const files = asBatch([
      oneFile('a.bin', new Uint8Array([1])),
      oneFile('b.bin', new Uint8Array([2])),
    ])
    const hashedFiles = await Effect.runPromise(
      Effect.forEach(files, PickedFile.precomputeContentHash)
    )
    const result = await Effect.runPromise(linking(files, null))
    const listed = sourceFileRecordsOf(result).map(sourceFileOf)
    // Sets are linked concurrently, so the hook sees them in no fixed order.
    expect(seen).toHaveLength(2)
    expect(seen).toEqual(
      expect.arrayContaining([
        [{ pickedFile: hashedFiles[0], sourceFile: listed[0] }],
        [{ pickedFile: hashedFiles[1], sourceFile: listed[1] }],
      ])
    )
  })

  it("should write what a picked file identifies itself as as its source file's masterIdentifier", async () => {
    const identifierOf = (file: PickedFile.Type): IdentifierAndReference.IdentifierType =>
      Schema.decodeSync(IdentifierAndReference.IdentifierSchema)({
        system: 'urn:ietf:rfc:3986',
        value: `urn:oid:1.2.${file.bytes[0] ?? 0}`,
      })
    const identifying = DecodeFunction.make({
      format: testFormat,
      decodeFileSet: (pickedFiles) =>
        Effect.map(decodeBytes(pickedFiles[0]), (decoded) => ({
          ...decoded,
          pickedFiles: Arr.map(pickedFiles, (file) => ({
            pickedFile: file,
            identifiedAs: Option.some(identifierOf(file)),
          })),
        })),
    })
    const file = oneFile('a.bin', new Uint8Array([7]))
    const identified = await mintedSourceFile(
      decodeAndImport({ sourceFileFormat }, identifying),
      file
    )
    const unidentified = await mintedSourceFile(decode, file)
    expect(identified).toEqual({ ...unidentified, masterIdentifier: identifierOf(file) })
    expect(unidentified.masterIdentifier).toBeNull()
  })

  it("property: every batch-scoped key across a format's files is distinct", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fileArbitrary.filter((file) => file.bytes.length > 0),
          { minLength: 2, maxLength: 5 }
        ),
        async (picked) => {
          const result = await Effect.runPromise(decode(asBatch(picked), null))
          const keys = result.fileSetRecords.map(({ batchScopedKey }) => batchScopedKey)
          expect(new Set(keys).size).toBe(keys.length)
        }
      ),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })

  it('should keep two files that decode to the same key apart', async () => {
    // Both files decode to a `<fileName>:0` key, and both mint a source file:
    // keyed alike, one file's file-set record would be taken for the other's.
    const result = await Effect.runPromise(
      decode(
        asBatch([
          oneFile('scan.bin', new Uint8Array([1])),
          oneFile('scan.bin', new Uint8Array([2])),
        ]),
        null
      )
    )
    const keys = result.fileSetRecords.map(({ batchScopedKey }) => batchScopedKey)
    expect(keys.length).toBe(4)
    expect(new Set(keys).size).toBe(4)
  })

  it('should give two unreadable files of the same name distinct ids', async () => {
    const empty = new Uint8Array()
    const result = await Effect.runPromise(
      decode(asBatch([oneFile('same.bin', empty), oneFile('same.bin', empty)]), null)
    )
    expect(result.unreadableFiles.map((file) => file.id)).toEqual([
      'har/0:same.bin',
      'har/1:same.bin',
    ])
  })

  it('should give two batches of same-named files distinct result ids', () => {
    const one = FileSetId.make(
      'test',
      asBatch([oneFile('a.bin', new Uint8Array()), oneFile('b.bin', new Uint8Array())])
    )
    const swapped = FileSetId.make(
      'test',
      asBatch([oneFile('b.bin', new Uint8Array()), oneFile('a.bin', new Uint8Array())])
    )
    const duplicated = FileSetId.make(
      'test',
      asBatch([oneFile('a.bin', new Uint8Array()), oneFile('a.bin', new Uint8Array())])
    )
    expect(new Set([one, swapped, duplicated]).size).toBe(3)
  })
})

// ---------------------------------------------------------------------------
// A format that states which of its files are decoded together
// ---------------------------------------------------------------------------

/** The prefix before the first `-`; a file with no `-` belongs to no set. */
const groupOf = (fileName: string): string | undefined => {
  const [group, rest] = fileName.split('-')
  return group === undefined || rest === undefined || group === '' ? undefined : group
}

const groupByName = (file: PickedFile.Type): Either.Either<string, ParseResult.ParseError> => {
  const group = groupOf(file.fileName)
  return group === undefined ? Either.left(emptyFileError(file.fileName)) : Either.right(group)
}

/** One section per set, one resource per file; a set with an empty file rejects whole. */
const decodeGroup = <P extends PickedFile.Type>(
  pickedFiles: Arr.NonEmptyReadonlyArray<P>
): Effect.Effect<DecodedFileSet.Type<P>, ParseResult.ParseError> =>
  pickedFiles.some((file) => file.bytes.length === 0)
    ? Effect.fail(emptyFileError(pickedFiles[0].fileName))
    : Effect.succeed({
        pickedFiles: Arr.map(pickedFiles, DecodedFileSet.unidentified),
        sectionedList: SectionedList.make([
          Section.make(
            groupOf(pickedFiles[0].fileName) ?? pickedFiles[0].fileName,
            pickedFiles.map((file) => ({
              fileSetScopedKey: `file/${file.id}`,
              resource: fakeResource(`${file.bytes[0] ?? 0}`),
              sourceUrl: Option.none(),
              sourceRecordId: DecodedResource.firstIdentifierOf(
                fakeResource(`${file.bytes[0] ?? 0}`)
              ),
            }))
          ),
        ]),
        notes: [
          FileSetNote.routine(
            `${groupOf(pickedFiles[0].fileName) ?? '?'}: ${pickedFiles.length} files`
          ),
        ],
        asOfTimes: [],
        answeredDecodeDiagnosticQuestions: [],
      })

const groupedDecode = decodeAndImport(
  { sourceFileFormat },
  DecodeFunction.make({ format: testFormat, groupBy: groupByName, decodeFileSet: decodeGroup })
)

const stampsOf = (result: Pick<Placed, 'fileSetRecords'>): ReadonlySet<string> =>
  new Set(
    result.fileSetRecords.flatMap(({ resource }) => {
      const source = resource.meta?.source
      return source === null || source === undefined ? [] : [source]
    })
  )

/** The key namespaces the *extracted* resources carry — one per set. */
const keyNamespacesOf = (result: Pick<Placed, 'fileSetRecords'>): ReadonlySet<string> =>
  new Set(
    nonSourceFileRecordsOf(result).map(
      ({ batchScopedKey }) => batchScopedKey.split('/')[0] ?? batchScopedKey
    )
  )

describe('a grouped decode', () => {
  it('property: N sets yield N key namespaces and N stamps', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.stringMatching(/^[a-z]{1,4}$/u), { minLength: 1, maxLength: 4 }),
        fc.integer({ min: 1, max: 3 }),
        async (groups, perGroup) => {
          const files = asBatch(
            groups.flatMap((group) =>
              Arr.makeBy(perGroup, (n) => oneFile(`${group}-${n}.bin`, new Uint8Array([n + 1])))
            )
          )
          const result = await Effect.runPromise(groupedDecode(files, null))
          expect(result.unreadableFiles).toEqual([])
          expect(keyNamespacesOf(result).size).toBe(groups.length)
          expect(stampsOf(result).size).toBe(groups.length)
          expect(notesOf(result)).toHaveLength(groups.length)
        }
      ),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  it('namespaces a set by its first picked file and stamps it with one source file', async () => {
    const files = asBatch([
      oneFile('s-1.bin', new Uint8Array([1])),
      oneFile('s-2.bin', new Uint8Array([2])),
    ])
    const [first, second] = files
    if (first === undefined || second === undefined) throw expect.fail('two files expected')
    const result = await Effect.runPromise(groupedDecode(files, null))
    const prefix = FormatDecode.keyPrefix(first)
    expect(nonSourceFileRecordsOf(result).map(({ batchScopedKey }) => batchScopedKey)).toEqual([
      `${prefix}file/${first.id}`,
      `${prefix}file/${second.id}`,
    ])
    expect(stampsOf(result).size).toBe(1)
    // Both source files are listed, each keyed by its own pick.
    expect(sourceFileRecordsOf(result).map(({ batchScopedKey }) => batchScopedKey)).toEqual([
      `${prefix}source-file/s-1.bin`,
      `${FormatDecode.keyPrefix(second)}source-file/s-2.bin`,
    ])
  })

  it('property: a set stamps the smallest of its source file ids, whatever order it was picked in', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.integer({ min: 1, max: 40 }), { minLength: 2, maxLength: 4 }),
        async (bytes) => {
          const files = bytes.map((byte) => oneFile(`s-${byte}.bin`, new Uint8Array([byte])))
          const straight = await Effect.runPromise(groupedDecode(asBatch(files), null))
          const reversed = await Effect.runPromise(groupedDecode(asBatch(files.toReversed()), null))
          const sourceFileIds = sourceFileRecordsOf(straight).map(
            ({ provisionalId }) => provisionalId.id
          )
          if (!Arr.isNonEmptyReadonlyArray(sourceFileIds)) throw new Error('a set lists its files')
          const smallestSourceFileId = Arr.min(sourceFileIds, Order.string)
          expect([stampsOf(straight), stampsOf(reversed)]).toEqual([
            new Set([MetaSource.makeReference(smallestSourceFileId)]),
            new Set([MetaSource.makeReference(smallestSourceFileId)]),
          ])
        }
      ),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  it('keeps sets in pick order when their keys look like array indices', async () => {
    // A plain object would hoist integer-like keys ahead of the rest, sorted
    // numerically, whatever order the files were picked in.
    const result = await Effect.runPromise(
      groupedDecode(
        asBatch([
          oneFile('b-1.bin', new Uint8Array([1])),
          oneFile('10-1.bin', new Uint8Array([1])),
          oneFile('2-1.bin', new Uint8Array([1])),
          oneFile('b-2.bin', new Uint8Array([1])),
        ]),
        null
      )
    )
    expect(notesOf(result)).toEqual(['b: 2 files', '10: 1 files', '2: 1 files'])
  })

  it('rejects exactly the picked files of a failing set, leaving its neighbours readable', async () => {
    const result = await Effect.runPromise(
      groupedDecode(
        asBatch([
          oneFile('a-1.bin', new Uint8Array([1])),
          oneFile('b-1.bin', new Uint8Array()),
          oneFile('b-2.bin', new Uint8Array([1])),
          oneFile('a-2.bin', new Uint8Array([1])),
        ]),
        null
      )
    )
    expect(result.unreadableFiles.map((one) => one.id)).toEqual(['har/1:b-1.bin', 'har/2:b-2.bin'])
    expect(notesOf(result)).toEqual(['a: 2 files'])
  })

  it('reports the picked files of a set whose records name no source file as unreadable', async () => {
    const identifier = Schema.decodeSync(IdentifierAndReference.IdentifierSchema)({
      system: 'urn:ietf:rfc:3986',
      value: 'urn:oid:1.2.9',
    })
    const notFound = new FileImporter.SourceFileNotFound({ identifier })
    const unlinkable = decodeAndImport(
      {
        sourceFileFormat,
        // Set `b`'s records name a file none of its picked files identifies as.
        linkToSourceFiles: (resource, sourceFiles) =>
          sourceFiles.some((linked) => linked.pickedFile.fileName.startsWith('b-'))
            ? Effect.fail(notFound)
            : Effect.succeed(resource),
      },
      DecodeFunction.make({ format: testFormat, groupBy: groupByName, decodeFileSet: decodeGroup })
    )
    const result = await Effect.runPromise(
      unlinkable(
        asBatch([
          oneFile('a-1.bin', new Uint8Array([1])),
          oneFile('b-1.bin', new Uint8Array([2])),
          oneFile('b-2.bin', new Uint8Array([3])),
        ]),
        null
      )
    )
    expect(result.unreadableFiles.map((one) => [one.id, one.error])).toEqual([
      ['har/1:b-1.bin', notFound],
      ['har/2:b-2.bin', notFound],
    ])
    expect(notesOf(result)).toEqual(['a: 1 files'])
  })

  it('reports the picks no set claimed in pick order, ahead of the sets that rejected', async () => {
    const result = await Effect.runPromise(
      groupedDecode(
        asBatch([
          oneFile('b-1.bin', new Uint8Array()),
          oneFile('loose.bin', new Uint8Array([1])),
          oneFile('alsoloose.bin', new Uint8Array([1])),
        ]),
        null
      )
    )
    expect(result.unreadableFiles.map((one) => one.title)).toEqual([
      'loose.bin',
      'alsoloose.bin',
      'b-1.bin',
    ])
  })
})

// ---------------------------------------------------------------------------
// The ids Place places records under
// ---------------------------------------------------------------------------

const SOURCE_BASE_URL = 'https://example.test/fhir/source'

/** An Observation its source gave no id and no identifier, naming its subject by key. */
const observationWithNoIdentifier: FhirResourceWithoutId = Schema.decodeUnknownSync(
  withForbiddenId(Observation.Schema)
)({
  resourceType: 'Observation',
  status: 'final',
  code: { text: 'weight' },
  subject: { type: 'Patient', identifier: { system: `${SOURCE_BASE_URL}/Patient`, value: 'p1' } },
})

const scan = await Effect.runPromise(
  PickedFile.precomputeContentHash(oneFile('scan.bin', new Uint8Array([1])))
)

/** One file set of `scan`, holding `sections`, as a format's decode returns it. */
const decodedOf = (
  sections: readonly Section.Type<DecodedRecord.Type>[]
): FormatDecode.Decoded<typeof testFormat, PickedFile.WithContentHash> => ({
  format: testFormat,
  files: [scan],
  fileSets: [
    {
      pickedFiles: [DecodedFileSet.unidentified(scan)],
      sectionedList: SectionedList.make(sections),
      notes: [],
      asOfTimes: [],
      answeredDecodeDiagnosticQuestions: [],
    },
  ],
  unreadableFiles: [],
  unreadableFileSets: [],
})

describe('the ids Place places records under', () => {
  // The source gave the Observation no id and no identifier, so nothing names
  // it: it is placed under an id of its own, a fresh one on every import.
  it('places a record with no source record id under a fresh random id', async () => {
    expect(DecodedResource.firstIdentifierWireOf(observationWithNoIdentifier)).toEqual(
      Option.none()
    )
    const imported = await Promise.all(
      [1, 2].map(() =>
        Effect.runPromise(
          fileSetsOf(
            { sourceFileFormat },
            null,
            decodedOf([
              {
                title: 'records',
                rows: [
                  {
                    fileSetScopedKey: 'observation',
                    resource: observationWithNoIdentifier,
                    sourceUrl: Option.none(),
                    sourceRecordId: DecodedResource.firstIdentifierOf(observationWithNoIdentifier),
                  },
                ],
              },
            ])
          )
        ).then((fileSets) =>
          nonSourceFileRecordsOf({ fileSetRecords: fileSetRecordsOf({ fileSets }) })
        )
      )
    )
    const [[first], [second]] = imported
    expect(first?.provisionalId._tag).toBe('Minted')
    expect(first?.provisionalId.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    )
    expect(second?.provisionalId.id).not.toBe(first?.provisionalId.id)
  })
})
