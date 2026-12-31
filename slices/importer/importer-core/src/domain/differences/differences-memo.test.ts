import {
  EvidenceOfDifferentEntities,
  MatchBasis,
  type MatchGrade,
  type ResourceMatch,
} from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  detached,
  fileSetRecordOf,
  incomingRecordOfFileSetRecords,
  SOURCE,
  stored,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import * as RecordWithMatches from '../candidates/record-with-matches.ts'
import * as IncomingResource from '../records/incoming-resource.ts'
import * as Difference from './difference.ts'
import * as DifferencesMemo from './differences-memo.ts'
import { differencesOf } from './differences-of.ts'

/**
 * Covers the differences memo: the differences of two resources found once
 * per memo, as its equivalent literal references compare them.
 */

describe('DifferencesMemo.differencesOf', () => {
  it('should give back the same list for the same two resources, the differences its equivalent literal references find', () => {
    // Arrange
    const memo = DifferencesMemo.make([])
    const incoming = detached(tyraWire('tyra', { gender: 'female' }))
    const existing = stored({ ...tyraWire('tyra'), id: 'p-1' })

    // Act
    const [first, again] = [existing, existing].map((existingResource) =>
      DifferencesMemo.differencesOf(memo, incoming, existingResource)
    )

    // Assert
    expect({ isSame: first === again, differences: first }).toEqual({
      isSame: true,
      differences: differencesOf(incoming, existing, memo.equivalentLiteralReferences),
    })
  })

  it('should find the differences again for another memo, or another copy of a resource', () => {
    // Arrange
    const memo = DifferencesMemo.make([])
    const incoming = detached(tyraWire('tyra', { gender: 'female' }))
    const existing = stored({ ...tyraWire('tyra'), id: 'p-1' })
    const existingAgain = stored({ ...tyraWire('tyra'), id: 'p-1' })
    const held = DifferencesMemo.differencesOf(memo, incoming, existing)

    // Act
    const ofOtherMemo = DifferencesMemo.differencesOf(DifferencesMemo.make([]), incoming, existing)
    const ofOtherCopy = DifferencesMemo.differencesOf(memo, incoming, existingAgain)

    // Assert
    expect({
      otherMemoIsSame: ofOtherMemo === held,
      otherCopyIsSame: ofOtherCopy === held,
    }).toEqual({ otherMemoIsSame: false, otherCopyIsSame: false })
  })
})

describe('DifferencesMemo.differencesOf, from a record of another patient', () => {
  const TYRA_BY_IDENTIFIER = { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } }
  const weightWire = {
    resourceType: 'Observation',
    identifier: [{ system: SOURCE, value: 'weight' }],
    status: 'final',
    code: { text: 'Weight' },
    subject: TYRA_BY_IDENTIFIER,
  }
  const weight = incomingRecordOfFileSetRecords([fileSetRecordOf(detached(weightWire), 'weight')])
  const storedWeight = stored({ ...weightWire, id: 'o-1' })

  /** `resource` matched as the only record under the weight's number, with `evidenceOfDifferentEntities` and `gradeOfPatientMatch`. */
  const matchWith = (
    resource: FhirResourceWithId,
    evidenceOfDifferentEntities: Option.Option<EvidenceOfDifferentEntities.Type>,
    gradeOfPatientMatch: Option.Option<MatchGrade.Type> = Option.none()
  ): ResourceMatch.Type => ({
    resource,
    basis: MatchBasis.ByIdentifier({
      recordsWithIdentifier: 1,
      nameAgreement: Option.none(),
      evidenceOfDifferentEntities,
      gradeOfPatientMatch,
    }),
  })
  const ofAnotherPatient = Option.some(EvidenceOfDifferentEntities.PatientsAtOdds())

  it('should have the patient among the differences, though the two references read alike, of the record itself and of it with fields changed', () => {
    // Arrange
    const memo = DifferencesMemo.make([
      RecordWithMatches.make({
        record: weight,
        matches: [matchWith(storedWeight, ofAnotherPatient)],
        matchesWithIncomingRecords: [],
      }),
    ])
    const storedWeightAmended = stored({ ...weightWire, id: 'o-1', status: 'amended' })

    // Act
    const differences = {
      fromTheMatch: DifferencesMemo.differencesOf(
        memo,
        IncomingResource.resourceOf(weight),
        storedWeight
      ),
      fromItWithFieldsChanged: DifferencesMemo.differencesOf(
        memo,
        IncomingResource.resourceOf(weight),
        storedWeightAmended
      ),
    }

    // Assert
    expect(differences).toEqual({
      fromTheMatch: [Difference.Overwrites({ field: 'subject' })],
      fromItWithFieldsChanged: [
        Difference.Overwrites({ field: 'status' }),
        Difference.Overwrites({ field: 'subject' }),
      ],
    })
  })

  it('should have it when whose the server record is is not known, and not when its patient is presumed the record’s', () => {
    const differencesKnowing = (grade: MatchGrade.Type): readonly Difference.Type[] =>
      DifferencesMemo.differencesOf(
        DifferencesMemo.make([
          RecordWithMatches.make({
            record: weight,
            matches: [matchWith(storedWeight, Option.none(), Option.some(grade))],
            matchesWithIncomingRecords: [],
          }),
        ]),
        IncomingResource.resourceOf(weight),
        storedWeight
      )

    expect({
      possible: differencesKnowing('possible'),
      probable: differencesKnowing('probable'),
    }).toEqual({ possible: [Difference.Overwrites({ field: 'subject' })], probable: [] })
  })

  it('should not have it for a match with no such evidence, another server record, or an edit of the record', () => {
    // Arrange
    const otherStoredWeight = stored({ ...weightWire, id: 'o-2' })
    const edit = detached(weightWire)

    // Act
    const differences = {
      noEvidence: DifferencesMemo.differencesOf(
        DifferencesMemo.make([
          RecordWithMatches.make({
            record: weight,
            matches: [matchWith(storedWeight, Option.none())],
            matchesWithIncomingRecords: [],
          }),
        ]),
        IncomingResource.resourceOf(weight),
        storedWeight
      ),
      ...(() => {
        const memo = DifferencesMemo.make([
          RecordWithMatches.make({
            record: weight,
            matches: [matchWith(storedWeight, ofAnotherPatient)],
            matchesWithIncomingRecords: [],
          }),
        ])
        return {
          anotherServerRecord: DifferencesMemo.differencesOf(
            memo,
            IncomingResource.resourceOf(weight),
            otherStoredWeight
          ),
          anEdit: DifferencesMemo.differencesOf(memo, edit, storedWeight),
        }
      })(),
    }

    // Assert
    expect(differences).toEqual({ noEvidence: [], anotherServerRecord: [], anEdit: [] })
  })
})
