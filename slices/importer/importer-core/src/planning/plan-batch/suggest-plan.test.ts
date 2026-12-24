import { type FhirResourceWithId, LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { DecodedResource } from '@wildflowerhealthio/importer-fundamentals'
import { WeakTupleMap } from '@wildflowerhealthio/kitchen-sink'
import { HashMap, HashSet, Match, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { differencesOf } from '../../domain/differences/differences-of.ts'
import * as EquivalentLiteralReferences from '../../domain/differences/equivalent-literal-references.ts'
import {
  Difference,
  ExternalReferenceExactMatches,
  ImportPlan,
  IncomingResource,
  FileSetRecord,
  RecordChoice,
  RecordReviewed,
  RecordKeyed,
  OnePerRecord,
} from '../../domain/index.ts'
import { PlanResolution, possibleMergeIntoPicked } from '../../review/index.ts'
import { possibleMergesOf } from '../../review/possible-merges.ts'
import {
  exactMatches,
  fileSetRecordOf,
  fuzzyMatches,
  detached,
  drBrown,
  drBrownWire,
  keyByBatchScopedKey,
  noExternalReferenceTargets,
  OTHER_SOURCE,
  prescription,
  SAMPLE_FILE_SET_RECORDS,
  sampleServer,
  samplePlan,
  serverHolding,
  SOURCE,
  stored,
  storedTyra,
  tyraA,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { planOf, resolutionOf } from '../../testing/resolve-plan.test-helpers.ts'
import * as RecordsWithCandidates from './find-on-server/records-with-candidates.ts'
import { groupFileSetRecords } from './group-file-set-records.ts'
import { suggestPlan } from './suggest-plan.ts'

/**
 * Covers suggesting a plan: every record suggested by its rule, decoded
 * records before implied records and each in plan order, a server record two
 * records merge into measured as the earlier one's merge leaves it, the plan's
 * entries in plan order.
 */

/** A plan's entries by what a reviewer sees of their suggestion, labelled as the plan resolves. */
const suggestionsOf = (plan: ImportPlan.Type): unknown =>
  OnePerRecord.inOrder(resolutionOf(plan)).map((resolved) => ({
    reason: resolved.entry.suggestion.reason._tag,
    needsDecision: RecordReviewed.isAskedOfReviewer(resolved),
    label: PlanResolution.labelOf(resolved),
  }))

describe('suggestPlan', () => {
  it('should keep each record’s file-set records, in plan order, the record where its first file-set record is', () => {
    // Arrange / Act
    const plan = planOf(SAMPLE_FILE_SET_RECORDS, sampleServer())

    // Assert
    expect(
      plan.entries.map(({ record: { key, batchScopedKeys } }) => ({
        key: Match.value(key).pipe(
          Match.tagsExhaustive({
            ByIdentifier: () => 'by identifier',
            BySourceUrl: ({ sourceUrl }) => sourceUrl,
            ByBatchScopedKey: ({ batchScopedKey }) => batchScopedKey,
          })
        ),
        fileSetRecords: batchScopedKeys,
      }))
    ).toEqual([
      { key: 'by identifier', fileSetRecords: ['a.har/tyra', 'b.pdf/tyra'] },
      { key: 'by identifier', fileSetRecords: ['a.har/rx-1'] },
      { key: 'by identifier', fileSetRecords: ['a.har/rx-1#placeholder'] },
    ])
  })

  it('should key each record with no key identifier or source URL by a batch-scoped key', () => {
    // Arrange
    const binary = (batchScopedKey: string): FileSetRecord.Type =>
      fileSetRecordOf(
        detached({ resourceType: 'Binary', contentType: 'text/plain' }),
        batchScopedKey
      )

    // Act
    const plan = planOf([binary('first'), binary('second')], RecordsWithCandidates.nothingFound)

    // Assert
    expect(plan.entries.map(RecordKeyed.keyOf)).toEqual([
      keyByBatchScopedKey('a.har/first'),
      keyByBatchScopedKey('a.har/second'),
    ])
  })

  it('should suggest each record by its rule, Dr. Brown in Needs a decision with his one candidate', () => {
    // Arrange / Act
    const plan = planOf(SAMPLE_FILE_SET_RECORDS, sampleServer())

    // Assert
    expect(suggestionsOf(plan)).toEqual(suggestionsOf(samplePlan()))
  })

  it('should hold each record with its candidates, and a differences memo of the equivalent literal references of those records', () => {
    // Arrange
    const { records, recordReferences } = groupFileSetRecords(SAMPLE_FILE_SET_RECORDS)
    const recordsWithCandidates = sampleServer()(records)

    // Act
    const plan = suggestPlan(
      recordsWithCandidates,
      noExternalReferenceTargets(recordReferences.external),
      recordReferences
    )

    // Assert
    expect({
      records: plan.entries.map(
        ({
          record,
          searchResult,
          serverRecordUnderDerivedId,
          idIfSavedAsNew,
          gradedIdentityMatches,
        }) => ({
          record,
          searchResult,
          serverRecordUnderDerivedId,
          idIfSavedAsNew,
          gradedIdentityMatches,
        })
      ),
      equivalentLiteralReferences: plan.differencesMemo.equivalentLiteralReferences,
    }).toEqual({
      records: recordsWithCandidates,
      equivalentLiteralReferences: EquivalentLiteralReferences.make(recordsWithCandidates),
    })
  })

  it('should hold the differences memo it suggested with, so the first possible merges of the plan read the differences Suggest found', () => {
    // Arrange
    const { records, recordReferences } = groupFileSetRecords(SAMPLE_FILE_SET_RECORDS)
    const recordsWithCandidates = sampleServer()(records)
    const plan = suggestPlan(
      recordsWithCandidates,
      noExternalReferenceTargets(recordReferences.external),
      recordReferences
    )
    const tyra = Option.getOrThrow(ImportPlan.get(plan, RecordKeyed.keyOf(tyraA)))
    const notFoundBySuggest: readonly Difference.Type[] = []

    // Act — what the plan's memo holds for Tyra against her server record, before anything reads the plan
    const heldAfterSuggest = WeakTupleMap.getOrInsertComputed(
      plan.differencesMemo.differencesFound,
      [IncomingResource.resourceOf(tyra.record), storedTyra],
      () => notFoundBySuggest
    )
    const [possibleMerge] = Option.getOrThrow(
      HashMap.get(possibleMergesOf(plan), RecordKeyed.keyOf(tyra))
    )

    // Assert
    expect({
      foundBySuggest: heldAfterSuggest !== notFoundBySuggest,
      held: heldAfterSuggest,
      readByPossibleMerge: possibleMerge?.differences === heldAfterSuggest,
    }).toEqual({
      foundBySuggest: true,
      held: differencesOf(
        IncomingResource.resourceOf(tyra.record),
        storedTyra,
        EquivalentLiteralReferences.make(recordsWithCandidates)
      ),
      readByPossibleMerge: true,
    })
  })

  it('should suggest a merge that takes exactly the fields whose difference fills a gap in the existing record', () => {
    // Arrange — Tyra states a gender her server record lacks and another name
    const tyra = fileSetRecordOf(
      detached(tyraWire('tyra', { gender: 'female', name: [{ family: 'Ashford' }] })),
      'tyra'
    )
    const key = RecordKeyed.keyOf(tyra)

    // Act
    const plan = planOf([tyra], serverHolding([[key, exactMatches(storedTyra)]]))

    // Assert
    const differences = Option.match(possibleMergeIntoPicked(plan, key, storedTyra), {
      onNone: (): readonly Difference.Type[] => [],
      onSome: (possibleMerge) => possibleMerge.differences,
    })
    expect({
      fieldsTaken: Option.flatMap(ImportPlan.get(plan, key), ({ suggestion }) =>
        Option.map(
          Option.filter(suggestion.choice, RecordChoice.is('MergeIntoExistingRecord')),
          ({ fieldsTaken }) => [...HashSet.values(fieldsTaken)]
        )
      ),
      differences,
    }).toEqual({
      fieldsTaken: Option.some(
        differences.filter(Difference.is('FillsGap')).map(({ field }) => field)
      ),
      differences: [
        Difference.FillsGap({ field: 'gender' }),
        Difference.Overwrites({ field: 'name' }),
      ],
    })
  })

  it('should measure a second record merging into one server record after the first takes its fields', () => {
    // Arrange
    const sharedStored = stored({
      ...tyraWire('tyra'),
      id: 'p-1',
      identifier: [
        { system: SOURCE, value: 'tyra' },
        { system: OTHER_SOURCE, value: 'tyra-at-other' },
      ],
    })
    const first = fileSetRecordOf(detached(tyraWire('tyra', { gender: 'female' })), 'tyra', 'a.har')
    const second = fileSetRecordOf(
      detached(tyraWire('tyra-at-other', { gender: 'male' }, OTHER_SOURCE)),
      'tyra',
      'b.pdf'
    )
    const match = serverHolding([
      [RecordKeyed.keyOf(first), exactMatches(sharedStored)],
      [RecordKeyed.keyOf(second), exactMatches(sharedStored)],
    ])

    // Act
    const plan = planOf([first, second], match)

    // Assert
    expect(
      plan.entries.map(({ suggestion }) => ({
        reason: suggestion.reason._tag,
        fieldsTaken: Option.map(suggestion.choice, (choice) =>
          RecordChoice.is('MergeIntoExistingRecord')(choice)
            ? [...HashSet.values(choice.fieldsTaken)]
            : []
        ),
      }))
    ).toEqual([
      { reason: 'IdentityMatchCertain', fieldsTaken: Option.some(['gender']) },
      { reason: 'IdentityMatchCertain', fieldsTaken: Option.some([]) },
    ])
  })

  it('should suggest a server record’s gap to a decoded record before an implied record ahead of it in plan order, the entries in plan order', () => {
    // Arrange
    const namelessStored = stored({
      resourceType: 'Practitioner',
      id: 'pr-1',
      identifier: [...drBrownWire.identifier, { system: OTHER_SOURCE, value: 'brown' }],
    })
    const implied = fileSetRecordOf(detached(drBrownWire), 'rx-1#placeholder', 'a.har', {
      isImplied: true,
    })
    const decoded = fileSetRecordOf(
      detached({
        resourceType: 'Practitioner',
        identifier: [{ system: OTHER_SOURCE, value: 'brown' }],
        name: drBrownWire.name,
      }),
      'brown',
      'b.pdf'
    )
    const match = serverHolding([
      [RecordKeyed.keyOf(implied), exactMatches(namelessStored)],
      [RecordKeyed.keyOf(decoded), exactMatches(namelessStored)],
    ])

    // Act
    const plan = planOf([implied, decoded], match)

    // Assert
    expect(
      plan.entries.map(({ record, suggestion }) => ({
        batchScopedKey: record.batchScopedKeys[0],
        reason: suggestion.reason._tag,
        fieldsTaken: Option.map(suggestion.choice, (choice) =>
          RecordChoice.is('MergeIntoExistingRecord')(choice)
            ? [...HashSet.values(choice.fieldsTaken)]
            : []
        ),
      }))
    ).toEqual([
      {
        batchScopedKey: 'a.har/rx-1#placeholder',
        reason: 'IdentityMatchCertain',
        fieldsTaken: Option.some([]),
      },
      {
        batchScopedKey: 'b.pdf/brown',
        reason: 'IdentityMatchCertain',
        fieldsTaken: Option.some(['name']),
      },
    ])
  })

  it.each([
    {
      when: 'the server’s names the Patient its own Patient matches',
      tyraBirthDate: '1990-01-02',
      storedSubject: 'Patient/p-1',
      reasons: ['IdentityMatchCertain', 'IdentityMatchCertain'],
    },
    {
      when: 'the server’s names a Patient its own Patient does not match',
      tyraBirthDate: '1990-01-02',
      storedSubject: 'Patient/p-2',
      reasons: ['IdentityMatchCertain', 'IdentityMatchNotCertain'],
    },
    {
      when: 'its own Patient is born another day than the one the two share a number with',
      tyraBirthDate: '1950-06-07',
      storedSubject: 'Patient/p-1',
      reasons: ['IdentityMatchNotCertain', 'IdentityMatchNotCertain'],
    },
  ])(
    'should suggest a Patient and a record that names it by identifier, the record’s identity match read against the Patient’s, when $when',
    ({ tyraBirthDate, storedSubject, reasons }) => {
      // Arrange
      const weightWire = {
        resourceType: 'Observation',
        identifier: [{ system: SOURCE, value: 'weight' }],
        status: 'final',
        code: { text: 'Weight' },
      }
      const tyra = fileSetRecordOf(detached(tyraWire('tyra', { birthDate: tyraBirthDate })), 'tyra')
      const weight = fileSetRecordOf(
        detached({
          ...weightWire,
          subject: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } },
        }),
        'weight'
      )
      const storedWeight = stored({
        ...weightWire,
        id: 'o-1',
        subject: { reference: storedSubject },
      })

      // Act
      const plan = planOf(
        [tyra, weight],
        serverHolding([
          [RecordKeyed.keyOf(tyra), exactMatches(storedTyra)],
          [RecordKeyed.keyOf(weight), exactMatches(storedWeight)],
        ])
      )

      // Assert
      expect(plan.entries.map(({ suggestion }) => suggestion.reason._tag)).toEqual(reasons)
    }
  )

  it.each([
    { storedSubject: { reference: 'Patient/p-1' }, reason: 'IdentityMatchCertain' },
    {
      storedSubject: {
        type: 'Patient',
        identifier: { system: OTHER_SOURCE, value: 'tyra-at-other' },
      },
      reason: 'IdentityMatchCertain',
    },
    { storedSubject: { reference: 'Patient/p-2' }, reason: 'IdentityMatchNotCertain' },
  ])(
    'should tell by the stored Patient carrying the identifier a record names its patient by, when the import holds no such Patient, whose record the server’s is, its subject $storedSubject',
    ({ storedSubject, reason }) => {
      // Arrange
      const weightWire = {
        resourceType: 'Observation',
        identifier: [{ system: SOURCE, value: 'weight' }],
        status: 'final',
        code: { text: 'Weight' },
      }
      const weight = fileSetRecordOf(
        detached({
          ...weightWire,
          subject: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } },
        }),
        'weight'
      )
      const tyraOfBothSources = stored({
        ...tyraWire('tyra'),
        id: 'p-1',
        identifier: [
          { system: SOURCE, value: 'tyra' },
          { system: OTHER_SOURCE, value: 'tyra-at-other' },
        ],
      })
      const storedWeight = stored({ ...weightWire, id: 'o-1', subject: storedSubject })

      // Act
      const plan = planOf(
        [weight],
        serverHolding([[RecordKeyed.keyOf(weight), exactMatches(storedWeight)]]),
        (external) =>
          ExternalReferenceExactMatches.fromEntries(
            external.map((externalReference) => [externalReference, [tyraOfBothSources]])
          )
      )

      // Assert
      expect(plan.entries.map(({ suggestion }) => suggestion.reason._tag)).toEqual([reason])
    }
  )

  it('should keep the exact matches of each reference no record of the import resolves', () => {
    // Arrange — the implied Dr. Brown resolves the prescription's requester; nothing resolves its subject, Tyra
    const tyraReference = LogicalReference.make(
      'Patient',
      Option.getOrThrow(DecodedResource.keyIdentifierOf(tyraA.resource))
    )

    // Act
    const plan = planOf([prescription, drBrown], RecordsWithCandidates.nothingFound, (external) =>
      ExternalReferenceExactMatches.fromEntries(
        external.map((externalReference) => [externalReference, [storedTyra]])
      )
    )

    // Assert
    expect(plan.externalReferenceExactMatches).toEqual(
      ExternalReferenceExactMatches.fromEntries([[tyraReference, [storedTyra]]])
    )
  })

  it('should ask about a name-matched record another record references only by its provisional literal or source URL, its one match pre-selected', () => {
    // Arrange — Pat, keyed by no identifier, matches one server Patient by name; Lee matches two. The weight names Pat by her provisional literal, the height Lee by the URL Lee was read from.
    const leeUrl = 'https://ehr.example/fhir/Patient/lee'
    const patient = (
      given: string,
      batchScopedKey: string,
      sourceUrl: Option.Option<URL>
    ): FileSetRecord.Type =>
      fileSetRecordOf(
        detached({ resourceType: 'Patient', name: [{ family: 'Park', given: [given] }] }),
        batchScopedKey,
        'a.har',
        { sourceUrl }
      )
    const pat = patient('Pat', 'pat', Option.none())
    const lee = patient('Lee', 'lee', Option.some(new URL(leeUrl)))
    const observationOf = (value: string, reference: string): FileSetRecord.Type =>
      fileSetRecordOf(
        detached({
          resourceType: 'Observation',
          identifier: [{ system: SOURCE, value }],
          status: 'final',
          code: { text: value },
          subject: { reference },
        }),
        value
      )
    const storedPark = (id: string, given: string): FhirResourceWithId =>
      stored({ resourceType: 'Patient', id, name: [{ family: 'Park', given: [given] }] })
    const storedPat = storedPark('p-pat', 'Pat')
    const server = serverHolding([
      [RecordKeyed.keyOf(pat), fuzzyMatches([storedPat, 'probable'])],
      [
        RecordKeyed.keyOf(lee),
        fuzzyMatches(
          [storedPark('p-lee-1', 'Lee'), 'probable'],
          [storedPark('p-lee-2', 'Lee'), 'probable']
        ),
      ],
    ])

    // Act
    const plan = planOf(
      [
        pat,
        lee,
        observationOf('weight', FileSetRecord.provisionalLiteralOf(pat)),
        observationOf('height', leeUrl),
      ],
      server
    )

    // Assert
    expect(
      plan.entries.slice(0, 2).map(({ suggestion: { reason, choice } }) => ({
        reason: reason._tag,
        mergesInto: Option.map(choice, (chosen) =>
          RecordChoice.is('MergeIntoExistingRecord')(chosen) ? chosen.existing.id : chosen._tag
        ),
      }))
    ).toEqual([
      { reason: 'NameMatchReferenced', mergesInto: Option.some(storedPat.id) },
      { reason: 'NameMatchReferenced', mergesInto: Option.none() },
    ])
  })
})
