import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import { persistTransactionBundle } from '@wildflowerhealthio/fhir-r4/clients'
import {
  fileSetRecordsOf,
  type ImportPlan,
  IncomingResource,
  type PlanEntry,
  RecordKeyed,
  RecordReferences,
} from '@wildflowerhealthio/importer-core/domain'
import {
  FindCandidates,
  FindExternalReferenceTargets,
  planImport,
  readPickedFiles,
} from '@wildflowerhealthio/importer-core/planning'
import { ImportWrite, resolvePlan } from '@wildflowerhealthio/importer-core/review'
import { layoutDocument } from '@wildflowerhealthio/lifelabs-pdf-importer-core/test-helpers'
import { PositionedTextExtractor } from '@wildflowerhealthio/positioned-text'
import { Array as Arr, DateTime, Effect, Equal, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { formatRegistry } from './registry.ts'
import { routingServer } from './screen-server.test-helpers.ts'

/**
 * Two LifeLabs PDFs whose Patients print one health card number, planned
 * together. A Patient has no source record id, so the two are two records
 * whoever they are, and whether they are one person is asked. Their printed
 * text stands in for pdfjs.
 */

type Report = Parameters<typeof layoutDocument>[0][number]

/** A one-result report under `labNo` for the patient printed as `name`, born `dateOfBirth`, of health card `1234567890 AB`, ordered by the doctor printed as `orderedBy` when given. */
const reportOf = (labNo: string, name: string, dateOfBirth: string, orderedBy = ''): Report => ({
  labNo,
  referenceNumber: '',
  referringSiteId: '',
  patient: {
    name,
    age: '',
    sex: 'F',
    dateOfBirth,
    healthCardNumber: '1234567890 AB',
    phone: '',
  },
  orderedBy,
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

/** A PDF pick under `fileName` whose printed text is `report`: its bytes name the file, so each pick is its own. */
interface Pick {
  readonly fileName: string
  readonly report: Report
}

/** The plan of `picks`, read together, against what the server of `runSmart` holds. */
const planOf = async (runSmart: RunSmart, picks: readonly Pick[]): Promise<ImportPlan.Type> => {
  const bytesTextOf = (fileName: string): string => `%PDF-1.7\n%${fileName}\n`
  const decoder = new TextDecoder()
  const documentByBytesText = new Map<string, ReturnType<typeof layoutDocument>>(
    picks.map(({ fileName, report }) => [bytesTextOf(fileName), layoutDocument([report])])
  )
  const read = await Effect.runPromise(
    readPickedFiles(
      formatRegistry,
      picks.map(({ fileName }) => ({
        fileName,
        bytes: new TextEncoder().encode(bytesTextOf(fileName)),
        lastModified: Option.none(),
      }))
    ).pipe(
      Effect.provideService(PositionedTextExtractor, {
        extract: (bytes) =>
          Effect.succeed(documentByBytesText.get(decoder.decode(bytes)) ?? layoutDocument([])),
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

/** Whether `entry` was read from the file `fileName`: one of its file-set records is. */
const isFromFile = (entry: PlanEntry.Type, fileName: string): boolean =>
  entry.record.batchScopedKeys.some((batchScopedKey) => batchScopedKey.includes(`:${fileName}/`))

/** The entries of `plan` of `resourceType`. */
const entriesOfType = (plan: ImportPlan.Type, resourceType: string): readonly PlanEntry.Type[] =>
  plan.entries.filter((entry) => IncomingResource.resourceTypeOf(entry) === resourceType)

/**
 * The files each Patient of `plan` is read from, beside the files of the
 * records that name it: a Patient's results and reports named on it.
 */
const patientsAndTheirReferrersOf = (
  plan: ImportPlan.Type,
  fileNames: readonly string[]
): readonly { readonly patientFrom: string[]; readonly referrersFrom: string[] }[] => {
  const filesOf = (entry: PlanEntry.Type): string[] =>
    fileNames.filter((fileName) => isFromFile(entry, fileName))
  return entriesOfType(plan, 'Patient').map((patient) => ({
    patientFrom: filesOf(patient),
    referrersFrom: Arr.dedupe(
      RecordReferences.referrersOf(plan.recordReferences, RecordKeyed.keyOf(patient)).flatMap(
        (key) =>
          Option.toArray(
            Arr.findFirst(plan.entries, (entry) => Equal.equals(RecordKeyed.keyOf(entry), key))
          ).flatMap(filesOf)
      )
    ),
  }))
}

/** The questions `plan` asks about its records of `resourceType`: the files of the records each asks about, and of those it presumes one person. */
const questionsAboutType = (
  plan: ImportPlan.Type,
  resourceType: 'Patient' | 'Practitioner',
  fileNames: readonly string[]
): readonly { readonly askedAbout: string[]; readonly presumedOnePerson: string[] }[] => {
  const filesOfKeys = (keys: readonly RecordKeyed.Type[]): string[] =>
    entriesOfType(plan, resourceType)
      .filter((entry) => keys.some((key) => RecordKeyed.sameKey(key, entry)))
      .flatMap((entry) => fileNames.filter((fileName) => isFromFile(entry, fileName)))
  return plan.samePersonQuestions
    .map(({ question }) => ({
      askedAbout: filesOfKeys(question.recordKeys),
      presumedOnePerson: filesOfKeys(question.presumedOnePerson),
    }))
    .filter(({ askedAbout }) => Arr.isNonEmptyArray(askedAbout))
}

/** The question `plan` asks about its Patients ({@link questionsAboutType}). */
const patientQuestionsOf = (
  plan: ImportPlan.Type,
  fileNames: readonly string[]
): ReturnType<typeof questionsAboutType> => questionsAboutType(plan, 'Patient', fileNames)

const FILE_NAMES = ['tyra.pdf', 'nadia.pdf']

describe('two LifeLabs PDFs printing one health card number', () => {
  it('should plan two Patients of two people, ask whether they are one, say they share the number, and keep each file’s results on its own', async () => {
    // Arrange
    const runSmart = routingServer({})

    // Act
    const plan = await planOf(runSmart, [
      { fileName: 'tyra.pdf', report: reportOf('2026-JJ0000001', 'BANKS, TYRA', 'Jan 02 1990') },
      { fileName: 'nadia.pdf', report: reportOf('2026-JJ0000002', 'BANKS, NADIA', 'Mar 05 2012') },
    ])

    // Assert
    expect(patientsAndTheirReferrersOf(plan, FILE_NAMES)).toEqual([
      { patientFrom: ['tyra.pdf'], referrersFrom: ['tyra.pdf'] },
      { patientFrom: ['nadia.pdf'], referrersFrom: ['nadia.pdf'] },
    ])
    expect(patientQuestionsOf(plan, FILE_NAMES)).toEqual([
      { askedAbout: ['tyra.pdf', 'nadia.pdf'], presumedOnePerson: [] },
    ])
    expect(
      plan.samePersonQuestions.flatMap(({ question }) =>
        question.matchingPairs.map(({ basis }) => basis._tag)
      )
    ).toEqual(['ByIdentifier'])
  })

  it('should plan two Patients of one person, ask once with both presumed one, and keep each file’s results on its own until answered', async () => {
    // Arrange
    const runSmart = routingServer({})

    // Act
    const plan = await planOf(runSmart, [
      { fileName: 'tyra.pdf', report: reportOf('2026-JJ0000001', 'BANKS, TYRA', 'Jan 02 1990') },
      { fileName: 'nadia.pdf', report: reportOf('2026-JJ0000002', 'BANKS, TYRA', 'Jan 02 1990') },
    ])

    // Assert
    expect(patientsAndTheirReferrersOf(plan, FILE_NAMES)).toEqual([
      { patientFrom: ['tyra.pdf'], referrersFrom: ['tyra.pdf'] },
      { patientFrom: ['nadia.pdf'], referrersFrom: ['nadia.pdf'] },
    ])
    expect(patientQuestionsOf(plan, FILE_NAMES)).toEqual([
      { askedAbout: ['tyra.pdf', 'nadia.pdf'], presumedOnePerson: ['tyra.pdf', 'nadia.pdf'] },
    ])
  })

  it('should find each file’s Patient on a server holding the first file’s import, suggesting neither as new', async () => {
    // Arrange
    const runSmart = routingServer({})
    const tyra = {
      fileName: 'tyra.pdf',
      report: reportOf('2026-JJ0000001', 'BANKS, TYRA', 'Jan 02 1990'),
    }
    const { resources } = ImportWrite.match(
      ImportWrite.of(
        resolvePlan(DateTime.unsafeMake('2026-09-01T00:00:00Z'), await planOf(runSmart, [tyra]))
      ),
      {
        Ready: (ready) => ready,
        Blocked: () => {
          throw new Error('Nothing on an empty server needs a decision')
        },
      }
    )
    if (!Arr.isNonEmptyReadonlyArray(resources)) throw new Error('A report has records')
    await runSmart(persistTransactionBundle(resources))

    // Act
    const plan = await planOf(runSmart, [
      tyra,
      { fileName: 'nadia.pdf', report: reportOf('2026-JJ0000002', 'BANKS, TYRA', 'Jan 02 1990') },
    ])

    // Assert
    expect(entriesOfType(plan, 'Patient').map(({ suggestion }) => suggestion.reason._tag)).toEqual([
      'MatchCertain',
      'MatchCertain',
    ])
  })
})

describe('LifeLabs PDFs naming one doctor by printed name', () => {
  const TYRA = ['BANKS, TYRA', 'Jan 02 1990'] as const
  const IN_FULL = 'ALEX MIN HO CHAN'

  it('should ask once about the doctors of one last name, the two named alike presumed one and the one whose family name holds initials too not, and not about another family’s', async () => {
    // Arrange
    const fileNames = ['march.pdf', 'june.pdf', 'september.pdf', 'wong.pdf']

    // Act
    const plan = await planOf(routingServer({}), [
      { fileName: 'march.pdf', report: reportOf('2026-JJ0000001', ...TYRA, IN_FULL) },
      { fileName: 'june.pdf', report: reportOf('2026-JJ0000002', ...TYRA, IN_FULL) },
      {
        fileName: 'september.pdf',
        report: reportOf('2026-JJ0000003', ...TYRA, 'M.H. CHAN DR. ALEX'),
      },
      { fileName: 'wong.pdf', report: reportOf('2026-JJ0000004', ...TYRA, 'M.H. WONG DR. ALEX') },
    ])

    // Assert
    expect(questionsAboutType(plan, 'Practitioner', fileNames)).toEqual([
      {
        askedAbout: ['march.pdf', 'june.pdf', 'september.pdf'],
        presumedOnePerson: ['march.pdf', 'june.pdf'],
      },
    ])
  })
})
