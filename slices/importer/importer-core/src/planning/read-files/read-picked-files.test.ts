import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  DecodeFunction,
  FileImporter,
  FileSetNote,
  type PickedFile,
  Section,
  SectionedList,
} from '@wildflowerhealthio/importer-fundamentals'
import { makeLifeLabsPdfSettings } from '@wildflowerhealthio/lifelabs-pdf-importer-core'
import { Array as Arr, DateTime, Effect, Either, Option, ParseResult, Schema } from 'effect'
import { describe, expect, it, vi } from 'vite-plus/test'

import { fileSetRecordsOf, FileSet } from '../../domain/index.ts'
import { formatRegistry, type FormatKind, type FormatSettings } from '../../formats/index.ts'
import type { ReadRegistry } from './claim-picks.ts'
import { readFileSetAgain, readPickedFiles } from './read-picked-files.ts'

/**
 * Covers a batch read into file sets over a fake registry: each file set,
 * format by format in registry order, read or unreadable, the picks in no
 * file set, the picks no format claimed, every file-set record in plan order, and one
 * file set read again under other settings.
 */

const SOURCE = 'https://source.example/id'

const detached = (fields: object): DetachedResource.Type =>
  Either.getOrThrow(DetachedResource.decodeUnknownEither(FhirResourceSchema)(fields))

/** A Patient keyed by `value`. */
const patientKeyedBy = (value: string): DetachedResource.Type =>
  detached({ resourceType: 'Patient', identifier: [{ system: SOURCE, value }] })

const sourceFileFormatOf = (kind: FormatKind): PickedFile.FormatValue => ({
  coding: { system: 'https://example.test/fhir/CodeSystem/source-file', code: kind },
  contentType: 'application/octet-stream',
  descriptionPrefix: `${kind}: `,
})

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
                },
              ]),
            ]),
            notes: [FileSetNote.routine(`read ${file.fileName}`)],
          }),
  })

/**
 * The fake registry: HAR claims `.har` picks and fails a set named
 * `lost.har` at Place, as a record naming a file its set lacks;
 * LifeLabs claims `.pdf` picks; DICOM claims nothing.
 */
const registry: ReadRegistry<never> = {
  har: {
    format: 'har',
    detect: (_bytes, name) => name.endsWith('.har'),
    defaultSettings: null,
    decode: decodeOneEach('har'),
    sourceFileFormat: sourceFileFormatOf('har'),
    linkToSourceFiles: (resource, sourceFiles) =>
      sourceFiles.some(({ pickedFile }) => pickedFile.fileName === 'lost.har')
        ? Effect.fail(
            new FileImporter.SourceFileNotFound({
              identifier: Schema.decodeUnknownSync(IdentifierAndReference.IdentifierSchema)({
                system: SOURCE,
                value: 'missing-file',
              }),
            })
          )
        : Effect.succeed(resource),
  },
  'lifelabs-pdf': {
    format: 'lifelabs-pdf',
    detect: (_bytes, name) => name.endsWith('.pdf'),
    defaultSettings: formatRegistry['lifelabs-pdf'].defaultSettings,
    decode: decodeOneEach('lifelabs-pdf'),
    sourceFileFormat: sourceFileFormatOf('lifelabs-pdf'),
  },
  dicom: {
    format: 'dicom',
    detect: () => false,
    defaultSettings: formatRegistry.dicom.defaultSettings,
    decode: () => Effect.die('never claimed'),
    sourceFileFormat: sourceFileFormatOf('dicom'),
  },
}

const pick = (fileName: string): PickedFile.NamedBytes => ({
  fileName,
  bytes: new TextEncoder().encode(fileName),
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
              },
            ]),
          ]),
          notes: [FileSetNote.routine(`read ${file.fileName} in ${settings.timeZone.id}`)],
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

  it('should read each file set under its format’s default settings', async () => {
    // Arrange / Act
    const read = await Effect.runPromise(readPickedFiles(registry, [pick('r.pdf'), pick('a.har')]))

    // Assert
    expect(read.fileSets.map(({ settings }) => settings)).toEqual([
      null,
      formatRegistry['lifelabs-pdf'].defaultSettings,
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
