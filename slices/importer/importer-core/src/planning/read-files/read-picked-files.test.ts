import { type DicomTagMap, writeDicom } from '@wildflowerhealthio/dicom/test-helpers'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  DecodedResource,
  DecodeFunction,
  FileSetNote,
  type PickedFile,
  ProvisionalId,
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
  FastCheck as fc,
  HashSet,
  Layer,
  Option,
  ParseResult,
  Predicate,
  Schema,
} from 'effect'
import { describe, expect, it, vi } from 'vite-plus/test'

import {
  type BatchAsRead,
  fileSetRecordsOf,
  FileSet,
  type FileSetRecord,
  RecordKeyed,
} from '../../domain/index.ts'
import {
  formatKinds,
  formatRegistry,
  type FormatKind,
  type FormatSettings,
} from '../../formats/index.ts'
import {
  batchArbitrary,
  fakeRegistry,
  kindOf,
  withIds,
} from '../../testing/claim-picks.test-helpers.ts'
import {
  fakeRegistryOf,
  linkFailingOnLostHar,
  patientKeyedBy,
} from '../../testing/read-picked-files.test-helpers.ts'
import type { ReadRegistry } from './claim-picks.ts'
import { readFileSetAgain, readPickedFiles } from './read-picked-files.ts'

/**
 * Covers a batch read into file sets over a fake registry: each file set,
 * format by format in registry order, read or unreadable, the picks in no
 * file set, the picks no format claimed, every file-set record in plan order, and one
 * file set read again under other settings. Properties run over generated picks
 * a fake registry claims by name prefix, and one pass over the real registry
 * shows the claiming holds with a genuine DICOM file and a PDF beside an
 * unrecognized one.
 */

/**
 * A fake decode of `kind`: each file one Patient keyed by its name, with a
 * note naming it; a file named `bad.*` its decode rejects.
 */
const decodeOneEach = <K extends FormatKind>(kind: K): DecodeFunction.Type<unknown, K> =>
  DecodeFunction.make({
    format: kind,
    decodeFileSet: ([file]) =>
      file.fileName.startsWith('bad.')
        ? Effect.fail(
            new ParseResult.ParseError({
              issue: new ParseResult.Type(Schema.Unknown.ast, file.fileName, 'rejected'),
            })
          )
        : Effect.succeed({
            pickedFiles: [DecodedFileSet.unidentified(file)],
            sectionedList: SectionedList.make([
              Section.make('records', [
                {
                  fileSetScopedKey: 'patient',
                  resource: patientKeyedBy(file.fileName),
                  sourceUrl: Option.none(),
                  sourceRecordId: DecodedResource.firstIdentifierOf(patientKeyedBy(file.fileName)),
                },
              ]),
            ]),
            notes: [FileSetNote.routine(`read ${file.fileName}`)],
            asOfTimes: [],
            answeredDecodeDiagnosticQuestions: [],
          }),
  })

/**
 * The fake registry: HAR claims `.har` picks and fails a set named
 * `lost.har` at Place, as a record naming a file its set lacks;
 * LifeLabs claims `.pdf` picks; DICOM claims nothing.
 */
const registry: ReadRegistry<never> = fakeRegistryOf({
  har: {
    detect: (_bytes, name) => name.endsWith('.har'),
    decode: decodeOneEach('har'),
    linkToSourceFiles: linkFailingOnLostHar,
  },
  'lifelabs-pdf': {
    detect: (_bytes, name) => name.endsWith('.pdf'),
    decode: decodeOneEach('lifelabs-pdf'),
  },
})

const pick = (fileName: string): PickedFile.NamedBytes => ({
  fileName,
  bytes: new TextEncoder().encode(fileName),
  lastModified: Option.none(),
})

/** `fileSet` as these tests read it: its format, its picked files' ids, and its records' keys and notes' texts, or the tag of why it could not be read. */
const fileSetOf = (fileSet: FileSet.Type): object => ({
  format: fileSet.format,
  files: fileSet.pickedFiles.map(({ id }) => id).join(','),
  ...(FileSet.isRead(fileSet)
    ? {
        records: fileSet.records.map(({ batchScopedKey }) => batchScopedKey),
        notes: fileSet.notes.map(({ text }) => text),
      }
    : { error: fileSet.error._tag }),
})

/** A LifeLabs settings' time zone the fake decode reads no report in. */
const NOWHERE = 'Antarctica/Troll'

/**
 * A fake LifeLabs decode that reads its settings: each file one Patient
 * keyed by its name, noting the time zone it was read in; a file is
 * rejected in {@link NOWHERE}.
 */
const decodeInZone = DecodeFunction.make({
  format: 'lifelabs-pdf',
  decodeFileSet: ([file], settings: FormatSettings['lifelabs-pdf']) =>
    settings.timeZone.id === NOWHERE
      ? Effect.fail(
          new ParseResult.ParseError({
            issue: new ParseResult.Type(Schema.Unknown.ast, settings.timeZone.id, 'no report here'),
          })
        )
      : Effect.succeed({
          pickedFiles: [DecodedFileSet.unidentified(file)],
          sectionedList: SectionedList.make([
            Section.make('records', [
              {
                fileSetScopedKey: 'patient',
                resource: patientKeyedBy(file.fileName),
                sourceUrl: Option.none(),
                sourceRecordId: DecodedResource.firstIdentifierOf(patientKeyedBy(file.fileName)),
              },
            ]),
          ]),
          notes: [FileSetNote.routine(`read ${file.fileName} in ${settings.timeZone.id}`)],
          asOfTimes: [],
          answeredDecodeDiagnosticQuestions: [],
        }),
})

/** {@link registry} with a LifeLabs decode that reads its settings. */
const zonedRegistry: ReadRegistry<never> = {
  ...registry,
  'lifelabs-pdf': { ...registry['lifelabs-pdf'], decode: decodeInZone },
}

/** The LifeLabs default settings, the time zone the one named `name`. */
const settingsInZone = (name: string): FormatSettings['lifelabs-pdf'] =>
  makeLifeLabsPdfSettings({
    ...formatRegistry['lifelabs-pdf'].defaultSettings,
    timeZone: DateTime.zoneUnsafeMakeNamed(name),
  })

/** The file sets of `kind` in `batch`, in plan order. */
const fileSetsOfFormat = (
  batch: Pick<BatchAsRead, 'fileSets'>,
  kind: FormatKind
): readonly FileSet.Type[] => batch.fileSets.filter(({ format }) => format === kind)

/** Every batch-scoped key `fileSets`' records carry, in plan order. */
const batchScopedKeys = (fileSets: readonly FileSet.Type[]): readonly string[] =>
  fileSets.flatMap(FileSet.recordsOf).map(({ batchScopedKey }) => batchScopedKey)

/** The records `fileSets` read out of their files, their source files left out. */
const nonSourceFileRecordsOf = (fileSets: readonly FileSet.Type[]): readonly FileSetRecord.Type[] =>
  fileSets
    .flatMap(FileSet.recordsOf)
    .filter(({ resource }) => resource.resourceType !== 'DocumentReference')

/** `fileSet` read again under the settings it was read under (`readFileSetAgain`). */
const readAgainUnderItsOwn = <K extends FormatKind>(
  fileSet: FileSet.Of<K>
): Effect.Effect<FileSet.Of<K>> => readFileSetAgain(fakeRegistry, fileSet, fileSet.settings)

describe('readPickedFiles', () => {
  it('should read a mixed batch into file sets, format by format in registry order, each format’s read or unreadable in the order of their first picks, beside the picks no format claimed', async () => {
    // Arrange
    const picks = ['r.pdf', 'a.har', 'notes.txt', 'bad.pdf', 'lost.har', 's.pdf'].map(pick)

    // Act
    const read = await Effect.runPromise(readPickedFiles(registry, picks))

    // Assert
    expect({
      fileSets: read.fileSets.map(fileSetOf),
      unreadable: read.unreadableFiles,
      unrecognized: read.unrecognizedFiles.map(({ fileName }) => fileName),
    }).toEqual({
      fileSets: [
        {
          format: 'har',
          files: '1:a.har',
          records: ['1:a.har/source-file/a.har', '1:a.har/patient'],
          notes: ['read a.har'],
        },
        { format: 'har', files: '4:lost.har', error: 'SourceFileNotFound' },
        {
          format: 'lifelabs-pdf',
          files: '0:r.pdf',
          records: ['0:r.pdf/source-file/r.pdf', '0:r.pdf/patient'],
          notes: ['read r.pdf'],
        },
        { format: 'lifelabs-pdf', files: '3:bad.pdf', error: 'ParseError' },
        {
          format: 'lifelabs-pdf',
          files: '5:s.pdf',
          records: ['5:s.pdf/source-file/s.pdf', '5:s.pdf/patient'],
          notes: ['read s.pdf'],
        },
      ],
      unreadable: [],
      unrecognized: ['notes.txt'],
    })
  })

  it('should read each file set under its format’s default settings, and decode it under them', async () => {
    // Arrange
    const inVancouver = settingsInZone('America/Vancouver')
    const registryInVancouver: ReadRegistry<never> = {
      ...zonedRegistry,
      'lifelabs-pdf': { ...zonedRegistry['lifelabs-pdf'], defaultSettings: inVancouver },
    }

    // Act
    const read = await Effect.runPromise(
      readPickedFiles(registryInVancouver, [pick('r.pdf'), pick('a.har')])
    )

    // Assert
    expect(
      read.fileSets.map((fileSet) => ({ settings: fileSet.settings, ...fileSetOf(fileSet) }))
    ).toEqual([
      {
        settings: null,
        format: 'har',
        files: '1:a.har',
        records: ['1:a.har/source-file/a.har', '1:a.har/patient'],
        notes: ['read a.har'],
      },
      {
        settings: inVancouver,
        format: 'lifelabs-pdf',
        files: '0:r.pdf',
        records: ['0:r.pdf/source-file/r.pdf', '0:r.pdf/patient'],
        notes: ['read r.pdf in America/Vancouver'],
      },
    ])
  })

  it('should give every file set’s records, in plan order, as the plan’s file-set records', async () => {
    // Arrange
    const picks = ['r.pdf', 'a.har', 'b.har'].map(pick)

    // Act
    const read = await Effect.runPromise(readPickedFiles(registry, picks))

    // Assert
    expect(fileSetRecordsOf(read).map(({ batchScopedKey }) => batchScopedKey)).toEqual([
      '1:a.har/source-file/a.har',
      '1:a.har/patient',
      '2:b.har/source-file/b.har',
      '2:b.har/patient',
      '0:r.pdf/source-file/r.pdf',
      '0:r.pdf/patient',
    ])
  })

  it('should read nothing from a batch no format claims', async () => {
    // Arrange / Act
    const read = await Effect.runPromise(readPickedFiles(registry, [pick('notes.txt')]))

    // Assert
    expect({
      fileSets: read.fileSets,
      fileSetRecords: fileSetRecordsOf(read),
      unrecognized: read.unrecognizedFiles.map(({ fileName }) => fileName),
    }).toEqual({ fileSets: [], fileSetRecords: [], unrecognized: ['notes.txt'] })
  })

  it('property: every format gets its claimed files, unreadable files separate from decoded, unrecognized files collected', async () => {
    await fc.assert(
      fc.asyncProperty(batchArbitrary(8), async (picks) => {
        const batch = await Effect.runPromise(readPickedFiles(fakeRegistry, picks))
        const stamped = await withIds(picks)
        for (const kind of formatKinds) {
          const expectedFiles = stamped.filter(({ fileName }) => kindOf(fileName) === kind)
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
          stamped.filter(({ fileName }) => kindOf(fileName) === undefined)
        )
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })
})

describe('readFileSetAgain', () => {
  it('should read one file set again under new settings, its records and notes changing with them, unreadable under settings its decode rejects', async () => {
    // Arrange
    const read = await Effect.runPromise(
      readPickedFiles(zonedRegistry, ['r.pdf', 'a.har', 's.pdf'].map(pick))
    )
    const report = Option.getOrThrow(
      Arr.findFirst(read.fileSets, (fileSet) => fileSet.format === 'lifelabs-pdf')
    )

    // Act
    const [inVancouver, nowhere] = await Effect.runPromise(
      Effect.all(
        [settingsInZone('America/Vancouver'), settingsInZone(NOWHERE)].map((settings) =>
          readFileSetAgain(zonedRegistry, report, settings)
        )
      )
    )

    // Assert
    expect([report, inVancouver, nowhere].map(fileSetOf)).toEqual([
      {
        format: 'lifelabs-pdf',
        files: '0:r.pdf',
        records: ['0:r.pdf/source-file/r.pdf', '0:r.pdf/patient'],
        notes: ['read r.pdf in America/Toronto'],
      },
      {
        format: 'lifelabs-pdf',
        files: '0:r.pdf',
        records: ['0:r.pdf/source-file/r.pdf', '0:r.pdf/patient'],
        notes: ['read r.pdf in America/Vancouver'],
      },
      { format: 'lifelabs-pdf', files: '0:r.pdf', error: 'ParseError' },
    ])
  })

  it('property: a file set read again keeps its picked files’ ids and its records’ batch-scoped keys', async () => {
    await fc.assert(
      fc.asyncProperty(batchArbitrary(8), async (picks) => {
        const before = await Effect.runPromise(readPickedFiles(fakeRegistry, picks))
        const after = await Effect.runPromise(Effect.forEach(before.fileSets, readAgainUnderItsOwn))
        expect({
          files: after.map(({ pickedFiles }) => pickedFiles),
          keys: batchScopedKeys(after),
          read: after.map(FileSet.isRead),
        }).toEqual({
          files: before.fileSets.map(({ pickedFiles }) => pickedFiles),
          keys: batchScopedKeys(before.fileSets),
          read: before.fileSets.map(FileSet.isRead),
        })
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })
})

describe('hashing a pick', () => {
  it('should hash a pick once when its batch is read, and not again when its file set is read again', async () => {
    // Arrange
    const digest = vi.spyOn(globalThis.crypto.subtle, 'digest')

    // Act
    const read = await Effect.runPromise(readPickedFiles(zonedRegistry, [pick('r.pdf')]))
    const digestsAtRead = digest.mock.calls.length
    const [report] = read.fileSets
    await Effect.runPromise(
      readFileSetAgain(zonedRegistry, report, settingsInZone('America/Vancouver'))
    )
    const digestsAtReadAgain = digest.mock.calls.length - digestsAtRead
    digest.mockRestore()

    // Assert
    expect({ digestsAtRead, digestsAtReadAgain }).toEqual({
      digestsAtRead: 1,
      digestsAtReadAgain: 0,
    })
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
      {
        fileName: 'notes.txt',
        bytes: new TextEncoder().encode('hello'),
        lastModified: Option.none(),
      },
      { fileName: 'scan.dcm', bytes: dicomBytes, lastModified: Option.none() },
      {
        fileName: 'blank.pdf',
        bytes: new TextEncoder().encode('%PDF-1.7 stand-in'),
        lastModified: Option.none(),
      },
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
  lastModified: Option.none(),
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
      // A Patient whose ID names no issuer by a URI has no source record id,
      // so its id is minted afresh on each read: only a derived id is compared.
      return nonSourceFileRecordsOf(dicom).map(({ resource, provisionalId }) => ({
        ...resource,
        id: ProvisionalId.match(provisionalId, {
          Derived: ({ id }) => id,
          Minted: () => 'minted',
        }),
      }))
    }
    expect(await recordsOf([studyFile(2), studyFile(1)])).toEqual(
      await recordsOf([studyFile(1), studyFile(2)])
    )
  })
})

/** One file of a study of its own, `study`, of patient `P001`, its ID's issuer as `issuer` says. */
const studyOfPatientFile = (study: number, issuer: DicomTagMap): PickedFile.NamedBytes => ({
  fileName: `study-${study}.dcm`,
  bytes: writeDicom({
    StudyInstanceUID: `1.2.3.${study}`,
    SeriesInstanceUID: `1.2.3.${study}.1`,
    SOPInstanceUID: `1.2.3.${study}.1.1`,
    InstanceNumber: 1,
    SOPClassUID: '1.2.840.10008.5.1.4.1.1.2',
    PatientName: { family: 'Doe', given: 'John', text: 'Doe John' },
    PatientID: 'P001',
    Modality: 'CT',
    ...issuer,
  }),
  lastModified: Option.none(),
})

describe('two DICOM studies of one Patient ID, read over the real registry', () => {
  /** How many records the Patients of two studies, each with `issuer`, are: their distinct record keys. */
  const patientRecordsOf = async (issuer: DicomTagMap): Promise<number> => {
    const batch = await Effect.runPromise(
      readPickedFiles(formatRegistry, [
        studyOfPatientFile(1, issuer),
        studyOfPatientFile(2, issuer),
      ]).pipe(Effect.provide(extractorReadingBlankPage))
    )
    return HashSet.size(
      HashSet.fromIterable(
        nonSourceFileRecordsOf(fileSetsOfFormat(batch, 'dicom'))
          .filter(({ resource }) => resource.resourceType === 'Patient')
          .map(RecordKeyed.keyOf)
      )
    )
  }

  it('should key both Patients as one record when the ID’s issuer is named by a URI, and as two when it is not named, or only by a local name', async () => {
    expect([
      await patientRecordsOf({
        IssuerOfPatientIDQualifiersSequence: {
          localNamespaceEntityId: undefined,
          universalEntityId: '2.16.840.1.113883.3.42',
          universalEntityIdType: 'ISO',
        },
      }),
      await patientRecordsOf({}),
      await patientRecordsOf({ IssuerOfPatientID: 'GENERAL' }),
    ]).toEqual([1, 2, 2])
  })

  it('should key the Patients of two studies naming them by a name alone as two records', async () => {
    expect(await patientRecordsOf({ PatientID: undefined })).toEqual(2)
  })
})

describe('readPickedFiles, the formats that take part', () => {
  it('property: reads exactly the formats a pick gave files to, in registry order', async () => {
    await fc.assert(
      fc.asyncProperty(batchArbitrary(6), async (picks) => {
        const batch = await Effect.runPromise(readPickedFiles(fakeRegistry, picks))
        const expected = formatKinds.filter((kind) =>
          picks.some(({ fileName }) => kindOf(fileName) === kind)
        )
        expect(Arr.dedupe(batch.fileSets.map(({ format }) => format))).toEqual(expected)
      }),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })

  it('reads no format for a batch of unrecognized picks only', async () => {
    const batch = await Effect.runPromise(
      readPickedFiles(fakeRegistry, [
        { fileName: 'txt-a', bytes: new Uint8Array([1]), lastModified: Option.none() },
      ])
    )
    expect(batch.fileSets).toEqual([])
  })
})

describe('unrecognized picks', () => {
  it('gives two same-named unrecognized picks of different bytes distinct ids', async () => {
    const sameNamed = (byte: number): PickedFile.NamedBytes => ({
      fileName: 'txt-same',
      bytes: new Uint8Array([byte]),
      lastModified: Option.none(),
    })
    const batch = await Effect.runPromise(
      readPickedFiles(fakeRegistry, [sameNamed(1), sameNamed(2)])
    )
    const ids = batch.unrecognizedFiles.map((file) => file.id)
    expect(ids.length).toBe(2)
    expect(new Set(ids).size).toBe(2)
  })
})
