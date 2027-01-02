import { type FhirResourceWithId, LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { DecodedResource } from '@wildflowerhealthio/importer-fundamentals'
import { WeakTupleMap } from '@wildflowerhealthio/kitchen-sink'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, HashMap, HashSet, Match, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { differencesOf } from '../../domain/differences/differences-of.ts'
import type { FileSetRecord } from '../../domain/index.ts'
import {
  Difference,
  DifferencesMemo,
  LogicalReferenceMap,
  ImportPlan,
  IncomingRecord,
  IncomingResource,
  RecordChoice,
  RecordReviewed,
  RecordKeyed,
  OnePerRecord,
  PlanEntry,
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
  serverHolding,
  SOURCE,
  stored,
  storedTyra,
  storedTyraUnder,
  tyraA,
  tyraRecord,
  tyraWire,
  tyraWithCandidatesArbitrary,
  nothingFoundFor,
} from '../../testing/import-plan.test-helpers.ts'
import { planOf, resolutionOf } from '../../testing/resolve-plan.test-helpers.ts'
import { gradeCandidatesOfImport } from './grade-candidates.ts'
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
            BySourceRecordId: () => 'by source record id',
            BySourceUrl: ({ sourceUrl }) => sourceUrl,
            ByBatchScopedKey: ({ batchScopedKey }) => batchScopedKey,
          })
        ),
        fileSetRecords: batchScopedKeys,
      }))
    ).toEqual([
      { key: 'by source record id', fileSetRecords: ['a.har/tyra', 'b.pdf/tyra'] },
      { key: 'by source record id', fileSetRecords: ['a.har/rx-1'] },
      { key: 'by source record id', fileSetRecords: ['a.har/rx-1#placeholder'] },
    ])
  })

  it('should key each record with no source record id or source URL by a batch-scoped key', () => {
    // Arrange
    const binary = (batchScopedKey: string): FileSetRecord.Type =>
      fileSetRecordOf(
        detached({ resourceType: 'Binary', contentType: 'text/plain' }),
        batchScopedKey
      )

    // Act
    const plan = planOf([binary('first'), binary('second')], nothingFoundFor)

    // Assert
    expect(plan.entries.map(RecordKeyed.keyOf)).toEqual([
      keyByBatchScopedKey('a.har/first'),
      keyByBatchScopedKey('a.har/second'),
    ])
  })

  it('should suggest each record by its rule, Dr. Brown in Needs a decision, nothing selected', () => {
    // Arrange / Act
    const plan = planOf(SAMPLE_FILE_SET_RECORDS, sampleServer())

    // Assert
    expect(suggestionsOf(plan)).toEqual([
      { reason: 'MatchCertain', needsDecision: false, label: 'Update' },
      { reason: 'NoMatch', needsDecision: false, label: 'Create' },
      { reason: 'MatchNotCertain', needsDecision: true, label: 'Open' },
    ])
  })

  it('should hold each record with its matches, and a differences memo of the equivalent literal references of those records', () => {
    // Arrange
    const { records, recordReferences } = groupFileSetRecords(SAMPLE_FILE_SET_RECORDS)
    const { recordsWithMatches, externalReferenceTargetMatches } = gradeCandidatesOfImport({
      recordsWithCandidates: sampleServer()(records),
      recordKeyIndex: recordReferences.recordKeyIndex,
      externalReferenceTargetCandidates: noExternalReferenceTargets(recordReferences.external),
    })

    // Act
    const plan = suggestPlan(recordsWithMatches, externalReferenceTargetMatches, recordReferences)

    // Assert
    expect({
      records: plan.entries.map((entry) => ({
        record: entry.record,
        matches: PlanEntry.matchesOf(entry),
      })),
      equivalentLiteralReferences: plan.differencesMemo.equivalentLiteralReferences,
    }).toEqual({
      records: recordsWithMatches.map(({ record, matches }) => ({ record, matches })),
      equivalentLiteralReferences:
        DifferencesMemo.make(recordsWithMatches).equivalentLiteralReferences,
    })
  })

  it('should hold the differences memo it suggested with, so the first possible merges of the plan read the differences Suggest found', () => {
    // Arrange
    const { records, recordReferences } = groupFileSetRecords(SAMPLE_FILE_SET_RECORDS)
    const { recordsWithMatches, externalReferenceTargetMatches } = gradeCandidatesOfImport({
      recordsWithCandidates: sampleServer()(records),
      recordKeyIndex: recordReferences.recordKeyIndex,
      externalReferenceTargetCandidates: noExternalReferenceTargets(recordReferences.external),
    })
    const plan = suggestPlan(recordsWithMatches, externalReferenceTargetMatches, recordReferences)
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
        DifferencesMemo.make(recordsWithMatches).equivalentLiteralReferences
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
      { reason: 'MatchCertain', fieldsTaken: Option.some(['gender']) },
      { reason: 'MatchCertain', fieldsTaken: Option.some([]) },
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
        reason: 'MatchCertain',
        fieldsTaken: Option.some([]),
      },
      {
        batchScopedKey: 'b.pdf/brown',
        reason: 'MatchCertain',
        fieldsTaken: Option.some(['name']),
      },
    ])
  })

  it.each([
    {
      when: 'the server’s names the Patient its own Patient matches',
      tyraBirthDate: '1990-01-02',
      storedSubject: 'Patient/p-1',
      reasons: ['MatchCertain', 'MatchCertain'],
    },
    {
      when: 'the server’s names a Patient its own Patient does not match',
      tyraBirthDate: '1990-01-02',
      storedSubject: 'Patient/p-2',
      reasons: ['MatchCertain', 'MatchNotCertain'],
    },
    {
      when: 'its own Patient is born another day than the one the two share a number with',
      tyraBirthDate: '1950-06-07',
      storedSubject: 'Patient/p-1',
      reasons: ['MatchNotCertain', 'MatchNotCertain'],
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
    { storedSubject: { reference: 'Patient/p-1' }, reason: 'MatchCertain' },
    {
      storedSubject: {
        type: 'Patient',
        identifier: { system: OTHER_SOURCE, value: 'tyra-at-other' },
      },
      reason: 'MatchCertain',
    },
    { storedSubject: { reference: 'Patient/p-2' }, reason: 'MatchNotCertain' },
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
          LogicalReferenceMap.fromEntries(
            external.map((externalReference) => [externalReference, [tyraOfBothSources]])
          )
      )

      // Assert
      expect(plan.entries.map(({ suggestion }) => suggestion.reason._tag)).toEqual([reason])
    }
  )

  it('should hold the matches of each reference no record of the import resolves', () => {
    // Arrange — the implied Dr. Brown resolves the prescription's requester; nothing resolves its subject, Tyra
    const tyraReference = LogicalReference.make(
      'Patient',
      Option.getOrThrow(DecodedResource.firstIdentifierOf(tyraA.resource))
    )

    // Act
    const plan = planOf([prescription, drBrown], nothingFoundFor, (external) =>
      LogicalReferenceMap.fromEntries(
        external.map((externalReference) => [externalReference, [storedTyra]])
      )
    )

    // Assert
    expect(
      HashMap.toValues(plan.externalReferenceTargetMatches).map(([externalReference, matches]) => [
        externalReference,
        matches.map(({ resource }) => resource),
      ])
    ).toEqual([[tyraReference, [storedTyra]]])
  })

  it('should ask about a record matched by name only, nothing pre-selected, with one match or several', () => {
    // Arrange — Pat and Lee, keyed by no identifier and referenced by nothing: Pat matches one server Patient by name, Lee two.
    const patient = (given: string, batchScopedKey: string): FileSetRecord.Type =>
      fileSetRecordOf(
        detached({ resourceType: 'Patient', name: [{ family: 'Park', given: [given] }] }),
        batchScopedKey,
        'a.har'
      )
    const pat = patient('Pat', 'pat')
    const lee = patient('Lee', 'lee')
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
    const plan = planOf([pat, lee], server)

    // Assert
    expect(
      plan.entries.map(({ suggestion: { reason, choice } }) => ({
        reason: reason._tag,
        mergesInto: Option.map(choice, (chosen) =>
          RecordChoice.is('MergeIntoExistingRecord')(chosen) ? chosen.existing.id : chosen._tag
        ),
      }))
    ).toEqual([
      { reason: 'MatchNotCertain', mergesInto: Option.none() },
      { reason: 'MatchNotCertain', mergesInto: Option.none() },
    ])
  })
})

describe('suggestPlan, the id if saved as new', () => {
  it('should give a record a match sits under the provisional id of another id, and every other record its provisional id', () => {
    // Arrange — the first and the third record are on the server under their derived ids
    const weight = (value: string): FileSetRecord.Type =>
      fileSetRecordOf(
        detached({
          resourceType: 'Observation',
          identifier: [{ system: SOURCE, value }],
          status: 'final',
          code: { text: 'Weight' },
        }),
        value
      )
    const fileSetRecords = [tyraA, weight('weight-1'), weight('weight-2')]
    const { records } = groupFileSetRecords(fileSetRecords)
    const provisionalIds = records.map((record) => IncomingRecord.provisionalIdOf(record).id)
    const underDerivedId = (index: number): Option.Option<FhirResourceWithId> =>
      Option.fromNullable(
        [
          storedTyraUnder(provisionalIds[0] ?? ''),
          undefined,
          stored({
            resourceType: 'Observation',
            id: provisionalIds[2],
            status: 'final',
            code: { text: 'Weight' },
          }),
        ][index]
      )

    // Act
    const plan = planOf(fileSetRecords, (found) =>
      nothingFoundFor(found).map((nothingFound, index) => ({
        ...nothingFound,
        serverRecordUnderDerivedId: underDerivedId(index),
      }))
    )

    // Assert
    expect(
      plan.entries.map((entry, index) => PlanEntry.idIfSavedAsNew(entry) === provisionalIds[index])
    ).toEqual([false, true, false])
  })

  it('should never save a record as new under the id of one of its matches', () => {
    fc.assert(
      fc.property(
        tyraWithCandidatesArbitrary,
        fc.boolean(),
        (withCandidates, isOnServerUnderDerivedId) => {
          // Arrange
          const provisionalId = IncomingRecord.provisionalIdOf(tyraRecord).id
          const tyraWithCandidates = isOnServerUnderDerivedId
            ? {
                ...withCandidates,
                serverRecordUnderDerivedId: Option.some(storedTyraUnder(provisionalId)),
              }
            : withCandidates

          // Act
          const [entry] = planOf([tyraA], () => [tyraWithCandidates]).entries
          if (entry === undefined) throw new Error('Tyra has an entry')
          const idIfSavedAsNew = PlanEntry.idIfSavedAsNew(entry)

          // Assert
          expect({
            idsOfMatchesItWouldReplace: PlanEntry.matchesOf(entry)
              .map(({ resource }) => resource.id)
              .filter((id) => id === idIfSavedAsNew),
            keepsProvisionalId: idIfSavedAsNew === provisionalId,
          }).toEqual({
            idsOfMatchesItWouldReplace: [],
            keepsProvisionalId: !isOnServerUnderDerivedId,
          })
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
