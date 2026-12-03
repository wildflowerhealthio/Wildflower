import { writeDicom } from '@wildflowerhealthio/dicom/test-helpers'
import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { type FhirResourceWithId, Patient } from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  DecodeFunction,
  type PickedFile,
  Section,
  SectionedList,
} from '@wildflowerhealthio/importer-fundamentals'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { PositionedTextExtractor } from '@wildflowerhealthio/positioned-text'
import { DateTime, Effect, Layer, Option, ParseResult, Schema } from 'effect'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'

import type { BatchCopies } from '../../domain/batch/batch-copies.ts'
import { type FormatCopies } from '../../domain/batch/format-copies.ts'
import type * as PlacedResource from '../../domain/records/placed-resource.ts'
import {
  defaultFormatSettings,
  type FormatKind,
  formatKinds,
  formatRegistry,
} from '../../formats/registry.ts'
import { claimPicks, type ReadRegistry } from './claim-picks.ts'
import { readPickedFiles, readFormatAgain } from './read-picked-files.ts'

/**
 * The batch read over a fake registry whose formats claim files by name
 * prefix and decode by a settings-driven rule — enough to pin the claiming,
 * the deterministic ids, and the settings re-read without any real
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

/** A batch of picks with unique file names, so a test can name one by its name alone. */
const batchArbitrary = (maxLength: number): fc.Arbitrary<PickedFile.NamedBytes[]> =>
  fc.uniqueArray(pickArbitrary, { maxLength, selector: (pick) => pick.fileName })

/** The picks with the ids `claimPicks` stamps them with — its own derivation, restated. */
const withIds = (picks: readonly PickedFile.NamedBytes[]): readonly PickedFile.Type[] =>
  picks.map((pick, index) => ({ ...pick, id: `${index}:${pick.fileName}` }))

const kindOf = (fileName: string): FormatKind | undefined => {
  if (fileName.startsWith('har-')) return 'har'
  if (fileName.startsWith('pdf-')) return 'lifelabs-pdf'
  if (fileName.startsWith('dcm-')) return 'dicom'
  return undefined
}

/** What `kind` read of `batch`, or `undefined` when the format took no part. */
const formatCopiesIfRead = (
  batch: BatchCopies,
  kind: FormatKind
): FormatCopies<FormatKind> | undefined => batch.formats.find(({ format }) => format === kind)

/** What `kind` read of `batch`, failing the test when the format took no part. */
const formatCopiesOf = (batch: BatchCopies, kind: FormatKind): FormatCopies<FormatKind> => {
  const formatCopies = formatCopiesIfRead(batch, kind)
  if (formatCopies === undefined) throw expect.fail(`expected ${kind} to take part`)
  return formatCopies
}

/** Every importer-assigned key a format's copies carry, in plan order. */
const importerAssignedKeys = (formatCopies: FormatCopies<FormatKind>): readonly string[] =>
  formatCopies.copies.map(({ importerAssignedKey }) => importerAssignedKey)

/** The copies a format's decode read out of its files, its source files left out. */
const recordCopiesOf = (formatCopies: FormatCopies<FormatKind>): readonly PlacedResource.Type[] =>
  formatCopies.copies.filter(({ resource }) => resource.resourceType !== 'DocumentReference')

/** Every note a format's file sets left, set by set. */
const notesOf = (formatCopies: FormatCopies<FormatKind>): readonly string[] =>
  formatCopies.notes.flatMap(({ notes }) => notes)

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
            notes: [`${kind}:${JSON.stringify(settings)}`],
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
    decode: fakeDecode('har'),
    sourceFileFormat: sourceFileFormatOf('har'),
  },
  'lifelabs-pdf': {
    format: 'lifelabs-pdf',
    detect: (_b: Uint8Array, name: string) => kindOf(name) === 'lifelabs-pdf',
    decode: fakeDecode('lifelabs-pdf'),
    sourceFileFormat: sourceFileFormatOf('lifelabs-pdf'),
  },
  dicom: {
    format: 'dicom',
    detect: (_b: Uint8Array, name: string) => kindOf(name) === 'dicom',
    decode: fakeDecode('dicom'),
    sourceFileFormat: sourceFileFormatOf('dicom'),
  },
}

describe('claimPicks', () => {
  it('property: every pick is claimed by exactly one format (or unrecognized), pick order kept within each', () => {
    fc.assert(
      fc.property(fc.array(pickArbitrary), (picks) => {
        const stamped = withIds(picks)
        const { claimed, unrecognized } = claimPicks(fakeRegistry, picks)
        const reclaimed = Object.values(claimed).flat().concat(unrecognized)
        expect(reclaimed.length).toBe(picks.length)
        for (const [kind, files] of Object.entries(claimed)) {
          expect(files).toEqual(stamped.filter((pick) => kindOf(pick.fileName) === kind))
        }
        expect(unrecognized).toEqual(stamped.filter((pick) => kindOf(pick.fileName) === undefined))
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('property: the id it stamps is the slot in the whole batch, whatever format claimed it', () => {
    fc.assert(
      fc.property(fc.array(pickArbitrary, { maxLength: 8 }), (picks) => {
        const { claimed, unrecognized } = claimPicks(fakeRegistry, picks)
        const everyPick = Object.values(claimed).flat().concat(unrecognized)
        const ids = new Map(everyPick.map((pick) => [pick.id, pick]))
        expect(ids.size).toBe(picks.length)
        for (const [index, pick] of picks.entries()) {
          expect(ids.get(`${index}:${pick.fileName}`)?.bytes).toEqual(pick.bytes)
        }
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })
})

describe('readPickedFiles', () => {
  it('property: every format gets its claimed files, unreadable files separate from decoded, unrecognized files collected', async () => {
    await fc.assert(
      fc.asyncProperty(batchArbitrary(8), async (picks) => {
        const batch = await Effect.runPromise(
          readPickedFiles(fakeRegistry, defaultFormatSettings, picks)
        )
        const stamped = withIds(picks)
        for (const kind of formatKinds) {
          const expectedFiles = stamped.filter((pick) => kindOf(pick.fileName) === kind)
          expect(formatCopiesIfRead(batch, kind) === undefined).toBe(expectedFiles.length === 0)
        }
        for (const formatCopies of batch.formats) {
          const expectedFiles = stamped.filter(
            (pick) => kindOf(pick.fileName) === formatCopies.format
          )
          expect(formatCopies.files).toEqual(expectedFiles)
          const expectedReadable = expectedFiles.filter((f) => f.bytes[0] !== 0)
          const expectedUnreadable = expectedFiles.filter((f) => f.bytes[0] === 0)
          expect(recordCopiesOf(formatCopies).length).toBe(expectedReadable.length)
          expect(formatCopies.unreadableFiles.length).toBe(expectedUnreadable.length)
        }
        const expectedUnrecognized = picks.filter((pick) => kindOf(pick.fileName) === undefined)
        expect(batch.unrecognizedFiles.length).toBe(expectedUnrecognized.length)
        for (const [index, file] of batch.unrecognizedFiles.entries()) {
          expect(file.title).toBe(expectedUnrecognized[index]?.fileName)
        }
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it('should decode each format under its own settings', async () => {
    const settings = {
      ...defaultFormatSettings,
      'lifelabs-pdf': {
        ...defaultFormatSettings['lifelabs-pdf'],
        timeZone: DateTime.zoneUnsafeMakeNamed('America/Vancouver'),
      },
    }
    const batch = await Effect.runPromise(
      readPickedFiles(fakeRegistry, settings, [{ fileName: 'pdf-a', bytes: new Uint8Array([1]) }])
    )
    expect(notesOf(formatCopiesOf(batch, 'lifelabs-pdf'))).toEqual([
      `lifelabs-pdf:${JSON.stringify(settings['lifelabs-pdf'])}`,
    ])
  })
})

describe('readFormatAgain', () => {
  it('property: only the changed format is read again, under its new settings and its old ids; every other format keeps its reference', async () => {
    await fc.assert(
      fc.asyncProperty(
        batchArbitrary(8),
        fc.constantFrom(...formatKinds),
        async (picks, changed) => {
          const before = await Effect.runPromise(
            readPickedFiles(fakeRegistry, defaultFormatSettings, picks)
          )
          const settings = { ...defaultFormatSettings, [changed]: { marker: 'changed' } }
          const after = await Effect.runPromise(
            readFormatAgain(fakeRegistry, settings, changed, before)
          )
          for (const kind of formatKinds) {
            if (kind !== changed) {
              expect(formatCopiesIfRead(after, kind)).toBe(formatCopiesIfRead(before, kind))
              continue
            }
            const copiesAfter = formatCopiesIfRead(after, kind)
            const copiesBefore = formatCopiesIfRead(before, kind)
            if (copiesBefore === undefined) {
              expect(after).toBe(before)
              continue
            }
            if (copiesAfter === undefined) throw expect.fail(`expected ${kind} to keep its copies`)
            // The ids the reviewer's choices are keyed by survive the re-read.
            expect(copiesAfter.files).toBe(copiesBefore.files)
            expect(copiesAfter.unreadableFiles.map((file) => file.id)).toEqual(
              copiesBefore.unreadableFiles.map((file) => file.id)
            )
            expect(importerAssignedKeys(copiesAfter)).toEqual(importerAssignedKeys(copiesBefore))
            for (const note of notesOf(copiesAfter)) {
              expect(note).toBe(`${changed}:${JSON.stringify(settings[changed])}`)
            }
          }
          expect(after.unrecognizedFiles).toBe(before.unrecognizedFiles)
        }
      ),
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
  it('should read a DICOM file into copies led by its source file, run a PDF through the extractor, and leave a text file unrecognized', async () => {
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
      readPickedFiles(formatRegistry, defaultFormatSettings, picks).pipe(
        Effect.provide(extractorReadingBlankPage)
      )
    )
    const dicom = formatCopiesOf(batch, 'dicom')
    const lifeLabs = formatCopiesOf(batch, 'lifelabs-pdf')
    expect(lifeLabs.files.map((file) => file.fileName)).toEqual(['blank.pdf'])
    expect(lifeLabs.unreadableFiles.map((file) => file.title)).toEqual(['blank.pdf'])
    expect(dicom.files.length).toBe(1)
    expect(dicom.copies[0]?.resource.resourceType).toBe('DocumentReference')
    expect(recordCopiesOf(dicom).length).toBeGreaterThan(0)
    expect(batch.unrecognizedFiles.length).toBe(1)
    expect(batch.unrecognizedFiles[0]?.title).toBe('notes.txt')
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
        readPickedFiles(formatRegistry, defaultFormatSettings, picks).pipe(
          Effect.provide(extractorReadingBlankPage)
        )
      )
      const dicom = formatCopiesOf(batch, 'dicom')
      expect(dicom.unreadableFiles).toEqual([])
      return recordCopiesOf(dicom).map(({ resource, provisionalId }) => ({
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
        const batch = await Effect.runPromise(
          readPickedFiles(fakeRegistry, defaultFormatSettings, picks)
        )
        const expected = formatKinds.filter((kind) =>
          picks.some((pick) => kindOf(pick.fileName) === kind)
        )
        expect(batch.formats.map(({ format }) => format)).toEqual(expected)
      }),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })

  it('reads no format for a batch of unrecognized picks only', async () => {
    const batch = await Effect.runPromise(
      readPickedFiles(fakeRegistry, defaultFormatSettings, [
        { fileName: 'txt-a', bytes: new Uint8Array([1]) },
      ])
    )
    expect(batch.formats).toEqual([])
  })
})

describe('unrecognized picks', () => {
  it('gives two same-named unrecognized picks distinct ids', async () => {
    const pick = (): PickedFile.NamedBytes => ({
      fileName: 'txt-same',
      bytes: new Uint8Array([1]),
    })
    const batch = await Effect.runPromise(
      readPickedFiles(fakeRegistry, defaultFormatSettings, [pick(), pick()])
    )
    const ids = batch.unrecognizedFiles.map((file) => file.id)
    expect(ids.length).toBe(2)
    expect(new Set(ids).size).toBe(2)
  })
})
