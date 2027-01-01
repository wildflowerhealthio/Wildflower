import type { FhirResource, FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { groupFileSetRecords } from '../../planning/plan-batch/group-file-set-records.ts'
import {
  exactMatches,
  fuzzyMatches,
  fileSetRecordOf,
  detached,
  NAMES,
  OTHER_SOURCE,
  prescriptionWire,
  SOURCE,
  stored,
  tyraWire,
  recordWithMatches,
} from '../../testing/import-plan.test-helpers.ts'
import * as RecordWithMatches from '../candidates/record-with-matches.ts'
import * as Contribution from '../plan/contribution.ts'
import * as MergeSequence from '../plan/merge-sequence.ts'
import * as Difference from './difference.ts'
import { differencesOf, fieldsRemovedBy } from './differences-of.ts'
import * as EquivalentLiteralReferences from './equivalent-literal-references.ts'

/** The differences' fields, those that fill a gap and those that overwrite one, for a whole-value assertion. */
interface DifferencesSummary {
  readonly gapFilling: readonly string[]
  readonly overwriting: readonly string[]
}

/** `existing` with the contribution of an earlier incoming record, `earlier`, taking `fieldsTaken`, applied. */
const appliedAfter = (
  existing: FhirResourceWithId,
  earlier: FhirResource,
  fieldsTaken: HashSet.HashSet<string>
): FhirResourceWithId =>
  MergeSequence.existingWithContributionsApplied([
    Contribution.TakenFields({ existing, incomingResource: earlier, fieldsTaken }),
  ])

/** No record of an import to compare references by: each compared as it is, or by its identifier. */
const NO_RECORDS = EquivalentLiteralReferences.make([])

const summaryOf = (differences: readonly Difference.Type[]): DifferencesSummary => ({
  gapFilling: differences.filter(({ _tag }) => _tag === 'FillsGap').map(({ field }) => field),
  overwriting: differences.filter(({ _tag }) => _tag === 'Overwrites').map(({ field }) => field),
})

describe('differencesOf', () => {
  it('should give an equal list for equal arguments', () => {
    // Arrange
    const incoming = detached(tyraWire('tyra', { gender: 'female' }))
    const existing = stored({ ...tyraWire('tyra'), id: 'p-1' })
    const existingAgain = stored({ ...tyraWire('tyra'), id: 'p-1' })

    // Act
    const [first, ofEqual] = [existing, existingAgain].map((existingResource) =>
      differencesOf(incoming, existingResource, NO_RECORDS)
    )

    // Assert
    expect(ofEqual).toEqual(first)
  })

  it('should count a field the existing record has no value for as a difference that fills a gap', () => {
    // Arrange
    const incoming = detached(tyraWire('tyra', { gender: 'female' }))
    const existing = stored({ ...tyraWire('tyra'), id: 'p-1' })

    // Act
    const differences = differencesOf(incoming, existing, NO_RECORDS)

    // Assert
    expect(summaryOf(differences)).toEqual({
      gapFilling: ['gender'],
      overwriting: [],
    })
  })

  it('should count a field the existing record has another value for as a difference that overwrites it', () => {
    // Arrange
    const incoming = detached(tyraWire('tyra', { birthDate: '1990-01-03' }))
    const existing = stored({ ...tyraWire('tyra'), id: 'p-1' })

    // Act
    const differences = differencesOf(incoming, existing, NO_RECORDS)

    // Assert
    expect(summaryOf(differences)).toEqual({
      gapFilling: [],
      overwriting: ['birthDate'],
    })
  })

  it('should count a field the existing record states in another form of its choice element as a difference that overwrites it', () => {
    // Arrange
    const incoming = detached(tyraWire('tyra', { deceasedDateTime: '2020-01-01' }))
    const existing = stored({ ...tyraWire('tyra'), deceasedBoolean: false, id: 'p-1' })

    // Act
    const differences = differencesOf(incoming, existing, NO_RECORDS)

    // Assert
    expect(summaryOf(differences)).toEqual({
      gapFilling: [],
      overwriting: ['deceasedDateTime'],
    })
  })

  it('should find no difference in a field the incoming record has no value for', () => {
    // Arrange
    const incoming = detached(tyraWire('tyra'))
    const existing = stored({ ...tyraWire('tyra', { gender: 'female' }), id: 'p-1' })

    // Act
    const differences = differencesOf(incoming, existing, NO_RECORDS)

    // Assert
    expect(summaryOf(differences)).toEqual({
      gapFilling: [],
      overwriting: [],
    })
  })

  it('should find no difference when only identifiers differ', () => {
    // Arrange
    const incoming = detached(
      tyraWire('tyra', {
        identifier: [
          { system: 'https://source.example/id', value: 'tyra' },
          { system: OTHER_SOURCE, value: 'tyra-at-other' },
        ],
      })
    )
    const existing = stored({ ...tyraWire('tyra'), id: 'p-1' })

    // Act
    const differences = differencesOf(incoming, existing, NO_RECORDS)

    // Assert
    expect(summaryOf(differences)).toEqual({
      gapFilling: [],
      overwriting: [],
    })
  })

  it('should find no difference when only narratives differ, or only the incoming record has one', () => {
    // Arrange
    const narrative = (said: string): { readonly status: 'generated'; readonly div: string } => ({
      status: 'generated',
      div: `<div xmlns="http://www.w3.org/1999/xhtml">${said}</div>`,
    })
    const incoming = detached(tyraWire('tyra', { text: narrative('Tyra, as one server tells it') }))
    const existingWithNarrative = stored({
      ...tyraWire('tyra', { text: narrative('Tyra, as another server tells it') }),
      id: 'p-1',
    })
    const existingWithout = stored({ ...tyraWire('tyra'), id: 'p-2' })

    // Act
    const differences = [existingWithNarrative, existingWithout].map((existing) =>
      summaryOf(differencesOf(incoming, existing, NO_RECORDS))
    )

    // Assert
    expect(differences).toEqual([
      { gapFilling: [], overwriting: [] },
      { gapFilling: [], overwriting: [] },
    ])
  })

  it('should measure a gap against the existing record with an earlier contribution’s taken fields applied', () => {
    // Arrange
    const earlier = detached(tyraWire('tyra', { gender: 'male' }))
    const incoming = detached(tyraWire('tyra', { gender: 'female' }))
    const existing = stored({ ...tyraWire('tyra'), id: 'p-1' })

    // Act
    const differences = differencesOf(
      incoming,
      appliedAfter(existing, earlier, HashSet.make('gender')),
      NO_RECORDS
    )

    // Assert
    expect(summaryOf(differences)).toEqual({
      gapFilling: [],
      overwriting: ['gender'],
    })
  })

  it('should find no difference in what an earlier contribution already gives the existing record', () => {
    // Arrange
    const earlier = detached(
      tyraWire('tyra', {
        gender: 'female',
        identifier: [{ system: OTHER_SOURCE, value: 'tyra-at-other' }],
      })
    )
    const incoming = detached(
      tyraWire('tyra', {
        gender: 'female',
        identifier: [{ system: OTHER_SOURCE, value: 'tyra-at-other' }],
      })
    )
    const existing = stored({ ...tyraWire('tyra'), id: 'p-1' })

    // Act
    const differences = differencesOf(
      incoming,
      appliedAfter(existing, earlier, HashSet.make('gender')),
      NO_RECORDS
    )

    // Assert
    expect(summaryOf(differences)).toEqual({ gapFilling: [], overwriting: [] })
  })

  it('should find a stored reference, literal beside type and identifier, the same as the import’s logical reference to that record', () => {
    // Arrange
    const incoming = detached(prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' }))
    const existing = stored({
      ...prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' }),
      id: 'rx-stored',
      subject: {
        reference: 'Patient/p-1',
        type: 'Patient',
        identifier: { system: SOURCE, value: 'tyra' },
      },
      requester: {
        reference: 'Practitioner/pr-1',
        type: 'Practitioner',
        identifier: { system: NAMES, value: 'Dr. Brown' },
        display: 'Dr. Brown',
      },
    })

    // Act
    const differences = differencesOf(incoming, existing, NO_RECORDS)

    // Assert
    expect(summaryOf(differences)).toEqual({ gapFilling: [], overwriting: [] })
  })

  it('should find a stored stub, its display added, the same as the import’s logical reference without one', () => {
    // Arrange
    const incoming = detached(prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' }))
    const existing = stored({
      ...prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' }),
      id: 'rx-stored',
      subject: {
        type: 'Patient',
        identifier: { system: SOURCE, value: 'tyra' },
        display: 'Tyra Ashford',
      },
    })

    // Act
    const differences = differencesOf(incoming, existing, NO_RECORDS)

    // Assert
    expect(summaryOf(differences)).toEqual({ gapFilling: [], overwriting: [] })
  })

  it('should find a reference that is only a display different when its text differs', () => {
    // Arrange
    const withRequester = (display: string): object => ({
      ...prescriptionWire('rx-1', { system: NAMES, value: 'Dr. Brown' }),
      requester: { display },
    })
    const incoming = detached(withRequester('Dr. Brown'))
    const existing = stored({ ...withRequester('Dr. B. Brown'), id: 'rx-stored' })

    // Act
    const differences = differencesOf(incoming, existing, NO_RECORDS)

    // Assert
    expect(summaryOf(differences)).toEqual({
      gapFilling: [],
      overwriting: ['requester'],
    })
  })

  it('should find a literal reference to a record’s provisional id the same as a server literal to its identity match, and a difference with no records to compare by', () => {
    // Arrange — an Observation naming Tyra by her provisional literal, and its identity match by her server literal
    const tyra = fileSetRecordOf(detached(tyraWire('tyra')), 'tyra', 'a.har', {
      provisionalId: { _tag: 'Derived', id: 'p-derived' },
    })
    const storedTyra = stored({ ...tyraWire('tyra'), id: 'p-1' })
    const namingTyraAsHerIdentityMatch = EquivalentLiteralReferences.make(
      groupFileSetRecords([tyra]).records.map((record) =>
        recordWithMatches({
          record,
          searchResult: exactMatches(storedTyra),
          serverRecordUnderDerivedId: Option.none(),
        })
      )
    )
    const observationWire = {
      resourceType: 'Observation',
      identifier: [{ system: SOURCE, value: 'a1c-1' }],
      status: 'final',
      code: { text: 'A1c' },
    }
    const incoming = detached({ ...observationWire, subject: { reference: 'Patient/p-derived' } })
    const existing = stored({
      ...observationWire,
      id: 'o-1',
      subject: { reference: 'Patient/p-1' },
    })

    // Act
    const differences = [namingTyraAsHerIdentityMatch, NO_RECORDS].map(
      (equivalentLiteralReferences) =>
        summaryOf(differencesOf(incoming, existing, equivalentLiteralReferences))
    )

    // Assert
    expect(differences).toEqual([
      { gapFilling: [], overwriting: [] },
      { gapFilling: [], overwriting: ['subject'] },
    ])
  })

  it('should find a server literal to a match of a record the same as a reference to the record when the match is graded probable, and a difference when it is only possible', () => {
    // Arrange — an Observation naming Tyra by her provisional literal, stored under the server literal of her one match by name
    const tyra = fileSetRecordOf(detached(tyraWire('tyra')), 'tyra', 'a.har', {
      provisionalId: { _tag: 'Derived', id: 'p-derived' },
    })
    const namesake = stored({ ...tyraWire('tyra-at-other', {}, OTHER_SOURCE), id: 'p-1' })
    const namingTyraAsHerMatchGraded = (
      grade: 'probable' | 'possible'
    ): EquivalentLiteralReferences.Type =>
      EquivalentLiteralReferences.make(
        groupFileSetRecords([tyra]).records.map((record) =>
          recordWithMatches({
            record,
            searchResult: fuzzyMatches([namesake, grade]),
            serverRecordUnderDerivedId: Option.none(),
          })
        )
      )
    const observationWire = {
      resourceType: 'Observation',
      identifier: [{ system: SOURCE, value: 'a1c-1' }],
      status: 'final',
      code: { text: 'A1c' },
    }
    const incoming = detached({ ...observationWire, subject: { reference: 'Patient/p-derived' } })
    const existing = stored({
      ...observationWire,
      id: 'o-1',
      subject: { reference: 'Patient/p-1' },
    })

    // Act
    const differences = {
      probable: summaryOf(
        differencesOf(incoming, existing, namingTyraAsHerMatchGraded('probable'))
      ),
      possible: summaryOf(
        differencesOf(incoming, existing, namingTyraAsHerMatchGraded('possible'))
      ),
    }

    // Assert
    expect(differences).toEqual({
      probable: { gapFilling: [], overwriting: [] },
      possible: { gapFilling: [], overwriting: ['subject'] },
    })
  })

  it('should find a literal reference to the provisional id of any file-set record of a record a source served at one URL the same as one to the prevailing file-set record’s', () => {
    // Arrange
    const binaryFileSetRecord = (fileName: string): ReturnType<typeof fileSetRecordOf> =>
      fileSetRecordOf(
        detached({ resourceType: 'Binary', contentType: 'text/plain' }),
        'binary',
        fileName,
        {
          sourceUrl: Option.some(new URL('https://fhir.example/r4/Binary/report-1')),
        }
      )
    const equivalentLiteralReferences = EquivalentLiteralReferences.make(
      groupFileSetRecords([binaryFileSetRecord('a.har'), binaryFileSetRecord('b.har')]).records.map(
        RecordWithMatches.unmatched
      )
    )
    const observationWire = {
      resourceType: 'Observation',
      identifier: [{ system: SOURCE, value: 'a1c-1' }],
      status: 'final',
      code: { text: 'A1c' },
    }
    const incoming = detached({
      ...observationWire,
      focus: [{ reference: 'Binary/minted-a.har-binary' }],
    })
    const existing = stored({
      ...observationWire,
      id: 'o-1',
      focus: [{ reference: 'Binary/minted-b.har-binary' }],
    })

    // Act
    const differences = differencesOf(incoming, existing, equivalentLiteralReferences)

    // Assert
    expect(summaryOf(differences)).toEqual({ gapFilling: [], overwriting: [] })
  })

  it('should find a literal reference two records claim different from a literal reference to either record', () => {
    // Arrange — Tyra and her twin each identity match the stored p-1
    const tyra = fileSetRecordOf(detached(tyraWire('tyra')), 'tyra', 'a.har', {
      provisionalId: { _tag: 'Derived', id: 'p-derived' },
    })
    const twin = fileSetRecordOf(detached(tyraWire('twin')), 'twin', 'a.har', {
      provisionalId: { _tag: 'Derived', id: 'p-twin-derived' },
    })
    const storedTyra = stored({ ...tyraWire('tyra'), id: 'p-1' })
    const equivalentLiteralReferences = EquivalentLiteralReferences.make(
      groupFileSetRecords([tyra, twin]).records.map((record) =>
        recordWithMatches({
          record,
          searchResult: exactMatches(storedTyra),
          serverRecordUnderDerivedId: Option.none(),
        })
      )
    )
    const observationWire = {
      resourceType: 'Observation',
      identifier: [{ system: SOURCE, value: 'a1c-1' }],
      status: 'final',
      code: { text: 'A1c' },
    }
    const incoming = detached({ ...observationWire, subject: { reference: 'Patient/p-derived' } })
    const existing = stored({
      ...observationWire,
      id: 'o-1',
      subject: { reference: 'Patient/p-1' },
    })

    // Act
    const differences = differencesOf(incoming, existing, equivalentLiteralReferences)

    // Assert
    expect(summaryOf(differences)).toEqual({ gapFilling: [], overwriting: ['subject'] })
  })

  it('should find a record’s provisional literal another record claims different from the record’s other literals', () => {
    // Arrange — Tyra is under p-1, where an earlier import wrote her, and identity matches p-2 too; her twin identity matches p-1
    const tyra = fileSetRecordOf(detached(tyraWire('tyra')), 'tyra', 'a.har', {
      provisionalId: { _tag: 'Derived', id: 'p-1' },
    })
    const twin = fileSetRecordOf(detached(tyraWire('twin')), 'twin', 'a.har', {
      provisionalId: { _tag: 'Derived', id: 'p-twin-derived' },
    })
    const storedTyra = stored({ ...tyraWire('tyra'), id: 'p-1' })
    const storedTyraAgain = stored({ ...tyraWire('tyra'), id: 'p-2' })
    const equivalentLiteralReferences = EquivalentLiteralReferences.make(
      Arr.zipWith(
        groupFileSetRecords([tyra, twin]).records,
        [
          {
            searchResult: exactMatches(storedTyraAgain),
            serverRecordUnderDerivedId: Option.some(storedTyra),
          },
          { searchResult: exactMatches(storedTyra), serverRecordUnderDerivedId: Option.none() },
        ],
        (record, candidates) => recordWithMatches({ record, ...candidates })
      )
    )
    const observationWire = {
      resourceType: 'Observation',
      identifier: [{ system: SOURCE, value: 'a1c-1' }],
      status: 'final',
      code: { text: 'A1c' },
    }
    const incoming = detached({ ...observationWire, subject: { reference: 'Patient/p-1' } })
    const existing = stored({
      ...observationWire,
      id: 'o-1',
      subject: { reference: 'Patient/p-2' },
    })

    // Act
    const differences = differencesOf(incoming, existing, equivalentLiteralReferences)

    // Assert
    expect(summaryOf(differences)).toEqual({ gapFilling: [], overwriting: ['subject'] })
  })
})

describe('differencesOf, as one list', () => {
  it('should list every difference once, in the incoming record’s field order as normalized, each filling a gap or overwriting', () => {
    // Arrange
    const incoming = detached(
      tyraWire('tyra', {
        name: [{ family: 'Ashford-Lee', given: ['Tyra'] }],
        gender: 'female',
        birthDate: '1990-01-03',
      })
    )
    const existing = stored({ ...tyraWire('tyra'), id: 'p-1' })

    // Act
    const differences = differencesOf(incoming, existing, NO_RECORDS)

    // Assert
    expect(differences).toEqual([
      Difference.Overwrites({ field: 'birthDate' }),
      Difference.FillsGap({ field: 'gender' }),
      Difference.Overwrites({ field: 'name' }),
    ])
  })

  it('should list nothing for an incoming record that says nothing the existing record does not', () => {
    // Arrange
    const incoming = detached(tyraWire('tyra'))
    const existing = stored({ ...tyraWire('tyra', { gender: 'female' }), id: 'p-1' })

    // Act
    const differences = differencesOf(incoming, existing, NO_RECORDS)

    // Assert
    expect(differences).toEqual([])
  })
})

describe('fieldsRemovedBy', () => {
  it('should not count as removed a field the incoming record states in another form of its choice element', () => {
    // Arrange
    const incoming = detached(tyraWire('tyra', { deceasedDateTime: '2020-01-01' }))
    const existing = stored({ ...tyraWire('tyra'), deceasedBoolean: false, id: 'p-1' })

    // Act
    const removed = fieldsRemovedBy(incoming, existing)

    // Assert
    expect(removed).toEqual([])
  })

  it('should list each field the existing record has a value for and the incoming record none, in the existing record’s order', () => {
    // Arrange
    const incoming = detached({
      resourceType: 'Patient',
      identifier: [{ system: SOURCE, value: 'tyra' }],
      name: [{ family: 'Ashford', given: ['Tyra'] }],
      telecom: [],
    })
    const existing = stored({
      ...tyraWire('tyra', {
        gender: 'female',
        telecom: [{ system: 'phone', value: '555-0100' }],
      }),
      id: 'p-1',
    })

    // Act
    const removed = fieldsRemovedBy(incoming, existing)

    // Assert
    expect(removed).toEqual(['birthDate', 'gender', 'telecom'])
  })

  it('should not count a field the existing record holds only as an empty list as removed', () => {
    // Arrange
    const incoming = detached({
      resourceType: 'Patient',
      identifier: [{ system: SOURCE, value: 'tyra' }],
      birthDate: '1990-01-02',
    })
    const existing = stored({ ...tyraWire('tyra', { name: [], telecom: [] }), id: 'p-1' })

    // Act
    const removed = fieldsRemovedBy(incoming, existing)

    // Assert
    expect(removed).toEqual([])
  })

  it('should not count meta as removed when the existing record holds only server-managed meta', () => {
    // Arrange
    const incoming = detached(tyraWire('tyra'))
    const existing = stored({
      ...tyraWire('tyra'),
      id: 'p-1',
      meta: { versionId: '3', lastUpdated: '2026-01-01T00:00:00Z', source: 'urn:import' },
    })

    // Act
    const removed = fieldsRemovedBy(incoming, existing)

    // Assert
    expect(removed).toEqual([])
  })

  it('should never count identifiers as removed, and count a narrative like any field', () => {
    // Arrange
    const incoming = detached({ resourceType: 'Patient', ...tyraWire('tyra'), identifier: [] })
    const existing = stored({
      ...tyraWire('tyra', {
        text: {
          status: 'generated',
          div: '<div xmlns="http://www.w3.org/1999/xhtml">Tyra</div>',
        },
      }),
      id: 'p-1',
    })

    // Act
    const removed = fieldsRemovedBy(incoming, existing)

    // Assert
    expect(removed).toEqual(['text'])
  })
})
