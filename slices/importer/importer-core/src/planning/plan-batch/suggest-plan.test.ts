import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { WeakTupleMap } from '@wildflowerhealthio/kitchen-sink'
import { HashMap, HashSet, Match, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { differencesOf } from '../../domain/differences/differences-of.ts'
import * as EquivalentLiteralReferences from '../../domain/differences/equivalent-literal-references.ts'
import {
  Difference,
  ExternalReferenceCandidates,
  RecordWithCandidates,
  ImportPlan,
  PlanEntry,
  RecordChoice,
  IncomingRecord,
  PlacedResource,
} from '../../domain/index.ts'
import { possibleMergeIntoPicked, possibleMergesOf } from '../../review/index.ts'
import {
  candidate,
  copyOf,
  detached,
  drBrownWire,
  keyByImporterAssignedKey,
  type CandidatesBy,
  OTHER_SOURCE,
  prescription,
  SAMPLE_COPIES,
  sampleServer,
  samplePlan,
  serverHolding,
  SOURCE,
  stored,
  storedTyra,
  tyraA,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { resolutionOf } from '../../testing/resolve-plan.test-helpers.ts'
import * as RecordsWithCandidates from './find-candidates/records-with-candidates.ts'
import { groupPlacedResources } from './group-placed-resources.ts'
import { suggestPlan } from './suggest-plan.ts'

/**
 * Covers suggesting a plan: every record suggested by its rule, decoded
 * records before placeholders and each in plan order, a server record two
 * records merge into measured as the earlier one's merge leaves it, the plan's
 * entries in plan order.
 */

/** The plan of `copies`, grouped into records as `planImport` groups them, given candidates by `candidatesBy` and suggested. */
const planOf = (
  copies: readonly PlacedResource.Type[],
  candidatesBy: CandidatesBy
): ImportPlan.Type => {
  const { records, recordReferences } = groupPlacedResources(copies)
  const recordsWithCandidates = candidatesBy(records, recordReferences.external)
  return suggestPlan(recordsWithCandidates, recordReferences)
}

/** A plan's entries by what a reviewer sees of their suggestion, labelled as the plan resolves. */
const suggestionsOf = (plan: ImportPlan.Type): unknown =>
  resolutionOf(plan).map(({ entry, label }) => ({
    reason: entry.suggestion.reason._tag,
    needsDecision: PlanEntry.needsDecision(entry),
    label,
  }))

describe('suggestPlan', () => {
  it('should keep each record’s copies, in plan order, the record where its first copy is', () => {
    // Arrange / Act
    const plan = planOf(SAMPLE_COPIES, sampleServer())

    // Assert
    expect(
      plan.entries.map(({ record: { key, importerAssignedKeys } }) => ({
        key: Match.value(key).pipe(
          Match.tagsExhaustive({
            ByIdentifier: () => 'by identifier',
            BySourceUrl: ({ sourceUrl }) => sourceUrl,
            ByImporterAssignedKey: ({ importerAssignedKey }) => importerAssignedKey,
          })
        ),
        copies: importerAssignedKeys,
      }))
    ).toEqual([
      { key: 'by identifier', copies: ['a.har/tyra', 'b.pdf/tyra'] },
      { key: 'by identifier', copies: ['a.har/rx-1'] },
      { key: 'by identifier', copies: ['a.har/rx-1#placeholder'] },
    ])
  })

  it('should key each record with no key identifier or source URL by an importer-assigned key', () => {
    // Arrange
    const binary = (importerAssignedKey: string): PlacedResource.Type =>
      copyOf(detached({ resourceType: 'Binary', contentType: 'text/plain' }), importerAssignedKey)

    // Act
    const plan = planOf([binary('first'), binary('second')], RecordsWithCandidates.nothingFound)

    // Assert
    expect(plan.entries.map(({ record }) => record.key)).toEqual([
      keyByImporterAssignedKey('a.har/first'),
      keyByImporterAssignedKey('a.har/second'),
    ])
  })

  it('should suggest each record by its rule, Dr. Brown in Needs a decision with his one candidate', () => {
    // Arrange / Act
    const plan = planOf(SAMPLE_COPIES, sampleServer())

    // Assert
    expect(suggestionsOf(plan)).toEqual(suggestionsOf(samplePlan()))
  })

  it('should hold each record with its candidates, and a differences memo of the equivalent literal references of those records', () => {
    // Arrange
    const { records, recordReferences } = groupPlacedResources(SAMPLE_COPIES)
    const recordsWithCandidates = sampleServer()(records, recordReferences.external)

    // Act
    const plan = suggestPlan(recordsWithCandidates, recordReferences)

    // Assert
    expect({
      records: plan.entries.map(
        ({ record, candidates, serverRecordUnderDerivedId, idIfSavedAsNew }) => ({
          record,
          candidates,
          serverRecordUnderDerivedId,
          idIfSavedAsNew,
        })
      ),
      equivalentLiteralReferences: plan.differencesMemo.equivalentLiteralReferences,
    }).toEqual({
      records: recordsWithCandidates.records,
      equivalentLiteralReferences: EquivalentLiteralReferences.make(recordsWithCandidates.records),
    })
  })

  it('should hold the differences memo it suggested with, so the first possible merges of the plan read the differences Suggest found', () => {
    // Arrange
    const { records, recordReferences } = groupPlacedResources(SAMPLE_COPIES)
    const recordsWithCandidates = sampleServer()(records, recordReferences.external)
    const plan = suggestPlan(recordsWithCandidates, recordReferences)
    const tyra = Option.getOrThrow(ImportPlan.get(plan, PlacedResource.recordKeyOf(tyraA)))
    const notFoundBySuggest: readonly Difference.Type[] = []

    // Act — what the plan's memo holds for Tyra against her server record, before anything reads the plan
    const heldAfterSuggest = WeakTupleMap.getOrInsertComputed(
      plan.differencesMemo.differencesFound,
      [IncomingRecord.resourceOf(tyra.record), storedTyra],
      () => notFoundBySuggest
    )
    const [possibleMerge] = Option.getOrThrow(HashMap.get(possibleMergesOf(plan), tyra.record.key))

    // Assert
    expect({
      foundBySuggest: heldAfterSuggest !== notFoundBySuggest,
      held: heldAfterSuggest,
      readByPossibleMerge: possibleMerge?.differences === heldAfterSuggest,
    }).toEqual({
      foundBySuggest: true,
      held: differencesOf(
        IncomingRecord.resourceOf(tyra.record),
        storedTyra,
        EquivalentLiteralReferences.make(recordsWithCandidates.records)
      ),
      readByPossibleMerge: true,
    })
  })

  it('should suggest a merge that takes exactly the fields whose difference fills a gap in the existing record', () => {
    // Arrange — Tyra states a gender her server record lacks and another birth date
    const tyra = copyOf(
      detached(tyraWire('tyra', { gender: 'female', birthDate: '1990-01-03' })),
      'tyra'
    )
    const key = PlacedResource.recordKeyOf(tyra)

    // Act
    const plan = planOf(
      [tyra],
      serverHolding([[key, [candidate(storedTyra, 'certain', 'identifier')]]])
    )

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
        Difference.Overwrites({ field: 'birthDate' }),
        Difference.FillsGap({ field: 'gender' }),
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
    const first = copyOf(detached(tyraWire('tyra', { gender: 'female' })), 'tyra', 'a.har')
    const second = copyOf(
      detached(tyraWire('tyra-at-other', { gender: 'male' }, OTHER_SOURCE)),
      'tyra',
      'b.pdf'
    )
    const match = serverHolding([
      [PlacedResource.recordKeyOf(first), [candidate(sharedStored, 'certain', 'identifier')]],
      [PlacedResource.recordKeyOf(second), [candidate(sharedStored, 'certain', 'identifier')]],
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
      { reason: 'OneIdentifierMatch', fieldsTaken: Option.some(['gender']) },
      { reason: 'OneIdentifierMatch', fieldsTaken: Option.some([]) },
    ])
  })

  it('should suggest a server record’s gap to a decoded record before a placeholder ahead of it in plan order, the entries in plan order', () => {
    // Arrange
    const namelessStored = stored({
      resourceType: 'Practitioner',
      id: 'pr-1',
      identifier: [...drBrownWire.identifier, { system: OTHER_SOURCE, value: 'brown' }],
    })
    const placeholder = copyOf(detached(drBrownWire), 'rx-1#placeholder', 'a.har', {
      isPlaceholder: true,
    })
    const decoded = copyOf(
      detached({
        resourceType: 'Practitioner',
        identifier: [{ system: OTHER_SOURCE, value: 'brown' }],
        name: drBrownWire.name,
      }),
      'brown',
      'b.pdf'
    )
    const match = serverHolding([
      [
        PlacedResource.recordKeyOf(placeholder),
        [candidate(namelessStored, 'certain', 'identifier')],
      ],
      [PlacedResource.recordKeyOf(decoded), [candidate(namelessStored, 'certain', 'identifier')]],
    ])

    // Act
    const plan = planOf([placeholder, decoded], match)

    // Assert
    expect(
      plan.entries.map(({ record, suggestion }) => ({
        importerAssignedKey: record.importerAssignedKeys[0],
        reason: suggestion.reason._tag,
        fieldsTaken: Option.map(suggestion.choice, (choice) =>
          RecordChoice.is('MergeIntoExistingRecord')(choice)
            ? [...HashSet.values(choice.fieldsTaken)]
            : []
        ),
      }))
    ).toEqual([
      {
        importerAssignedKey: 'a.har/rx-1#placeholder',
        reason: 'OneIdentifierMatch',
        fieldsTaken: Option.some([]),
      },
      {
        importerAssignedKey: 'b.pdf/brown',
        reason: 'OneIdentifierMatch',
        fieldsTaken: Option.some(['name']),
      },
    ])
  })

  it('should keep the stored candidates of each reference no record of the import resolves', () => {
    // Arrange
    const tyraReference = LogicalReference.make(
      'Patient',
      Option.getOrThrow(DetachedResource.keyIdentifierOf(tyraA.resource))
    )
    const candidates = [candidate(storedTyra, 'certain', 'identifier')]

    // Act
    const plan = planOf([prescription], (records) =>
      RecordsWithCandidates.make({
        records: records.map(RecordWithCandidates.nothingFound),
        externalReferences: ExternalReferenceCandidates.fromEntries([[tyraReference, candidates]]),
      })
    )

    // Assert
    expect(plan.externalReferenceCandidates).toEqual(
      ExternalReferenceCandidates.fromEntries([[tyraReference, candidates]])
    )
  })
})
