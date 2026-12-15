import { writeDicom } from '@wildflowerhealthio/dicom/test-helpers'
import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { type FhirResourceWithId, Patient } from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  DecodeFunction,
  FileSetNote,
  type PickedFile,
  Section,
  SectionedList,
} from '@wildflowerhealthio/importer-fundamentals'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { makeLifeLabsPdfSettings } from '@wildflowerhealthio/lifelabs-pdf-importer-core'
import { PositionedTextExtractor } from '@wildflowerhealthio/positioned-text'
import {
  Array as Arr,
  DateTime,
  Effect,
  Layer,
  Option,
  Order,
  ParseResult,
  Predicate,
  Schema,
} from 'effect'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'

import { type BatchAsRead, FileSet, type FileSetRecord } from '../../domain/index.ts'
import { type FormatKind, formatKinds, formatRegistry } from '../../formats/index.ts'
import { type ClaimedPicks, claimPicks, type ReadRegistry } from './claim-picks.ts'
import { readFileSetAgain, readPickedFiles } from './read-picked-files.ts'

/**
 * The batch read over a fake registry whose formats claim files by name
 * prefix and decode by a settings-driven rule — enough to pin the claiming,
 * the deterministic ids, and a file set read again without any real
 * format — plus one pass over the real registry to show the claiming holds
 * with a genuine DICOM file and a PDF beside an unrecognized one.
 */

/** A pick claimed by the fake format named in its file name (`har-…`, `pdf-…`, `dcm-…`), or by none. */
const pickArbitrary: fc.Arbitrary<PickedFile.NamedBytes> = fc
  .tuple(
    fc.constantFrom('har', 'pdf', 'dcm', 'txt'),
    fc.stringMatching(/^[a-z0-9]{1,6}$/u),
    fc.uint8Array({ minLength: 1, maxLength: 4 })
  )
  .map(([prefix, stem, bytes]) => ({ fileName: `${prefix}-${stem}`, bytes }))

/** Whether two picks hold the same bytes, so are the same file. */
const sameBytes = (one: PickedFile.NamedBytes, other: PickedFile.NamedBytes): boolean =>
  one.bytes.length === other.bytes.length &&
  one.bytes.every((byte, index) => byte === other.bytes[index])

/**
 * A batch of picks with unique file names and unique bytes: a test can name
 * one by its name alone, and no pick is the same file as another.
 */
const batchArbitrary = (maxLength: number): fc.Arbitrary<PickedFile.NamedBytes[]> =>
  fc.uniqueArray(pickArbitrary, {
    maxLength,
    comparator: (one, other) => one.fileName === other.fileName || sameBytes(one, other),
  })

/** `picks` split by the fake registry: claimed, unrecognized, and duplicates. */
const claim = (picks: readonly PickedFile.NamedBytes[]): Promise<ClaimedPicks> =>
  Effect.runPromise(claimPicks(fakeRegistry, picks))

/** The picks with the ids `claimPicks` stamps them with — its own derivation, restated. */
const withIds = (picks: readonly PickedFile.NamedBytes[]): readonly PickedFile.Type[] =>
  picks.map((pick, index) => ({ ...pick, id: `${index}:${pick.fileName}` }))

const kindOf = (fileName: string): FormatKind | undefined => {
  if (fileName.startsWith('har-')) return 'har'
  if (fileName.startsWith('pdf-')) return 'lifelabs-pdf'
  if (fileName.startsWith('dcm-')) return 'dicom'
  return undefined
}

/** The file sets of `kind` in `batch`, in plan order. */
const fileSetsOfFormat = (
  batch: Pick<BatchAsRead, 'fileSets'>,
  kind: FormatKind
): readonly FileSet.Type[] => batch.fileSets.filter(({ format }) => format === kind)

/** Every importer-assigned key `fileSets`' records carry, in plan order. */
const importerAssignedKeys = (fileSets: readonly FileSet.Type[]): readonly string[] =>
  fileSets.flatMap(FileSet.recordsOf).map(({ importerAssignedKey }) => importerAssignedKey)

/** The records `fileSets` read out of their files, their source files left out. */
const nonSourceFileRecordsOf = (fileSets: readonly FileSet.Type[]): readonly FileSetRecord.Type[] =>
  fileSets
    .flatMap(FileSet.recordsOf)
    .filter(({ resource }) => resource.resourceType !== 'DocumentReference')

/** Every note's text `fileSets` left, set by set. */
const notesOf = (fileSets: readonly FileSet.Type[]): readonly string[] =>
  fileSets.filter(FileSet.isRead).flatMap(({ notes }) => notes.map(({ text }) => text))

/** A Patient its source calls `id`, detached as a decoder hands it over. */
const fakeResource = (id: string): DetachedResource.Type =>
  DetachedResource.fromServerRecord('https://example.test/fhir')(
    Schema.decodeUnknownSync(Patient.Schema)({ resourceType: 'Patient', id })
  )

/** A fake decode: one record per file, noting the settings. A file whose first byte is 0 is unreadable. */
const fakeDecode = <K extends FormatKind>(kind: K): DecodeFunction.Type<unknown, K> =>
  DecodeFunction.make({
    format: kind,
    decodeFileSet: ([file], settings) =>
      file.bytes[0] === 0
        ? Effect.fail(
            new ParseResult.ParseError({
              issue: new ParseResult.Type(Schema.Unknown.ast, file.fileName, 'zero'),
            })
          )
        : Effect.succeed({
            pickedFiles: [DecodedFileSet.unidentified(file)],
            sectionedList: SectionedList.make([
              Section.make('records', [
                {
                  localKey: `r:${file.fileName}`,
                  resource: fakeResource(`${kind}-${file.fileName}`),
                  sourceUrl: Option.none(),
                },
              ]),
            ]),
            notes: [FileSetNote.routine(`${kind}:${JSON.stringify(settings)}`)],
          }),
  })

/** Source-file constants for a fake format. */
const sourceFileFormatOf = (kind: FormatKind): PickedFile.FormatValue => ({
  coding: { system: 'https://example.test/fhir/CodeSystem/source-file', code: kind },
  contentType: 'application/octet-stream',
  descriptionPrefix: `${kind}: `,
})

const fakeRegistry: ReadRegistry<never> = {
  har: {
    format: 'har',
    detect: (_b: Uint8Array, name: string) => kindOf(name) === 'har',
    defaultSettings: null,
    decode: fakeDecode('har'),
    sourceFileFormat: sourceFileFormatOf('har'),
  },
  'lifelabs-pdf': {
    format: 'lifelabs-pdf',
    detect: (_b: Uint8Array, name: string) => kindOf(name) === 'lifelabs-pdf',
    defaultSettings: formatRegistry['lifelabs-pdf'].defaultSettings,
    decode: fakeDecode('lifelabs-pdf'),
    sourceFileFormat: sourceFileFormatOf('lifelabs-pdf'),
  },
  dicom: {
    format: 'dicom',
    detect: (_b: Uint8Array, name: string) => kindOf(name) === 'dicom',
    defaultSettings: formatRegistry.dicom.defaultSettings,
    decode: fakeDecode('dicom'),
    sourceFileFormat: sourceFileFormatOf('dicom'),
  },
}

describe('claimPicks', () => {
  it('property: every pick is claimed by exactly one format (or unrecognized), pick order kept within each', async () => {
    await fc.assert(
      fc.asyncProperty(batchArbitrary(12), async (picks) => {
        const stamped = withIds(picks)
        const { claimed, unrecognized, duplicates } = await claim(picks)
        const reclaimed = Object.values(claimed).flat().concat(unrecognized)
        expect(reclaimed.length).toBe(picks.length)
        expect(duplicates).toEqual([])
        for (const [kind, files] of Object.entries(claimed)) {
          expect(files).toEqual(stamped.filter((pick) => kindOf(pick.fileName) === kind))
        }
        expect(unrecognized).toEqual(stamped.filter((pick) => kindOf(pick.fileName) === undefined))
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('property: the id it stamps is the slot in the whole batch, whatever format claimed it or whether it is a duplicate', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(pickArbitrary, { maxLength: 8 }), async (picks) => {
        const { claimed, unrecognized, duplicates } = await claim(picks)
        const everyPick = [
          ...Object.values(claimed).flat(),
          ...unrecognized,
          ...duplicates.map(({ pickedFile }) => pickedFile),
        ]
        const ids = new Map(everyPick.map((pick) => [pick.id, pick]))
        expect(ids.size).toBe(picks.length)
        for (const [index, pick] of picks.entries()) {
          expect(ids.get(`${index}:${pick.fileName}`)?.bytes).toEqual(pick.bytes)
        }
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('property: a pick with the bytes of an earlier pick is handed to no format, and names the first pick of those bytes', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(pickArbitrary, { maxLength: 10 }), async (picks) => {
        const stamped = withIds(picks)
        const firstOfEachContent = Arr.dedupeWith(stamped, sameBytes)
        const { claimed, unrecognized, duplicates } = await claim(picks)
        const read = [...Object.values(claimed).flat(), ...unrecognized]
        expect(
          Arr.sort(
            read.map(({ id }) => id),
            Order.string
          )
        ).toEqual(
          Arr.sort(
            firstOfEachContent.map(({ id }) => id),
            Order.string
          )
        )
        expect(duplicates).toEqual(
          stamped
            .filter((pick) => !firstOfEachContent.includes(pick))
            .map((pick) => ({
              pickedFile: pick,
              sameFileAs: firstOfEachContent.find((first) => sameBytes(first, pick)),
            }))
        )
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should read the first of two picks of one file under two names, and set the second aside', async () => {
    // Arrange
    const bytes = new TextEncoder().encode('{"log":{}}')

    // Act
    const { claimed, duplicates } = await claim([
      { fileName: 'har-report', bytes },
      { fileName: 'har-report (1)', bytes },
    ])

    // Assert
    expect({ claimed, duplicates }).toEqual({
      claimed: { har: [{ id: '0:har-report', fileName: 'har-report', bytes }] },
      duplicates: [
        {
          pickedFile: { id: '1:har-report (1)', fileName: 'har-report (1)', bytes },
          sameFileAs: { id: '0:har-report', fileName: 'har-report', bytes },
        },
      ],
    })
  })
})

describe('readPickedFiles', () => {
  it('property: every format gets its claimed files, unreadable files separate from decoded, unrecognized files collected', async () => {
    await fc.assert(
      fc.asyncProperty(batchArbitrary(8), async (picks) => {
        const batch = await Effect.runPromise(readPickedFiles(fakeRegistry, picks))
        const stamped = withIds(picks)
        for (const kind of formatKinds) {
          const expectedFiles = stamped.filter((pick) => kindOf(pick.fileName) === kind)
          const fileSets = fileSetsOfFormat(batch, kind)
          expect(fileSets.flatMap(({ pickedFiles }) => pickedFiles)).toEqual(expectedFiles)
          const expectedReadable = expectedFiles.filter((f) => f.bytes[0] !== 0)
          const expectedUnreadable = expectedFiles.filter((f) => f.bytes[0] === 0)
          expect(nonSourceFileRecordsOf(fileSets).length).toBe(expectedReadable.length)
          expect(fileSets.filter(Predicate.not(FileSet.isRead)).length).toBe(
            expectedUnreadable.length
          )
        }
        expect(batch.unreadableFiles).toEqual([])
        expect(batch.unrecognizedFiles).toEqual(
          stamped.filter((pick) => kindOf(pick.fileName) === undefined)
        )
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should decode each format under its own default settings', async () => {
    const inVancouver = makeLifeLabsPdfSettings({
      ...formatRegistry['lifelabs-pdf'].defaultSettings,
      timeZone: DateTime.zoneUnsafeMakeNamed('America/Vancouver'),
    })
    const registry: ReadRegistry<never> = {
      ...fakeRegistry,
      'lifelabs-pdf': { ...fakeRegistry['lifelabs-pdf'], defaultSettings: inVancouver },
    }
    const batch = await Effect.runPromise(
      readPickedFiles(registry, [{ fileName: 'pdf-a', bytes: new Uint8Array([1]) }])
    )
    expect(notesOf(fileSetsOfFormat(batch, 'lifelabs-pdf'))).toEqual([
      `lifelabs-pdf:${JSON.stringify(inVancouver)}`,
    ])
  })
})

/** `fileSet` read again under the settings it was read under (`readFileSetAgain`). */
const readAgainUnderItsOwn = <K extends FormatKind>(
  fileSet: FileSet.Of<K>
): Effect.Effect<FileSet.Of<K>> => readFileSetAgain(fakeRegistry, fileSet, fileSet.settings)

describe('readFileSetAgain', () => {
  it('property: a file set read again keeps its picked files’ ids and its records’ importer-assigned keys', async () => {
    await fc.assert(
      fc.asyncProperty(batchArbitrary(8), async (picks) => {
        const before = await Effect.runPromise(readPickedFiles(fakeRegistry, picks))
        const after = await Effect.runPromise(Effect.forEach(before.fileSets, readAgainUnderItsOwn))
        expect({
          files: after.map(({ pickedFiles }) => pickedFiles),
          keys: importerAssignedKeys(after),
          read: after.map(FileSet.isRead),
        }).toEqual({
          files: before.fileSets.map(({ pickedFiles }) => pickedFiles),
          keys: importerAssignedKeys(before.fileSets),
          read: before.fileSets.map(FileSet.isRead),
        })
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })
})

/** An extractor that reads every PDF as one blank Letter page — a PDF that is no LifeLabs report. */
const extractorReadingBlankPage = Layer.succeed(PositionedTextExtractor, {
  extract: () =>
    Effect.succeed({
      format: 'wildflower-positioned-text',
      version: 1,
      pages: [{ pageNumber: 1, width: 612, height: 792, runs: [] }],
    }),
})

describe('readPickedFiles over the real registry', () => {
  it('should read a DICOM file into file-set records led by its source file, run a PDF through the extractor, and leave a text file unrecognized', async () => {
    const dicomBytes = writeDicom({
      StudyInstanceUID: '1.2.3.4.5',
      SeriesInstanceUID: '1.2.3.4.5.1',
      SOPInstanceUID: '1.2.3.4.5.1.1',
      SOPClassUID: '1.2.840.10008.5.1.4.1.1.2',
      PatientName: { family: 'Doe', given: 'John', text: 'Doe John' },
      PatientID: 'P001',
      Modality: 'CT',
    })
    const picks: readonly PickedFile.NamedBytes[] = [
      { fileName: 'notes.txt', bytes: new TextEncoder().encode('hello') },
      { fileName: 'scan.dcm', bytes: dicomBytes },
      { fileName: 'blank.pdf', bytes: new TextEncoder().encode('%PDF-1.7 stand-in') },
    ]
    const batch = await Effect.runPromise(
      readPickedFiles(formatRegistry, picks).pipe(Effect.provide(extractorReadingBlankPage))
    )
    const dicom = fileSetsOfFormat(batch, 'dicom')
    const lifeLabs = fileSetsOfFormat(batch, 'lifelabs-pdf')
    expect(
      lifeLabs.map(({ _tag, pickedFiles }) => [_tag, pickedFiles.map(({ fileName }) => fileName)])
    ).toEqual([['Unreadable', ['blank.pdf']]])
    expect(dicom.map(({ _tag, pickedFiles }) => [_tag, pickedFiles.length])).toEqual([['Read', 1]])
    expect(dicom.flatMap(FileSet.recordsOf)[0]?.resource.resourceType).toBe('DocumentReference')
    expect(nonSourceFileRecordsOf(dicom).length).toBeGreaterThan(0)
    expect(batch.unrecognizedFiles.map(({ fileName }) => fileName)).toEqual(['notes.txt'])
  })
})

/** One file of a two-file DICOM study, named by its instance. */
const studyFile = (instance: number): PickedFile.NamedBytes => ({
  fileName: `scan-${instance}.dcm`,
  bytes: writeDicom({
    StudyInstanceUID: '1.2.3.4.5',
    SeriesInstanceUID: '1.2.3.4.5.1',
    SOPInstanceUID: `1.2.3.4.5.1.${instance}`,
    InstanceNumber: instance,
    SOPClassUID: '1.2.840.10008.5.1.4.1.1.2',
    PatientName: { family: 'Doe', given: 'John', text: 'Doe John' },
    PatientID: 'P001',
    Modality: 'CT',
  }),
})

describe('a DICOM study read over the real registry', () => {
  it('reads the same study, picked in any order, to the same records', async () => {
    const recordsOf = async (
      picks: readonly PickedFile.NamedBytes[]
    ): Promise<readonly FhirResourceWithId[]> => {
      const batch = await Effect.runPromise(
        readPickedFiles(formatRegistry, picks).pipe(Effect.provide(extractorReadingBlankPage))
      )
      const dicom = fileSetsOfFormat(batch, 'dicom')
      expect({ unreadable: batch.unreadableFiles, read: dicom.map(FileSet.isRead) }).toEqual({
        unreadable: [],
        read: [true],
      })
      return nonSourceFileRecordsOf(dicom).map(({ resource, provisionalId }) => ({
        ...resource,
        id: provisionalId.id,
      }))
    }
    expect(await recordsOf([studyFile(2), studyFile(1)])).toEqual(
      await recordsOf([studyFile(1), studyFile(2)])
    )
  })
})

describe('readPickedFiles, the formats that take part', () => {
  it('property: reads exactly the formats a pick gave files to, in registry order', async () => {
    await fc.assert(
      fc.asyncProperty(batchArbitrary(6), async (picks) => {
        const batch = await Effect.runPromise(readPickedFiles(fakeRegistry, picks))
        const expected = formatKinds.filter((kind) =>
          picks.some((pick) => kindOf(pick.fileName) === kind)
        )
        expect(Arr.dedupe(batch.fileSets.map(({ format }) => format))).toEqual(expected)
      }),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })

  it('reads no format for a batch of unrecognized picks only', async () => {
    const batch = await Effect.runPromise(
      readPickedFiles(fakeRegistry, [{ fileName: 'txt-a', bytes: new Uint8Array([1]) }])
    )
    expect(batch.fileSets).toEqual([])
  })
})

describe('unrecognized picks', () => {
  it('gives two same-named unrecognized picks of different bytes distinct ids', async () => {
    const pick = (byte: number): PickedFile.NamedBytes => ({
      fileName: 'txt-same',
      bytes: new Uint8Array([byte]),
    })
    const batch = await Effect.runPromise(readPickedFiles(fakeRegistry, [pick(1), pick(2)]))
    const ids = batch.unrecognizedFiles.map((file) => file.id)
    expect(ids.length).toBe(2)
    expect(new Set(ids).size).toBe(2)
  })
})
