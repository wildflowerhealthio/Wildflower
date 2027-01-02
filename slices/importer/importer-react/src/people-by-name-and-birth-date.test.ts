import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import { persistTransactionBundle } from '@wildflowerhealthio/fhir-r4/clients'
import {
  fileSetRecordsOf,
  type ImportPlan,
  IncomingResource,
} from '@wildflowerhealthio/importer-core/domain'
import {
  FindCandidates,
  FindExternalReferenceTargets,
  planImport,
  readPickedFiles,
} from '@wildflowerhealthio/importer-core/planning'
import { ImportWrite, resolvePlan } from '@wildflowerhealthio/importer-core/review'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { layoutDocument } from '@wildflowerhealthio/lifelabs-pdf-importer-core/test-helpers'
import { PositionedTextExtractor } from '@wildflowerhealthio/positioned-text'
import { Array as Arr, DateTime, Effect, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { formatRegistry } from './registry.ts'
import { dicomPick } from './screen-fixtures.ts'
import { routingServer } from './screen-server.test-helpers.ts'

/**
 * Patients a file names only by a name and birth date, a LifeLabs report
 * printing no health card number and a DICOM study stating no Patient ID,
 * planned against a server. Neither carries an identifier, so a stored
 * Patient is found by name and birth date, a match that is never certain:
 * a namesake born the same day is asked about, not linked. A LifeLabs
 * report's printed text stands in for pdfjs.
 */

type Report = Parameters<typeof layoutDocument>[0][number]

/** A one-result report under `labNo` for Tyra Banks, born Jan 02 1990, printing no health card number. */
const reportOf = (labNo: string): Report => ({
  labNo,
  referenceNumber: '',
  referringSiteId: '',
  patient: {
    name: 'BANKS, TYRA',
    age: '',
    sex: 'F',
    dateOfBirth: 'Jan 02 1990',
    healthCardNumber: '',
    phone: '',
  },
  orderedBy: '',
  copyTo: [],
  dateOfService: 'Aug 13 2026 13:02',
  reportedOn: 'Aug 14 2026 11:37',
  lab: { addressLines: ['100 International Blvd.'], telephone: '', tollFree: '', fax: '' },
  status: 'FINAL RESULTS',
  pageNumbers: [1],
  sections: [
    {
      name: 'Chemistry',
      comments: [],
      groups: [
        {
          name: 'Electrolytes',
          rows: [
            {
              name: 'Sodium',
              flag: '',
              result: '140',
              referenceRange: '',
              unit: 'mmol/L',
              labLicence: '#5687',
              comments: [],
            },
          ],
        },
      ],
    },
  ],
})

/** A LifeLabs PDF pick whose printed text is `report`. */
const lifeLabsPick = (report: Report): PickedFile.NamedBytes => ({
  fileName: `${report.labNo}.pdf`,
  bytes: new TextEncoder().encode(`%PDF-1.7\n%${report.labNo}\n`),
  lastModified: Option.none(),
})

/** One `.dcm` of the study `studyInstanceUid`, ordered as `accessionNumber`, of John Doe, born 1980-01-01, with no Patient ID. */
const dicomStudyPick = (studyInstanceUid: string, accessionNumber: string): PickedFile.NamedBytes =>
  dicomPick(`${studyInstanceUid}.dcm`, {
    StudyInstanceUID: studyInstanceUid,
    SeriesInstanceUID: `${studyInstanceUid}.1`,
    SOPInstanceUID: `${studyInstanceUid}.1.1`,
    AccessionNumber: accessionNumber,
    PatientID: undefined,
    PatientBirthDate: '19800101',
  })

/** The plan of `pick` against what the server of `runSmart` holds; a LifeLabs pick reads as `report`. */
const planOf = async (
  runSmart: RunSmart,
  pick: PickedFile.NamedBytes,
  report: Option.Option<Report>
): Promise<ImportPlan.Type> => {
  const read = await Effect.runPromise(
    readPickedFiles(formatRegistry, [pick]).pipe(
      Effect.provideService(PositionedTextExtractor, {
        extract: () => Effect.succeed(layoutDocument(Option.toArray(report))),
      })
    )
  )
  return runSmart(
    planImport(
      fileSetRecordsOf(read),
      FindCandidates.findCandidatesOnServer,
      FindExternalReferenceTargets.findExternalReferenceTargetsOnServer
    )
  )
}

/** Writes what `plan`, planned onto an empty server, adds to the server of `runSmart`. */
const importOnto = async (runSmart: RunSmart, plan: ImportPlan.Type): Promise<void> => {
  const { resources } = ImportWrite.match(
    ImportWrite.of(resolvePlan(DateTime.unsafeMake('2026-09-01T00:00:00Z'), plan)),
    {
      Ready: (ready) => ready,
      Blocked: () => {
        throw new Error('Nothing on an empty server needs a decision')
      },
    }
  )
  if (!Arr.isNonEmptyReadonlyArray(resources)) throw new Error('A file has records')
  await runSmart(persistTransactionBundle(resources))
}

/** Why each record of `plan` but its source file is suggested what it is, by its type. */
const reasonsOf = (plan: ImportPlan.Type): readonly (readonly [string, string])[] =>
  plan.entries
    .map((entry) => [IncomingResource.resourceTypeOf(entry), entry.suggestion.reason._tag] as const)
    .filter(([resourceType]) => resourceType !== 'DocumentReference')

/** Whether each record of `plan` but its source file is left undecided, for the reviewer to choose. */
const areAllUndecided = (plan: ImportPlan.Type): boolean =>
  plan.entries
    .filter((entry) => IncomingResource.resourceTypeOf(entry) !== 'DocumentReference')
    .every(({ suggestion }) => Option.isNone(suggestion.choice))

/** The reason the one Patient of `plan` is suggested what it is. */
const patientReasonOf = (plan: ImportPlan.Type): readonly string[] =>
  reasonsOf(plan)
    .filter(([resourceType]) => resourceType === 'Patient')
    .map(([, reason]) => reason)

describe('a LifeLabs report printing no health card number', () => {
  it('should ask about a stored namesake born the same day, not link to them', async () => {
    // Arrange
    const runSmart = routingServer({})
    const first = reportOf('2026-JJ0000001')
    await importOnto(runSmart, await planOf(runSmart, lifeLabsPick(first), Option.some(first)))
    const namesake = reportOf('2026-JJ0000002')

    // Act
    const plan = await planOf(runSmart, lifeLabsPick(namesake), Option.some(namesake))

    // Assert
    expect(patientReasonOf(plan)).toEqual(['MatchNotCertain'])
  })

  it('should ask about its own stored Patient when read again, and about each record named on it', async () => {
    // Arrange
    const runSmart = routingServer({})
    const report = reportOf('2026-JJ0000001')
    await importOnto(runSmart, await planOf(runSmart, lifeLabsPick(report), Option.some(report)))

    // Act
    const plan = await planOf(runSmart, lifeLabsPick(report), Option.some(report))

    // Assert
    expect(reasonsOf(plan)).toEqual([
      ['Patient', 'MatchNotCertain'],
      ['Observation', 'MatchNotCertain'],
      ['DiagnosticReport', 'MatchNotCertain'],
    ])
    expect(areAllUndecided(plan)).toBe(true)
  })
})

describe('a DICOM study stating no Patient ID, with a name and birth date', () => {
  it('should ask about a stored namesake born the same day, not link to them', async () => {
    // Arrange
    const runSmart = routingServer({})
    await importOnto(
      runSmart,
      await planOf(runSmart, dicomStudyPick('1.2.3.4.5', 'ACC001'), Option.none())
    )

    // Act
    const plan = await planOf(runSmart, dicomStudyPick('1.2.3.4.6', 'ACC002'), Option.none())

    // Assert
    expect(patientReasonOf(plan)).toEqual(['MatchNotCertain'])
  })

  it('should ask about its own stored Patient when read again, and about each record named on it', async () => {
    // Arrange
    const runSmart = routingServer({})
    const pick = dicomStudyPick('1.2.3.4.5', 'ACC001')
    await importOnto(runSmart, await planOf(runSmart, pick, Option.none()))

    // Act
    const plan = await planOf(runSmart, pick, Option.none())

    // Assert
    expect(reasonsOf(plan)).toEqual([
      ['Patient', 'MatchNotCertain'],
      ['ServiceRequest', 'MatchNotCertain'],
      ['ImagingStudy', 'MatchNotCertain'],
    ])
    expect(areAllUndecided(plan)).toBe(true)
  })
})
