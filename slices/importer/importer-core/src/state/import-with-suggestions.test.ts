// oxlint-disable import/max-dependencies -- runs a batch end to end, so it names an entity from most step folders
import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import type { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  FhirResourceSchema,
  literalReferenceOf,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  DecodeFunction,
  FileImporter,
  type PickedFile,
  Section,
  SectionedList,
} from '@wildflowerhealthio/importer-fundamentals'
import { Cause, Effect, Either, Exit, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type { ReadRegistry } from '../pipeline/1-batch/claim-picks.ts'
import { groupPlacedResources } from '../pipeline/4-group/group-placed-resources.ts'
import * as IncomingRecord from '../pipeline/4-group/incoming-record.ts'
import { runAgainst } from '../pipeline/5-match/in-memory-server.test-helpers.ts'
import * as MatchedExternalReference from '../pipeline/5-match/matched-external-reference.ts'
import * as MatchedRecord from '../pipeline/5-match/matched-record.ts'
import * as MatchedRecords from '../pipeline/5-match/matched-records.ts'
import { matchAgainstServer, type Matcher, noServer } from '../pipeline/5-match/matcher.ts'
import * as ImportWrite from '../pipeline/7-resolve/import-write.ts'
import * as ComparableReferences from '../pipeline/merging/differences-of/comparable-references.ts'
import { differencesInPlan } from '../pipeline/plan/differences-in-plan.ts'
import * as ImportPlan from '../pipeline/plan/import-plan.ts'
import * as PlannedRecord from '../pipeline/plan/planned-record.ts'
import * as RecordChoice from '../pipeline/plan/record-choice.ts'
import { defaultFormatSettings } from '../registry.ts'
import {
  importWithSuggestions,
  type SuggestedImport,
  UndecidedRecords,
} from './import-with-suggestions.ts'

/**
 * Covers the import with every suggestion taken over a fake registry: each
 * pick a HAR of one person and one result, read as copies, planned against a
 * server the test names, resolved and written.
 */

const SOURCE = 'https://source.example/id'

const detached = (fields: object): DetachedResource.Type =>
  Either.getOrThrow(DetachedResource.decodeUnknownEither(FhirResourceSchema)(fields))

const tyra = detached({
  resourceType: 'Patient',
  identifier: [{ system: SOURCE, value: 'tyra' }],
  name: [{ family: 'Ashford', given: ['Tyra'] }],
  birthDate: '1990-01-02',
})

/** A result for Tyra keyed by `value`. */
const resultFor = (value: string): DetachedResource.Type =>
  detached({
    resourceType: 'Observation',
    identifier: [{ system: SOURCE, value }],
    status: 'final',
    code: { text: 'A1c' },
    subject: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } },
  })

const sourceFileFormat: PickedFile.FormatValue = {
  coding: { system: 'https://example.test/fhir/CodeSystem/source-file', code: 'har' },
  contentType: 'application/octet-stream',
  descriptionPrefix: 'har: ',
}

/** A fake HAR decode: each pick Tyra and a result keyed by the pick's name. */
const decodeHar = DecodeFunction.make({
  format: 'har',
  decodeFileSet: ([file]) =>
    Effect.succeed({
      pickedFiles: [DecodedFileSet.unidentified(file)],
      sectionedList: SectionedList.make([
        Section.make('records', [
          { localKey: 'tyra', resource: tyra, sourceUrl: Option.none() },
          { localKey: 'result', resource: resultFor(file.fileName), sourceUrl: Option.none() },
        ]),
      ]),
      notes: [],
    }),
})

/** Claims nothing: the formats the test does not pick. */
const claimsNothing = {
  detect: () => false,
  decode: () => Effect.die('never claimed'),
  sourceFileFormat,
}

/**
 * The fake registry: HAR claims `.har` picks, and its `linkToSourceFiles`
 * fails a pick named `lost.har`, as a record naming a file its set lacks.
 */
const registry: ReadRegistry<never> = {
  har: {
    format: 'har',
    detect: (_bytes, name) => name.endsWith('.har'),
    decode: decodeHar,
    sourceFileFormat,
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
  'lifelabs-pdf': { format: 'lifelabs-pdf', ...claimsNothing },
  dicom: { format: 'dicom', ...claimsNothing },
}

const pick = (fileName: string): PickedFile.NamedBytes => ({
  fileName,
  bytes: new TextEncoder().encode(fileName),
})

/** A stored Patient that matches Tyra by name, under `id`. */
const namesake = (id: string): ResourceMatch.Candidate => ({
  resource: Schema.decodeUnknownSync(StoredResourceSchema)({
    resourceType: 'Patient',
    id,
    name: [{ family: 'Ashford', given: ['Tyra'] }],
    birthDate: '1990-01-02',
  }),
  grade: 'probable',
  by: 'name',
})

/** A server in which two Patients match every Patient of the import by name, and nothing else matches. */
const twoNamesakes: Matcher<never, never> = (records, externalReferences) =>
  Effect.succeed(
    MatchedRecords.make({
      externalReferences: externalReferences.map(MatchedExternalReference.unmatched),
      records: records.map((record) =>
        IncomingRecord.resourceOf(record).resourceType === 'Patient'
          ? MatchedRecord.make({
              record,
              candidates: [namesake('p-1'), namesake('p-2')],
              serverRecordUnderDerivedId: Option.none(),
            })
          : MatchedRecord.unmatched(record)
      ),
    })
  )

/** The title of every record `exit`'s failure names, or how else it ended. */
const undecidedTitlesOf = <A, E>(exit: Exit.Exit<A, E>): unknown =>
  Exit.match(exit, {
    onSuccess: () => 'written',
    onFailure: (cause) =>
      Option.match(Cause.failureOption(cause), {
        onNone: () => 'died',
        onSome: (error) =>
          error instanceof UndecidedRecords
            ? error.records.map(({ title }) => title)
            : 'another failure',
      }),
  })

/**
 * Each record of `imported`'s resolution as its reason, and its differences from the
 * existing record its effective choice merges it into (`differencesInPlan`);
 * `None` for a record that merges into none.
 *
 * @remarks
 * The plan is rebuilt from the resolved records and their stored matches,
 * which is all the comparison reads of what the server holds.
 */
const reasonsAndDifferencesOf = ({ formats, resolution }: SuggestedImport): readonly unknown[] => {
  const records = resolution.map(({ planned }) => planned)
  const recordReferences = groupPlacedResources(
    formats.flatMap(({ copies }) => copies)
  ).recordReferences
  const plan = ImportPlan.make({
    records,
    comparableReferences: ComparableReferences.of(records),
    recordReferences,
    matchedExternalReferences: recordReferences.external.map(MatchedExternalReference.unmatched),
  })
  return records.map((planned) => ({
    reason: planned.suggestion.reason._tag,
    differences: Option.map(
      Option.filter(
        PlannedRecord.effectiveChoice(planned),
        RecordChoice.is('MergeIntoExistingRecord')
      ),
      ({ existing }) =>
        Option.getOrThrow(differencesInPlan(plan, planned.record.key, existing)).differences
    ),
  }))
}

describe('importWithSuggestions', () => {
  it('should save every record as new with no server, writing each', async () => {
    // Arrange / Act
    const imported = await Effect.runPromise(
      importWithSuggestions(registry, defaultFormatSettings, [pick('a.har')], noServer)
    )

    // Assert
    expect({
      labels: imported.resolution.map(({ label }) => label),
      written: imported.resources.map(({ resourceType }) => resourceType),
    }).toEqual({
      labels: ['Create', 'Create', 'Create'],
      written: ['DocumentReference', 'Patient', 'Observation'],
    })
  })

  it('should fail naming a record two stored namesakes leave undecided, Tyra referenced by her result', async () => {
    // Arrange / Act
    const exit = await Effect.runPromiseExit(
      importWithSuggestions(registry, defaultFormatSettings, [pick('a.har')], twoNamesakes)
    )

    // Assert
    expect(undecidedTitlesOf(exit)).toEqual([expect.stringMatching(/^Patient\//u)])
  })

  it('should fail with what the match fails with, and import nothing when nothing is picked', async () => {
    // Arrange
    const unreachable: Matcher<string, never> = () => Effect.fail('unreachable')

    // Act
    const [failed, nothing] = await Promise.all([
      Effect.runPromiseExit(
        importWithSuggestions(registry, defaultFormatSettings, [pick('a.har')], unreachable)
      ),
      Effect.runPromise(importWithSuggestions(registry, defaultFormatSettings, [], noServer)),
    ])

    // Assert
    expect({
      failed: Exit.match(failed, {
        onSuccess: () => 'written',
        onFailure: (cause) => Cause.failureOption(cause),
      }),
      nothing,
    }).toEqual({
      failed: Option.some('unreachable'),
      nothing: { formats: [], unrecognizedFiles: [], resolution: [], resources: [] },
    })
  })

  it('should report a file set Place cannot finish as unreadable rows, the other sets written', async () => {
    // Arrange / Act
    const imported = await Effect.runPromise(
      importWithSuggestions(
        registry,
        defaultFormatSettings,
        [pick('a.har'), pick('lost.har')],
        noServer
      )
    )

    // Assert
    expect({
      unreadable: imported.formats.flatMap(({ unreadableFiles }) =>
        unreadableFiles.map(({ title }) => title)
      ),
      keys: imported.resolution.flatMap(({ planned }) => planned.record.importerAssignedKeys),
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
        defaultFormatSettings,
        [pick('a.har'), pick('notes.txt')],
        noServer
      )
    )

    // Assert
    expect({
      formats: imported.formats.map(({ format }) => format),
      unrecognized: imported.unrecognizedFiles.map(({ title }) => title),
    }).toEqual({ formats: ['har'], unrecognized: ['notes.txt'] })
  })

  it('should find every record the same as existing, results naming their Patient, when run again against a server holding the first run’s writes', async () => {
    // Arrange
    const picks = [pick('a.har'), pick('b.har')]
    const first = await Effect.runPromise(
      importWithSuggestions(registry, defaultFormatSettings, picks, noServer)
    )

    // Act
    const { result: again } = await runAgainst(
      importWithSuggestions(registry, defaultFormatSettings, picks, matchAgainstServer),
      first.resources
    )

    // Assert
    expect({
      nothingToImport: ImportWrite.isNothingToImport(ImportWrite.of(again.resolution)),
      written: again.resources.map(literalReferenceOf),
      records: reasonsAndDifferencesOf(again),
    }).toEqual({
      nothingToImport: true,
      written: [],
      records: first.resolution.map(() => ({
        reason: 'OneIdentifierMatch',
        differences: Option.some([]),
      })),
    })
  })
})
