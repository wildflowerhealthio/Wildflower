import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import { persistTransactionBundle, searchAllOfType } from '@wildflowerhealthio/fhir-r4/clients'
import {
  fileSetRecordsOf,
  ImportPlan,
  IncomingResource,
  RecordChoice,
  RecordKeyed,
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

/** A one-result report under `labNo` for the patient printed as `name`, born Jan 02 1990, printing no health card number. */
const reportOf = (labNo: string, name = 'BANKS, TYRA'): Report => ({
  labNo,
  referenceNumber: '',
  referringSiteId: '',
  patient: {
    name,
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

/** The plan of `pick` against what the server of `runSmart` holds; a LifeLabs pick reads as `reports`. */
const planOf = async (
  runSmart: RunSmart,
  pick: PickedFile.NamedBytes,
  reports: readonly Report[]
): Promise<ImportPlan.Type> => {
  const read = await Effect.runPromise(
    readPickedFiles(formatRegistry, [pick]).pipe(
      Effect.provideService(PositionedTextExtractor, {
        extract: () => Effect.succeed(layoutDocument(reports)),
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

/** Writes what `plan`, every record of it decided, adds to the server of `runSmart`. */
const importOnto = async (runSmart: RunSmart, plan: ImportPlan.Type): Promise<void> => {
  const { resources } = ImportWrite.match(
    ImportWrite.of(resolvePlan(DateTime.unsafeMake('2026-09-01T00:00:00Z'), plan)),
    {
      Ready: (ready) => ready,
      Blocked: () => {
        throw new Error('Every record of the plan is decided')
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

/** `plan` with each record asked about merged into the first stored record it matches, as a reviewer links it by hand. */
const linkedToTheirMatches = (plan: ImportPlan.Type): ImportPlan.Type =>
  plan.entries.reduce(
    (linked, entry) =>
      entry.suggestion.reason._tag === 'MatchNotCertain'
        ? ImportPlan.choose(
            linked,
            [RecordKeyed.keyOf(entry)],
            RecordChoice.mergeTakingNoField(entry.suggestion.reason.matches[0].resource)
          )
        : linked,
    plan
  )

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
    await importOnto(runSmart, await planOf(runSmart, lifeLabsPick(first), [first]))
    const namesake = reportOf('2026-JJ0000002')

    // Act
    const plan = await planOf(runSmart, lifeLabsPick(namesake), [namesake])

    // Assert
    expect(patientReasonOf(plan)).toEqual(['MatchNotCertain'])
  })

  it('should ask about its own stored Patient when read again, and about each record named on it', async () => {
    // Arrange
    const runSmart = routingServer({})
    const report = reportOf('2026-JJ0000001')
    await importOnto(runSmart, await planOf(runSmart, lifeLabsPick(report), [report]))

    // Act
    const plan = await planOf(runSmart, lifeLabsPick(report), [report])

    // Assert
    expect(reasonsOf(plan)).toEqual([
      ['Patient', 'MatchNotCertain'],
      ['Observation', 'MatchNotCertain'],
      ['DiagnosticReport', 'MatchNotCertain'],
    ])
    expect(areAllUndecided(plan)).toBe(true)
  })
})

describe('a LifeLabs report printing no health card number, read again once stored', () => {
  it('should write no second copy once the reviewer links the Patient and each stored record, its new records on the stored Patient', async () => {
    // Arrange
    const runSmart = routingServer({})
    const stored = reportOf('2026-JJ0000001')
    const later = reportOf('2026-JJ0000002')
    await importOnto(runSmart, await planOf(runSmart, lifeLabsPick(stored), [stored]))
    const storedPatientIds = (await runSmart(searchAllOfType('Patient', { pageSize: 50 }))).map(
      ({ id }) => id
    )
    const plan = await planOf(runSmart, lifeLabsPick(later), [stored, later])

    // Act
    await importOnto(runSmart, linkedToTheirMatches(plan))

    // Assert
    const patients = await runSmart(searchAllOfType('Patient', { pageSize: 50 }))
    const observations = await runSmart(searchAllOfType('Observation', { pageSize: 50 }))
    const reports = await runSmart(searchAllOfType('DiagnosticReport', { pageSize: 50 }))
    expect(patients.map(({ id }) => id)).toEqual(storedPatientIds)
    expect([observations.length, reports.length]).toEqual([2, 2])
    expect(new Set([...observations, ...reports].map(({ subject }) => subject?.reference))).toEqual(
      new Set(storedPatientIds.map((id) => `Patient/${id}`))
    )
  })

  // A blank name gives name matching nothing to compare: the stored Patient
  // is not found, and a second one is saved with nobody asked. Its records
  // match their stored copies by Lab No, on another Patient, and are asked about.
  it('should save a Patient with a blank name as new again, nobody asked, and ask about each record named on it', async () => {
    // Arrange
    const runSmart = routingServer({})
    const report = reportOf('2026-JJ0000001', '')
    await importOnto(runSmart, await planOf(runSmart, lifeLabsPick(report), [report]))

    // Act
    const plan = await planOf(runSmart, lifeLabsPick(report), [report])

    // Assert
    expect(reasonsOf(plan)).toEqual([
      ['Patient', 'NoMatch'],
      ['Observation', 'MatchNotCertain'],
      ['DiagnosticReport', 'MatchNotCertain'],
    ])
    expect(
      plan.entries
        .filter((entry) => IncomingResource.resourceTypeOf(entry) === 'Patient')
        .map(({ suggestion }) => Option.map(suggestion.choice, ({ _tag }) => _tag))
    ).toEqual([Option.some('SaveAsNewRecord')])
    expect(
      plan.entries.flatMap(({ suggestion: { reason } }) =>
        reason._tag === 'MatchNotCertain'
          ? reason.matches.map(({ basis }) =>
              basis._tag === 'ByIdentifier'
                ? Option.map(basis.evidenceOfDifferentEntities, ({ _tag }) => _tag)
                : Option.none()
            )
          : []
      )
    ).toEqual([Option.some('PatientsAtOdds'), Option.some('PatientsAtOdds')])
  })
})

describe('a DICOM study stating no Patient ID, with a name and birth date', () => {
  it('should ask about a stored namesake born the same day, not link to them', async () => {
    // Arrange
    const runSmart = routingServer({})
    await importOnto(runSmart, await planOf(runSmart, dicomStudyPick('1.2.3.4.5', 'ACC001'), []))

    // Act
    const plan = await planOf(runSmart, dicomStudyPick('1.2.3.4.6', 'ACC002'), [])

    // Assert
    expect(patientReasonOf(plan)).toEqual(['MatchNotCertain'])
  })

  it('should ask about its own stored Patient when read again, and about each record named on it', async () => {
    // Arrange
    const runSmart = routingServer({})
    const pick = dicomStudyPick('1.2.3.4.5', 'ACC001')
    await importOnto(runSmart, await planOf(runSmart, pick, []))

    // Act
    const plan = await planOf(runSmart, pick, [])

    // Assert
    expect(reasonsOf(plan)).toEqual([
      ['Patient', 'MatchNotCertain'],
      ['ServiceRequest', 'MatchNotCertain'],
      ['ImagingStudy', 'MatchNotCertain'],
    ])
    expect(areAllUndecided(plan)).toBe(true)
  })
})
