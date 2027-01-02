import { ResourceMatch, MatchBasis } from '@wildflowerhealthio/fhir-r4/clients'
import { HumanNameAgreement } from '@wildflowerhealthio/fhir-r4/data-types'
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResourceWithId,
  literalReferenceOf,
  StoredResourceSchema,
  type FhirResourceWithoutId,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  DecodedResource,
  DecodeFunction,
  type DecodedRecord,
  type PickedFile,
  Section,
  SectionedList,
} from '@wildflowerhealthio/importer-fundamentals'
import { Cause, Effect, Exit, Option, Predicate, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  fileSetRecordsOf,
  ContributionsMemo,
  DifferencesMemo,
  LogicalReferenceMap,
  FileSet,
  ImportPlan,
  RecordReviewed,
  RecordKeyed,
  IncomingResource,
  OnePerRecord,
} from '../domain/index.ts'
import {
  FindCandidates,
  FindExternalReferenceTargets,
  type ReadRegistry,
} from '../planning/index.ts'
import * as CandidateAnswers from '../planning/plan-batch/find-on-server/candidate-answers.ts'
import { groupFileSetRecords } from '../planning/plan-batch/group-file-set-records.ts'
import { possibleMergeIntoPicked, ImportWrite, PlanResolution } from '../review/index.ts'
import { recordsWithMatchesOf, detached, SOURCE } from '../testing/import-plan.test-helpers.ts'
import {
  decodedOfRecords,
  placedFileSetRecordsOf,
  runAgainst,
} from '../testing/plan-import.test-helpers.ts'
import {
  fakeRegistryOf,
  linkFailingOnLostHar,
  sourceFileFormatOf,
} from '../testing/read-picked-files.test-helpers.ts'
import {
  importFileSetRecordsWithSuggestions,
  importWithSuggestions,
  type SuggestedImport,
  UndecidedRecords,
} from './import-with-suggestions.ts'

/**
 * Covers the import with every suggestion taken over a fake registry: each
 * pick a HAR of one person and one result, read as file-set records, planned against a
 * server the test names, resolved and written. Then the file-set records of one file
 * set as Place finishes it (`fileSetsOf`), imported with no server: where
 * each reference between its records lands.
 */

const tyra = detached({
  resourceType: 'Patient',
  identifier: [{ system: SOURCE, value: 'tyra' }],
  name: [{ family: 'Ashford', given: ['Tyra'] }],
  birthDate: '1990-01-02',
})

/** A result for Tyra keyed by `value`. */
const resultFor = (value: string): FhirResourceWithoutId =>
  detached({
    resourceType: 'Observation',
    identifier: [{ system: SOURCE, value }],
    status: 'final',
    code: { text: 'A1c' },
    subject: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } },
  })

/** A fake HAR decode: each pick Tyra and a result keyed by the pick's name. */
const decodeHar = DecodeFunction.make({
  format: 'har',
  decodeFileSet: ([file]) =>
    Effect.succeed({
      pickedFiles: [DecodedFileSet.unidentified(file)],
      sectionedList: SectionedList.make([
        Section.make('records', [
          {
            fileSetScopedKey: 'tyra',
            resource: tyra,
            sourceUrl: Option.none(),
            sourceRecordId: DecodedResource.firstIdentifierOf(tyra),
          },
          {
            fileSetScopedKey: 'result',
            resource: resultFor(file.fileName),
            sourceUrl: Option.none(),
            sourceRecordId: DecodedResource.firstIdentifierOf(resultFor(file.fileName)),
          },
        ]),
      ]),
      notes: [],
      asOfTimes: [],
      answeredDecodeDiagnosticQuestions: [],
    }),
})

/**
 * The fake registry: HAR claims `.har` picks, and its `linkToSourceFiles`
 * fails a pick named `lost.har`, as a record naming a file its set lacks.
 */
const registry: ReadRegistry<never> = fakeRegistryOf({
  har: {
    detect: (_bytes, name) => name.endsWith('.har'),
    decode: decodeHar,
    linkToSourceFiles: linkFailingOnLostHar,
  },
})

const pick = (fileName: string): PickedFile.NamedBytes => ({
  fileName,
  bytes: new TextEncoder().encode(fileName),
  lastModified: Option.none(),
})

/** A stored Patient that matches Tyra by name, under `id`, its names agreeing with hers on `nameAgreement`. */
const namesake = (
  id: string,
  nameAgreement: HumanNameAgreement.Type = HumanNameAgreement.FamilyAndGiven()
): ResourceMatch.Type => ({
  resource: Schema.decodeUnknownSync(StoredResourceSchema)({
    resourceType: 'Patient',
    id,
    name: [{ family: 'Ashford', given: ['Tyra'] }],
    birthDate: '1990-01-02',
  }),
  basis: MatchBasis.ByNameOnly({ nameAgreement }),
})

/** A server in which `match` alone matches every Patient of the import, by name, and nothing else matches. */
const oneNamesake =
  (match: ResourceMatch.Type): FindCandidates.Type<never, never> =>
  (candidateQueries) =>
    Effect.succeed(
      candidateQueries.map(({ record }) =>
        CandidateAnswers.makeRecordAnswer({
          searchResult:
            IncomingResource.resourceTypeOf(record) === 'Patient'
              ? ResourceMatch.FuzzyMatches({ matchesByNameOnly: [match] })
              : ResourceMatch.NothingFound(),
          serverRecordUnderDerivedId: Option.none(),
        })
      )
    )

/** A server in which two Patients match every Patient of the import by name, and nothing else matches. */
const twoNamesakes: FindCandidates.Type<never, never> = (candidateQueries) =>
  Effect.succeed(
    candidateQueries.map(({ record }) =>
      CandidateAnswers.makeRecordAnswer({
        searchResult:
          IncomingResource.resourceTypeOf(record) === 'Patient'
            ? ResourceMatch.FuzzyMatches({ matchesByNameOnly: [namesake('p-1'), namesake('p-2')] })
            : ResourceMatch.NothingFound(),
        serverRecordUnderDerivedId: Option.none(),
      })
    )
  )

/** The designation of every record `exit`'s failure names, or how else it ended. */
const undecidedDesignationsOf = <A, E>(exit: Exit.Exit<A, E>): unknown =>
  Exit.match(exit, {
    onSuccess: () => 'written',
    onFailure: (cause) =>
      Option.match(Cause.failureOption(cause), {
        onNone: () => 'died',
        onSome: (error) =>
          error instanceof UndecidedRecords
            ? error.records.map(({ designation }) => designation)
            : 'another failure',
      }),
  })

/**
 * Each record of `imported`'s resolution as its reason, and its differences from the
 * existing record its effective choice merges it into (`possibleMergeIntoPicked`);
 * `None` for a record that merges into none.
 *
 * @remarks
 * The plan is rebuilt from the resolved records' entries and their stored matches,
 * which is all a possible merge reads of what the server holds.
 */
const reasonsAndDifferencesOf = (imported: SuggestedImport): readonly unknown[] => {
  const entries = OnePerRecord.inOrder(imported.resolution).map(({ entry }) => entry)
  const { recordReferences } = groupFileSetRecords(fileSetRecordsOf(imported))
  const plan = ImportPlan.make({
    entries,
    differencesMemo: DifferencesMemo.make(recordsWithMatchesOf(entries)),
    contributionsMemo: ContributionsMemo.make(),
    recordReferences,
    externalReferenceTargetMatches: LogicalReferenceMap.fromEntries(
      recordReferences.external.map((externalReference) => [externalReference, []])
    ),
    samePersonQuestions: [],
  })
  return entries.map((entry) => ({
    reason: entry.suggestion.reason._tag,
    differences: Option.map(
      RecordReviewed.effectiveChoiceIfMergeIntoExisting(entry),
      ({ existing }) =>
        Option.getOrThrow(possibleMergeIntoPicked(plan, RecordKeyed.keyOf(entry), existing))
          .differences
    ),
  }))
}

describe('importWithSuggestions', () => {
  it('should save every record as new with no server, writing each', async () => {
    // Arrange / Act
    const imported = await Effect.runPromise(
      importWithSuggestions(
        registry,
        [pick('a.har')],
        FindCandidates.nothingFound,
        FindExternalReferenceTargets.nothingFound
      )
    )

    // Assert
    expect({
      labels: OnePerRecord.inOrder(imported.resolution).map(PlanResolution.labelOf),
      written: imported.resources.map(({ resourceType }) => resourceType),
    }).toEqual({
      labels: ['Create', 'Create', 'Create'],
      written: ['DocumentReference', 'Patient', 'Observation'],
    })
  })

  it('should fail naming a record two stored namesakes leave undecided, Tyra referenced by her result', async () => {
    // Arrange / Act
    const exit = await Effect.runPromiseExit(
      importWithSuggestions(
        registry,
        [pick('a.har')],
        twoNamesakes,
        FindExternalReferenceTargets.nothingFound
      )
    )

    // Assert
    expect(undecidedDesignationsOf(exit)).toEqual([expect.stringMatching(/^Patient\//u)])
  })

  it.each([
    { nameAgreement: HumanNameAgreement.FamilyOnly() },
    { nameAgreement: HumanNameAgreement.FamilyAndGiven() },
  ])(
    'should fail naming a record one stored namesake matches by name ($nameAgreement._tag)',
    async ({ nameAgreement }) => {
      // Arrange / Act
      const exit = await Effect.runPromiseExit(
        importWithSuggestions(
          registry,
          [pick('a.har')],
          oneNamesake(namesake('p-1', nameAgreement)),
          FindExternalReferenceTargets.nothingFound
        )
      )

      // Assert
      expect(undecidedDesignationsOf(exit)).toEqual([expect.stringMatching(/^Patient\//u)])
    }
  )

  it('should read a file set Place cannot finish as unreadable, the other sets written', async () => {
    // Arrange / Act
    const imported = await Effect.runPromise(
      importWithSuggestions(
        registry,
        [pick('a.har'), pick('lost.har')],
        FindCandidates.nothingFound,
        FindExternalReferenceTargets.nothingFound
      )
    )

    // Assert
    expect({
      unreadable: imported.fileSets
        .filter(Predicate.not(FileSet.isRead))
        .flatMap(({ pickedFiles }) => pickedFiles.map(({ fileName }) => fileName)),
      keys: OnePerRecord.inOrder(imported.resolution).flatMap(
        ({ entry }) => entry.record.batchScopedKeys
      ),
    }).toEqual({
      unreadable: ['lost.har'],
      keys: ['0:a.har/source-file/a.har', '0:a.har/tyra', '0:a.har/result'],
    })
  })

  it('should report the picks no format claimed beside what the claimed formats read', async () => {
    // Arrange / Act
    const imported = await Effect.runPromise(
      importWithSuggestions(
        registry,
        [pick('a.har'), pick('notes.txt')],
        FindCandidates.nothingFound,
        FindExternalReferenceTargets.nothingFound
      )
    )

    // Assert
    expect({
      formats: imported.fileSets.map(({ format }) => format),
      unrecognized: imported.unrecognizedFiles.map(({ fileName }) => fileName),
    }).toEqual({ formats: ['har'], unrecognized: ['notes.txt'] })
  })

  it('should write a file picked twice, under its name and another, as it writes the file picked once, and report the second pick', async () => {
    // Arrange
    const copy = { ...pick('a.har'), fileName: 'a (1).har' }

    // Act
    const [once, twice] = await Promise.all([
      Effect.runPromise(
        importWithSuggestions(
          registry,
          [pick('a.har')],
          FindCandidates.nothingFound,
          FindExternalReferenceTargets.nothingFound
        )
      ),
      Effect.runPromise(
        importWithSuggestions(
          registry,
          [pick('a.har'), pick('a.har'), copy],
          FindCandidates.nothingFound,
          FindExternalReferenceTargets.nothingFound
        )
      ),
    ])

    // Assert
    expect({
      resources: twice.resources,
      duplicates: twice.duplicateFiles.map(({ pickedFile, sameFileAs }) => [
        pickedFile.id,
        sameFileAs.id,
      ]),
    }).toEqual({
      resources: once.resources,
      duplicates: [
        ['1:a.har', '0:a.har'],
        ['2:a (1).har', '0:a.har'],
      ],
    })
  })

  it('should find every record the same as existing, results naming their Patient, when run again against a server holding the first run’s writes', async () => {
    // Arrange
    const picks = [pick('a.har'), pick('b.har')]
    const first = await Effect.runPromise(
      importWithSuggestions(
        registry,
        picks,
        FindCandidates.nothingFound,
        FindExternalReferenceTargets.nothingFound
      )
    )

    // Act
    const { result: again } = await runAgainst(
      importWithSuggestions(
        registry,
        picks,
        FindCandidates.findCandidatesOnServer,
        FindExternalReferenceTargets.findExternalReferenceTargetsOnServer
      ),
      first.resources
    )

    // Assert
    expect({
      nothingToWrite: ImportWrite.isNothingToWrite(ImportWrite.of(again.resolution)),
      written: again.resources.map(literalReferenceOf),
      records: reasonsAndDifferencesOf(again),
    }).toEqual({
      nothingToWrite: true,
      written: [],
      records: OnePerRecord.inOrder(first.resolution).map(() => ({
        reason: 'MatchCertain',
        differences: Option.some([]),
      })),
    })
  })
})

/** A record of the set under `fileSetScopedKey`, of the wire `fields`, served at `sourceUrl` when given. */
const recordOf = (
  fileSetScopedKey: string,
  fields: object,
  sourceUrl?: string
): DecodedRecord.Type => ({
  fileSetScopedKey,
  resource: detached(fields),
  sourceUrl: Option.map(Option.fromNullable(sourceUrl), (url) => new URL(url)),
  sourceRecordId: DecodedResource.firstIdentifierOf(detached(fields)),
})

/**
 * What an import of `records`, one file set of the test format as Place
 * finishes it (`fileSetsOf`), writes with every suggestion taken and no
 * server: its source file and every record saved as new.
 */
const writtenOf = (
  records: readonly DecodedRecord.Type[]
): Promise<readonly FhirResourceWithId[]> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const fileSetRecords = yield* placedFileSetRecordsOf(
        { sourceFileFormat: sourceFileFormatOf('har') },
        decodedOfRecords(records)
      )
      const { resources } = yield* importFileSetRecordsWithSuggestions(
        fileSetRecords,
        FindCandidates.nothingFound,
        FindExternalReferenceTargets.nothingFound
      )
      return resources
    })
  )

const HEALTH_CARD = 'https://health.example/health-card-number'

/** Tyra's wire, carrying `identifier`. */
const tyraCarrying = (identifier: readonly object[]): object => ({
  resourceType: 'Patient',
  identifier,
  name: [{ family: 'Ashford', given: ['Tyra'] }],
})

/** A result keyed by `value` on `subject`. */
const resultOn = (value: string, subject: object): object => ({
  resourceType: 'Observation',
  identifier: [{ system: SOURCE, value }],
  status: 'final',
  code: { text: 'A1c' },
  subject,
})

/** The `subject` of the written result keyed by `value`. */
const subjectOfResult = (
  written: readonly FhirResourceWithId[],
  value: string
): ReferenceType | null | undefined => {
  const result = written.find(
    (resource) => resource.resourceType === 'Observation' && resource.identifier[0]?.value === value
  )
  return result?.resourceType === 'Observation' ? result.subject : undefined
}

/** The literal of the written resource of `resourceType`, the first. */
const literalOfWritten = (
  written: readonly FhirResourceWithId[],
  resourceType: FhirResourceWithId['resourceType']
): string => {
  const resource = written.find((one) => one.resourceType === resourceType)
  if (resource === undefined) throw new Error(`expected a written ${resourceType}`)
  return literalReferenceOf(resource)
}

const BINARY_URL = 'https://source.example/fhir/Binary/bin-1'

/** A DocumentReference of Tyra's whose attachment `url` and `context.related` both spell `literal`. */
const documentNaming = (literal: string): object => ({
  resourceType: 'DocumentReference',
  identifier: [{ system: SOURCE, value: 'doc-1' }],
  status: 'current',
  subject: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } },
  content: [{ attachment: { contentType: 'application/pdf', url: literal } }],
  context: { related: [{ reference: literal }] },
})

/** The attachment `url` and the `context.related` reference of the written {@link documentNaming} document. */
const binaryLinksOf = (written: readonly FhirResourceWithId[]): readonly (string | null)[] => {
  const document = written.find(
    (resource) =>
      resource.resourceType === 'DocumentReference' && resource.identifier[0]?.value === 'doc-1'
  )
  return document?.resourceType === 'DocumentReference'
    ? [document.content[0]?.attachment.url ?? null, document.context?.related[0]?.reference ?? null]
    : []
}

const binaryWire = { resourceType: 'Binary', contentType: 'application/pdf' }

describe('importFileSetRecordsWithSuggestions over one file set Place finished, the references between its records', () => {
  it('should land a reference by an identifier of a record other than its key on that record', async () => {
    // Arrange
    const records = [
      recordOf(
        'tyra',
        tyraCarrying([
          { system: SOURCE, value: 'tyra' },
          { system: HEALTH_CARD, value: '1234' },
        ])
      ),
      recordOf(
        'a1c',
        resultOn('a1c', { type: 'Patient', identifier: { system: HEALTH_CARD, value: '1234' } })
      ),
    ]

    // Act
    const written = await writtenOf(records)

    // Assert
    expect(subjectOfResult(written, 'a1c')?.reference).toBe(literalOfWritten(written, 'Patient'))
  })

  it('should land a reference on a record listing its key, or another identifier, twice', async () => {
    // Arrange
    const key = { system: SOURCE, value: 'tyra' }
    const card = { system: HEALTH_CARD, value: '1234' }
    const records = [
      recordOf('tyra', tyraCarrying([key, card, key, card])),
      recordOf('by-card', resultOn('by-card', { type: 'Patient', identifier: card })),
      recordOf('by-key', resultOn('by-key', { type: 'Patient', identifier: key })),
    ]

    // Act
    const written = await writtenOf(records)

    // Assert
    const tyraLiteral = literalOfWritten(written, 'Patient')
    expect([
      subjectOfResult(written, 'by-card')?.reference,
      subjectOfResult(written, 'by-key')?.reference,
    ]).toEqual([tyraLiteral, tyraLiteral])
  })

  it('should land a reference by identifier on a record with no source record id that carries it', async () => {
    // Arrange
    const records = [
      recordOf('tyra', tyraCarrying([{ value: 'unqualified' }, { system: SOURCE, value: 'tyra' }])),
      recordOf(
        'a1c',
        resultOn('a1c', { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } })
      ),
    ]

    // Act
    const written = await writtenOf(records)

    // Assert
    expect(subjectOfResult(written, 'a1c')?.reference).toBe(literalOfWritten(written, 'Patient'))
  })

  it('should land a reference on the implied record it calls for, written with the name it shows', async () => {
    // Arrange
    const records = [
      recordOf(
        'a1c',
        resultOn('a1c', {
          type: 'Patient',
          identifier: { system: HEALTH_CARD, value: '1234' },
          display: 'Tyra Banks',
        })
      ),
    ]

    // Act
    const written = await writtenOf(records)

    // Assert
    const implied = written.find(({ resourceType }) => resourceType === 'Patient')
    expect({
      subject: subjectOfResult(written, 'a1c')?.reference,
      name: implied?.resourceType === 'Patient' ? implied.name[0]?.text : implied,
    }).toEqual({ subject: literalOfWritten(written, 'Patient'), name: 'Tyra Banks' })
  })

  it('should land an attachment URL and a reference spelling a Binary’s source URL on the Binary', async () => {
    // Arrange
    const records = [
      recordOf('document', documentNaming(BINARY_URL)),
      recordOf('binary', binaryWire, BINARY_URL),
    ]

    // Act
    const written = await writtenOf(records)

    // Assert
    const binaryLiteral = literalOfWritten(written, 'Binary')
    expect(binaryLinksOf(written)).toEqual([binaryLiteral, binaryLiteral])
  })

  it('should leave a reference to a Binary the set does not hold on the source’s URL for it', async () => {
    // Arrange
    const otherUrl = 'https://source.example/fhir/Binary/bin-2'
    const records = [
      recordOf('document', documentNaming(otherUrl)),
      recordOf('binary', binaryWire, BINARY_URL),
    ]

    // Act
    const written = await writtenOf(records)

    // Assert
    expect(binaryLinksOf(written)).toEqual([otherUrl, otherUrl])
  })

  it('should land nothing on a record with no identifier and no source URL', async () => {
    // Arrange
    const records = [
      recordOf('document', documentNaming(BINARY_URL)),
      recordOf('binary', binaryWire),
    ]

    // Act
    const written = await writtenOf(records)

    // Assert
    expect(binaryLinksOf(written)).toEqual([BINARY_URL, BINARY_URL])
  })

  it('should land a literal spelling the source URL of a keyed record on that record', async () => {
    // Arrange
    const servedAt = 'https://elsewhere.example/fhir/Patient/pat-1'
    const records = [
      recordOf('a1c', resultOn('a1c', { reference: servedAt })),
      recordOf('tyra', tyraCarrying([{ system: SOURCE, value: 'tyra' }]), servedAt),
    ]

    // Act
    const written = await writtenOf(records)

    // Assert
    expect(subjectOfResult(written, 'a1c')?.reference).toBe(literalOfWritten(written, 'Patient'))
  })
})
