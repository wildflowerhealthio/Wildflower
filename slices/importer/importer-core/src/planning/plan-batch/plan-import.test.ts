import {
  DecodedFileSet,
  DecodedResource,
  type DecodedRecord,
  type FormatDecode,
  PickedFile,
  Section,
  SectionedList,
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Cause, Effect, Exit, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  type ImportPlan,
  IncomingRecord,
  FileSetMember,
  RecordReviewed,
  RecordKeyed,
  RecordReferences,
  IncomingResource,
  OnePerRecord,
  PlanEntry,
} from '../../domain/index.ts'
import { importFileSetRecordsWithSuggestions } from '../../import-with-suggestions/index.ts'
import { PlanResolution, possibleMergeIntoPicked } from '../../review/index.ts'
import {
  derivedId,
  detached,
  NAMES,
  observationWire,
  prescriptionWire,
  samplePrescriptionWire,
  sampleTyraWire,
  SOURCE,
  stored,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import {
  decodedOf,
  PICKED_FILE,
  placedFileSetRecordsOf,
  runAgainst,
  sourceFileFormat,
} from '../../testing/plan-import.test-helpers.ts'
import { resolutionOf } from '../../testing/resolve-plan.test-helpers.ts'
import * as CandidateAnswers from './find-on-server/candidate-answers.ts'
import * as ExternalReferenceTargetAnswers from './find-on-server/external-reference-target-answers.ts'
import * as FindCandidates from './find-on-server/find-candidates.ts'
import * as FindExternalReferenceTargets from './find-on-server/find-external-reference-targets.ts'
import { planImport } from './plan-import.ts'

/**
 * Covers building an import's plan: its file-set records grouped into records, matched
 * once against the server the caller names, and suggested.
 */

/**
 * Each record of `plan` as its reason, and its differences from the
 * existing record its effective choice merges it into (`possibleMergeIntoPicked`);
 * `None` for a record that merges into none.
 */
const reasonsAndDifferencesOf = (plan: ImportPlan.Type): readonly unknown[] =>
  plan.entries.map((entry) => ({
    reason: entry.suggestion.reason._tag,
    differences: Option.map(
      RecordReviewed.effectiveChoiceIfMergeIntoExisting(entry),
      ({ existing }) =>
        Option.getOrThrow(possibleMergeIntoPicked(plan, RecordKeyed.keyOf(entry), existing))
          .differences
    ),
  }))

const BINARY_URL = new URL('https://fhir.example/r4/Binary/report-1')

/** One file set of the test format: `fileName`'s records under their file-set-scoped keys. */
interface TestFileSet {
  readonly fileName: string
  readonly records: readonly DecodedRecord.Type[]
}

/** A decode of the test format holding `fileSets`, each from one picked file of its own bytes, hashed. */
const decodedOfFileSets = async (
  fileSets: readonly TestFileSet[]
): Promise<FormatDecode.Decoded<'har', PickedFile.WithContentHash>> => {
  const pickedFiles = await Effect.runPromise(
    Effect.forEach(fileSets, ({ fileName }, index) =>
      PickedFile.precomputeContentHash({
        id: `${index + 1}:${fileName}`,
        fileName,
        bytes: new Uint8Array([index + 1]),
        lastModified: Option.none(),
      })
    )
  )
  return {
    format: 'har',
    files: pickedFiles,
    fileSets: Arr.zipWith(
      pickedFiles,
      fileSets,
      (pickedFile, { records }): DecodedFileSet.Type<PickedFile.WithContentHash> => ({
        pickedFiles: [DecodedFileSet.unidentified(pickedFile)],
        sectionedList: SectionedList.make([Section.make('records', records)]),
        notes: [],
        asOfTimes: [],
        answeredDecodeDiagnosticQuestions: [],
      })
    ),
    unreadableFiles: [],
    unreadableFileSets: [],
  }
}

/** A record of a test file set under `fileSetScopedKey`, served at no URL. */
const recordOf = (fileSetScopedKey: string, fields: object): DecodedRecord.Type => ({
  fileSetScopedKey,
  resource: detached(fields),
  sourceUrl: Option.none(),
  sourceRecordId: DecodedResource.firstIdentifierOf(detached(fields)),
})

/**
 * A decode of two file sets, two captures of one portal: each holds the
 * same DocumentReference, keyed by its identifier, naming the same Binary
 * by the URL the portal served it at.
 */
const twoCapturesOfOneBinary = (): Promise<
  FormatDecode.Decoded<'har', PickedFile.WithContentHash>
> => {
  const capture = (fileName: string): TestFileSet => ({
    fileName,
    records: [
      recordOf('report', {
        resourceType: 'DocumentReference',
        identifier: [{ system: SOURCE, value: 'report-1' }],
        status: 'current',
        content: [{ attachment: { contentType: 'application/pdf', url: BINARY_URL.href } }],
      }),
      {
        ...recordOf('binary', { resourceType: 'Binary', contentType: 'application/pdf' }),
        sourceUrl: Option.some(BINARY_URL),
      },
    ],
  })
  return decodedOfFileSets([capture('first.test'), capture('second.test')])
}

const HCN = { system: 'https://health-card.example/hcn', value: '3648223849' }

/**
 * A decode of an EHR file holding Tyra, keyed in its source's system and
 * carrying her health card number, and a lab file holding only an
 * Observation naming her by that number, which calls for an implied Patient keyed by
 * it.
 */
const ehrAndLabFile = (): Promise<FormatDecode.Decoded<'har', PickedFile.WithContentHash>> =>
  decodedOfFileSets([
    {
      fileName: 'ehr.test',
      records: [
        recordOf(
          'tyra',
          tyraWire('tyra', { identifier: [{ system: SOURCE, value: 'tyra' }, HCN] })
        ),
      ],
    },
    {
      fileName: 'lab.test',
      records: [
        recordOf('a1c-1', {
          ...observationWire,
          subject: { type: 'Patient', identifier: HCN, display: 'Tyra Ashford' },
        }),
      ],
    },
  ])

describe('planImport', () => {
  it('should find a re-imported source file and record the same as existing under their derived ids', async () => {
    // Arrange — the server's Tyra lacks her identifier, so her merge adds it
    const fileSetRecords = await Effect.runPromise(
      placedFileSetRecordsOf({ sourceFileFormat }, decodedOf([['tyra', detached(sampleTyraWire)]]))
    )
    const storedSourceFile = await Effect.runPromise(
      Schema.encode(PickedFile.FromDocumentReference)(PICKED_FILE).pipe(
        Effect.provideService(PickedFile.Format, sourceFileFormat)
      )
    )
    const storedTyra = stored({
      ...sampleTyraWire,
      identifier: [],
      id: derivedId('Patient', 'tyra'),
    })

    // Act
    const { result } = await runAgainst(
      planImport(
        fileSetRecords,
        FindCandidates.findCandidatesOnServer,
        FindExternalReferenceTargets.findExternalReferenceTargetsOnServer
      ),
      [storedSourceFile, storedTyra]
    )

    // Assert
    expect({
      labels: OnePerRecord.inOrder(resolutionOf(result)).map(PlanResolution.labelOf),
      records: reasonsAndDifferencesOf(result),
    }).toEqual({
      labels: ['LinkToExisting', 'Update'],
      records: Array.from({ length: 2 }, () => ({
        reason: 'MatchCertain',
        differences: Option.some([]),
      })),
    })
  })

  it('should give an entry a server record sits under the provisional id of another id if saved as new, and every other entry its provisional id', async () => {
    // Arrange
    const fileSetRecords = await Effect.runPromise(
      placedFileSetRecordsOf(
        { sourceFileFormat },
        decodedOf([
          ['tyra', detached(sampleTyraWire)],
          ['rx-1', detached(samplePrescriptionWire)],
        ])
      )
    )
    const storedTyra = stored({
      ...sampleTyraWire,
      identifier: [],
      id: derivedId('Patient', 'tyra'),
    })

    // Act
    const { result } = await runAgainst(
      planImport(
        fileSetRecords,
        FindCandidates.findCandidatesOnServer,
        FindExternalReferenceTargets.findExternalReferenceTargetsOnServer
      ),
      [storedTyra]
    )

    // Assert
    expect(
      result.entries
        .filter(
          (entry) =>
            PlanEntry.idIfSavedAsNew(entry) !== IncomingRecord.provisionalIdOf(entry.record).id
        )
        .map(({ record }) => IncomingRecord.provisionalIdOf(record).id)
    ).toEqual([storedTyra.id])
  })

  it('should plan one Binary record, not two, when two file sets bring the same DocumentReference and the same Binary at one URL', async () => {
    // Arrange
    const fileSetRecords = await Effect.runPromise(
      placedFileSetRecordsOf({ sourceFileFormat }, await twoCapturesOfOneBinary())
    )

    // Act
    const { result } = await runAgainst(
      planImport(
        fileSetRecords,
        FindCandidates.findCandidatesOnServer,
        FindExternalReferenceTargets.findExternalReferenceTargetsOnServer
      ),
      []
    )

    // Assert
    expect(
      result.entries.map(({ record }) => ({
        resourceType: IncomingResource.resourceTypeOf(record),
        fileSetRecords: record.batchScopedKeys,
      }))
    ).toEqual([
      {
        resourceType: 'DocumentReference',
        fileSetRecords: ['1:first.test/source-file/first.test'],
      },
      {
        resourceType: 'DocumentReference',
        fileSetRecords: ['1:first.test/report', '2:second.test/report'],
      },
      { resourceType: 'Binary', fileSetRecords: ['1:first.test/binary', '2:second.test/binary'] },
      {
        resourceType: 'DocumentReference',
        fileSetRecords: ['2:second.test/source-file/second.test'],
      },
    ])
  })

  it('should reference the implied Patient the lab file’s reference names, not the EHR file’s Patient carrying the same health card number', async () => {
    // Arrange
    const fileSetRecords = await Effect.runPromise(
      placedFileSetRecordsOf({ sourceFileFormat }, await ehrAndLabFile())
    )

    // Act
    const { result } = await runAgainst(
      planImport(
        fileSetRecords,
        FindCandidates.findCandidatesOnServer,
        FindExternalReferenceTargets.findExternalReferenceTargetsOnServer
      ),
      []
    )

    // Assert
    const records = result.entries.map(({ record }) => record)
    const references = result.recordReferences
    expect(
      records
        .filter(({ resource }) => resource.resourceType === 'Patient')
        .map((record) => ({
          isImplied: FileSetMember.isImplied(record),
          isReferenced: RecordReferences.isReferenced(references, RecordKeyed.keyOf(record)),
        }))
    ).toEqual([
      { isImplied: false, isReferenced: false },
      { isImplied: true, isReferenced: true },
    ])
  })

  it('should join what two files read from one source record, a prescriber named by its id too, and ask nobody', async () => {
    // Arrange
    const capture = (fileName: string): TestFileSet => ({
      fileName,
      records: [
        recordOf('tyra', sampleTyraWire),
        recordOf('rx-1', prescriptionWire('rx-1', { system: SOURCE, value: 'dr-brown' })),
      ],
    })
    const fileSetRecords = await Effect.runPromise(
      placedFileSetRecordsOf(
        { sourceFileFormat },
        await decodedOfFileSets([capture('first.test'), capture('second.test')])
      )
    )

    // Act
    const { result } = await runAgainst(
      planImport(
        fileSetRecords,
        FindCandidates.findCandidatesOnServer,
        FindExternalReferenceTargets.findExternalReferenceTargetsOnServer
      ),
      []
    )

    // Assert
    expect({
      records: result.entries
        .map((entry) => ({
          resourceType: IncomingResource.resourceTypeOf(entry),
          fileSetRecords: entry.record.batchScopedKeys.length,
        }))
        .filter(({ resourceType }) => resourceType !== 'DocumentReference'),
      questions: result.samePersonQuestions.length,
    }).toEqual({
      records: [
        { resourceType: 'Patient', fileSetRecords: 2 },
        { resourceType: 'MedicationRequest', fileSetRecords: 2 },
        { resourceType: 'Practitioner', fileSetRecords: 2 },
      ],
      questions: 0,
    })
  })

  it('should keep a doctor two files name by one printed name as two records, and ask once whether they are one person', async () => {
    // Arrange
    const fileSetRecords = await Effect.runPromise(
      placedFileSetRecordsOf(
        { sourceFileFormat },
        await decodedOfFileSets(
          ['rx-1', 'rx-2'].map((prescriptionId) => ({
            fileName: `${prescriptionId}.test`,
            records: [
              recordOf(
                prescriptionId,
                prescriptionWire(prescriptionId, { system: NAMES, value: 'Dr. Brown' })
              ),
            ],
          }))
        )
      )
    )

    // Act
    const { result } = await runAgainst(
      planImport(
        fileSetRecords,
        FindCandidates.findCandidatesOnServer,
        FindExternalReferenceTargets.findExternalReferenceTargetsOnServer
      ),
      []
    )

    // Assert
    const practitionerKeys = result.entries
      .filter((entry) => IncomingResource.resourceTypeOf(entry) === 'Practitioner')
      .map(RecordKeyed.keyOf)
    expect(practitionerKeys).toHaveLength(2)
    expect(result.samePersonQuestions.map(({ question }) => question.recordKeys)).toEqual([
      practitionerKeys,
    ])
  })

  it('should write a prescription two captures bring on the doctor one of them names by a printed name, and leave the other capture’s doctor unreferenced, asking nobody', async () => {
    // Arrange
    const fileSetRecords = await Effect.runPromise(
      placedFileSetRecordsOf(
        { sourceFileFormat },
        await decodedOfFileSets(
          ['first.test', 'second.test'].map((fileName) => ({
            fileName,
            records: [
              recordOf('rx-1', prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' })),
            ],
          }))
        )
      )
    )

    // Act
    const { result } = await runAgainst(
      planImport(
        fileSetRecords,
        FindCandidates.findCandidatesOnServer,
        FindExternalReferenceTargets.findExternalReferenceTargetsOnServer
      ),
      []
    )

    // Assert
    const practitioners = result.entries.filter(
      (entry) => IncomingResource.resourceTypeOf(entry) === 'Practitioner'
    )
    const referrersOf = (entry: PlanEntry.Type): number =>
      RecordReferences.referrersOf(result.recordReferences, RecordKeyed.keyOf(entry)).length
    const { resources: written } = await Effect.runPromise(
      importFileSetRecordsWithSuggestions(
        fileSetRecords,
        FindCandidates.nothingFound,
        FindExternalReferenceTargets.nothingFound
      )
    )
    const writtenDoctorLiterals = written
      .filter(({ resourceType }) => resourceType === 'Practitioner')
      .map(({ id }) => `Practitioner/${id}`)
    expect({
      referrersOfEachDoctor: practitioners.map(referrersOf),
      questions: result.samePersonQuestions.length,
      writtenDoctors: writtenDoctorLiterals.length,
      requestersWritten: written.flatMap((resource) =>
        resource.resourceType === 'MedicationRequest' ? [resource.requester?.reference] : []
      ),
    }).toEqual({
      referrersOfEachDoctor: [0, 1],
      questions: 0,
      writtenDoctors: 1,
      requestersWritten: writtenDoctorLiterals,
    })
  })

  it('should find everything a first import wrote the same as existing on a re-import, references and all', async () => {
    // Arrange
    const decoded = decodedOf([
      ['tyra', detached(sampleTyraWire)],
      ['rx-1', detached(samplePrescriptionWire)],
    ])
    const fileSetRecords = await Effect.runPromise(
      placedFileSetRecordsOf({ sourceFileFormat }, decoded)
    )
    const { resources: written } = await Effect.runPromise(
      importFileSetRecordsWithSuggestions(
        fileSetRecords,
        FindCandidates.nothingFound,
        FindExternalReferenceTargets.nothingFound
      )
    )

    // Act
    const { result } = await runAgainst(
      planImport(
        fileSetRecords,
        FindCandidates.findCandidatesOnServer,
        FindExternalReferenceTargets.findExternalReferenceTargetsOnServer
      ),
      written
    )

    // Assert
    expect({
      written: written.length,
      records: reasonsAndDifferencesOf(result),
    }).toEqual({
      written: 4,
      records: Array.from({ length: 4 }, () => ({
        reason: 'MatchCertain',
        differences: Option.some([]),
      })),
    })
  })

  it('should suggest saving every record as new with no server, sending nothing', async () => {
    // Arrange
    const fileSetRecords = await Effect.runPromise(
      placedFileSetRecordsOf(
        { sourceFileFormat },
        decodedOf([
          ['tyra', detached(sampleTyraWire)],
          ['rx-1', detached(samplePrescriptionWire)],
        ])
      )
    )

    // Act
    const { result, requests } = await runAgainst(
      planImport(
        fileSetRecords,
        FindCandidates.nothingFound,
        FindExternalReferenceTargets.nothingFound
      ),
      []
    )

    // Assert
    expect({
      requests,
      reasons: result.entries.map((entry) => entry.suggestion.reason._tag),
    }).toEqual({ requests: [], reasons: Array.from({ length: 4 }, () => 'NoMatch') })
  })

  it.each<{
    readonly miscounted: string
    readonly findCandidates: FindCandidates.Type<never, never>
    readonly findExternalReferenceTargets: FindExternalReferenceTargets.Type<never, never>
    readonly defect: string
  }>([
    {
      miscounted: 'its findCandidates gives one answer too few',
      findCandidates: (candidateQueries) =>
        Effect.succeed(CandidateAnswers.nothingFound(candidateQueries).slice(0, -1)),
      findExternalReferenceTargets: FindExternalReferenceTargets.nothingFound,
      defect:
        'Find candidates gave the wrong number of answers to its queries: 4 asked, 3 answered',
    },
    {
      miscounted: 'its findExternalReferenceTargets gives one answer too many',
      findCandidates: FindCandidates.nothingFound,
      findExternalReferenceTargets: (externalReferenceTargetQueries) =>
        Effect.succeed([
          ...ExternalReferenceTargetAnswers.nothingFound(externalReferenceTargetQueries),
          [],
        ]),
      defect:
        'Find external reference targets gave the wrong number of answers to its queries: 0 asked, 1 answered',
    },
  ])(
    'should die when $miscounted',
    async ({ findCandidates, findExternalReferenceTargets, defect }) => {
      // Arrange
      const fileSetRecords = await Effect.runPromise(
        placedFileSetRecordsOf(
          { sourceFileFormat },
          decodedOf([
            ['tyra', detached(sampleTyraWire)],
            ['rx-1', detached(samplePrescriptionWire)],
          ])
        )
      )

      // Act
      const exit = await Effect.runPromiseExit(
        planImport(fileSetRecords, findCandidates, findExternalReferenceTargets)
      )

      // Assert
      expect(
        Exit.match(exit, {
          onSuccess: () => 'planned',
          onFailure: (cause) =>
            Option.match(Cause.dieOption(cause), {
              onNone: () => 'another ending',
              onSome: (died) => (died instanceof Error ? died.message : 'not an Error'),
            }),
        })
      ).toEqual(defect)
    }
  )
})
