import { makeDicomSettings } from '@wildflowerhealthio/dicom-importer-core'
import { HealthCardIdentifier } from '@wildflowerhealthio/fhir-ca-infoway'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { fileSetRecordsOf, FileSet } from '@wildflowerhealthio/importer-core/domain'
import { formatRegistry, type FormatSettings } from '@wildflowerhealthio/importer-core/formats'
import {
  importFileSetRecordsWithSuggestions,
  importWithSuggestions,
} from '@wildflowerhealthio/importer-core/import-with-suggestions'
import {
  FindCandidates,
  FindExternalReferenceTargets,
  readFileSetAgain,
  readPickedFiles,
} from '@wildflowerhealthio/importer-core/planning'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { makeLifeLabsPdfSettings } from '@wildflowerhealthio/lifelabs-pdf-importer-core'
import { PositionedTextExtractor } from '@wildflowerhealthio/positioned-text'
import { Array as Arr, DateTime, Effect, Layer, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { dicomPick, lifeLabsPick, printedDocumentOf } from './generated-picks.ts'

/**
 * Covers one batch whose file sets of one format are read under different
 * settings, through the real registry: each file set read again under its
 * own settings is written under them, and a LifeLabs report its health
 * card's province rejects is read once its province is set.
 */

/** An extractor that reads a picked "PDF" as the positioned text it carries. */
const extractorReadingPrintedText = Layer.succeed(PositionedTextExtractor, {
  extract: (bytes) => Effect.sync(() => printedDocumentOf(bytes)),
})

const TORONTO = DateTime.zoneUnsafeMakeNamed('America/Toronto')
const TOKYO = DateTime.zoneUnsafeMakeNamed('Asia/Tokyo')

/** The LifeLabs settings with the health card province `healthCardProvince`, Ontario by default. */
const lifeLabsSettingsIn = (
  healthCardProvince: FormatSettings['lifelabs-pdf']['healthCardProvince']
): FormatSettings['lifelabs-pdf'] =>
  makeLifeLabsPdfSettings({
    ...formatRegistry['lifelabs-pdf'].defaultSettings,
    healthCardProvince,
  })

/** The registry with DICOM's default time zone `timeZone` and LifeLabs' default province `healthCardProvince`. */
const registryWithDefaults = (
  timeZone: DateTime.TimeZone.Named,
  healthCardProvince: FormatSettings['lifelabs-pdf']['healthCardProvince']
): typeof formatRegistry => ({
  ...formatRegistry,
  dicom: { ...formatRegistry.dicom, defaultSettings: makeDicomSettings({ timeZone }) },
  'lifelabs-pdf': {
    ...formatRegistry['lifelabs-pdf'],
    defaultSettings: lifeLabsSettingsIn(healthCardProvince),
  },
})

/**
 * The LifeLabs report picked as `fileName`, its bytes ending in
 * `trailingNewlines` newlines: the printed text reads the same, but two
 * picks of different endings are two files, not one file picked twice,
 * which the read would skip.
 */
const reportPick = (fileName: string, trailingNewlines = 0): Effect.Effect<PickedFile.NamedBytes> =>
  Effect.map(lifeLabsPick(), (pick) => ({
    fileName,
    bytes: new Uint8Array([
      ...pick.bytes,
      ...new TextEncoder().encode('\n'.repeat(trailingNewlines)),
    ]),
  }))

/** `effect` run with the printed-text extractor. */
const run = <A>(effect: Effect.Effect<A, unknown, PositionedTextExtractor>): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.provide(extractorReadingPrintedText)))

/** The `started` of each `ImagingStudy` among `resources`. */
const studyStartsOf = (resources: readonly FhirResourceWithId[]): readonly (string | null)[] =>
  resources.flatMap((resource) =>
    resource.resourceType === 'ImagingStudy' ? [resource.started ?? null] : []
  )

/** Every identifier system of a `Patient` among `resources`. */
const patientSystemsOf = (resources: readonly FhirResourceWithId[]): ReadonlySet<string> =>
  new Set(
    resources.flatMap((resource) =>
      resource.resourceType === 'Patient'
        ? (resource.identifier ?? []).flatMap(({ system }) =>
            system === null ? [] : [system.href]
          )
        : []
    )
  )

describe('file sets of one format read under different settings', () => {
  it('should write two DICOM studies under two time zones and two LifeLabs reports under two provinces, each under its own', async () => {
    // Arrange — every file set first read under Toronto and Ontario
    const registry = registryWithDefaults(TORONTO, 'ON')
    const [studyAPick, studyBPick, reportAPick, reportBPick] = await run(
      Effect.all([
        dicomPick('study-a.dcm', 'chest-x-ray'),
        dicomPick('study-b.dcm', 'chest-x-ray-again'),
        reportPick('report-a.pdf'),
        reportPick('report-b.pdf', 1),
      ])
    )
    const read = await run(
      readPickedFiles(registry, [studyAPick, studyBPick, reportAPick, reportBPick])
    )
    const fileSetOf = (fileName: string): FileSet.Type =>
      Option.getOrThrow(
        Arr.findFirst(read.fileSets, ({ pickedFiles }) =>
          pickedFiles.some((pickedFile) => pickedFile.fileName === fileName)
        )
      )
    const [studyA, studyB, reportA, reportB] = [
      'study-a.dcm',
      'study-b.dcm',
      'report-a.pdf',
      'report-b.pdf',
    ].map(fileSetOf)
    if (
      studyA === undefined ||
      studyB?.format !== 'dicom' ||
      reportA === undefined ||
      reportB?.format !== 'lifelabs-pdf'
    )
      throw new Error('Two studies and two reports are read')

    // Act — study b read again under Tokyo, report b under another province
    const [studyBInTokyo, reportBOther] = await run(
      Effect.all([
        readFileSetAgain(registry, studyB, makeDicomSettings({ timeZone: TOKYO })),
        readFileSetAgain(registry, reportB, lifeLabsSettingsIn('Other')),
      ])
    )
    const fileSets = [studyA, studyBInTokyo, reportA, reportBOther]
    const { resources } = await run(
      importFileSetRecordsWithSuggestions(
        fileSetRecordsOf({ fileSets }),
        FindCandidates.nothingFound,
        FindExternalReferenceTargets.nothingFound
      )
    )
    const [studyBAloneInTokyo] = await run(
      Effect.map(
        importWithSuggestions(
          registryWithDefaults(TOKYO, 'ON'),
          [studyBPick],
          FindCandidates.nothingFound,
          FindExternalReferenceTargets.nothingFound
        ),
        ({ resources: alone }) => studyStartsOf(alone)
      )
    )
    const [studyAAloneInToronto] = await run(
      Effect.map(
        importWithSuggestions(
          registry,
          [studyAPick],
          FindCandidates.nothingFound,
          FindExternalReferenceTargets.nothingFound
        ),
        ({ resources: alone }) => studyStartsOf(alone)
      )
    )

    // Assert
    const patientSystems = patientSystemsOf(resources)
    expect({
      read: fileSets.map(FileSet.isRead),
      readUnder: fileSets.map(({ settings }) => settings),
      studyStarts: new Set(studyStartsOf(resources)),
      ontarioCard: patientSystems.has(HealthCardIdentifier.HealthCardNumberSystem.ON),
      otherCard: patientSystems.has(HealthCardIdentifier.HealthCardNumberSystem.Other),
    }).toEqual({
      read: [true, true, true, true],
      readUnder: [
        makeDicomSettings({ timeZone: TORONTO }),
        makeDicomSettings({ timeZone: TOKYO }),
        lifeLabsSettingsIn('ON'),
        lifeLabsSettingsIn('Other'),
      ],
      studyStarts: new Set([studyAAloneInToronto, studyBAloneInTokyo]),
      ontarioCard: true,
      otherCard: true,
    })
    expect(studyAAloneInToronto).not.toEqual(studyBAloneInTokyo)
  })

  it('should read as unreadable a LifeLabs report its health card’s province rejects, and read it once its province is set', async () => {
    // Arrange — the report prints an Ontario health card, read as British Columbia's
    const registry = registryWithDefaults(TORONTO, 'BC')
    const read = await run(
      Effect.flatMap(reportPick('report.pdf'), (pick) => readPickedFiles(registry, [pick]))
    )
    const [report] = read.fileSets
    if (report?.format !== 'lifelabs-pdf') throw new Error('One report is read')

    // Act
    const readUnderOntario = await run(readFileSetAgain(registry, report, lifeLabsSettingsIn('ON')))

    // Assert
    expect({
      read: report._tag,
      error: report._tag === 'Unreadable' ? report.error._tag : null,
      readAgain: readUnderOntario._tag,
      unreadableFiles: read.unreadableFiles,
    }).toEqual({ read: 'Unreadable', error: 'ParseError', readAgain: 'Read', unreadableFiles: [] })
  })
})
