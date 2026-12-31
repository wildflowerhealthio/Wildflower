import { MatchBasis, type ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { HumanNameAgreement } from '@wildflowerhealthio/fhir-r4/data-types'
import type { Array as Arr } from 'effect'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  keyByBatchScopedKey,
  storedBrown,
  storedTyra,
} from '../../testing/import-plan.test-helpers.ts'
import type * as RecordWithMatches from '../candidates/record-with-matches.ts'
import * as Difference from '../differences/difference.ts'
import * as RecordChoice from './record-choice.ts'
import * as Suggestion from './suggestion.ts'

/** Covers what a suggestion holds and which of its reasons need a decision. */

/** A record's matches: Dr. Brown by family name alone. */
const brownByName: Arr.NonEmptyReadonlyArray<ResourceMatch.Type> = [
  {
    resource: storedBrown,
    basis: MatchBasis.ByNameOnly({
      nameAgreement: HumanNameAgreement.FamilyOnly(),
    }),
  },
]

/** A record's matches: Tyra by her one identifier. */
const tyraByIdentifier: Arr.NonEmptyReadonlyArray<ResourceMatch.Type> = [
  {
    resource: storedTyra,
    basis: MatchBasis.ByIdentifier({
      recordsWithIdentifier: 1,
      nameAgreement: Option.none(),
      evidenceOfDifferentEntities: Option.none(),
      gradeOfPatientMatch: Option.none(),
    }),
  },
]

/** A record's matches with other records of the import: one by family name alone. */
const anotherIncomingByName: Arr.NonEmptyReadonlyArray<RecordWithMatches.MatchWithIncomingRecord> =
  [
    {
      incomingRecord: keyByBatchScopedKey('a.har/tyra'),
      basis: MatchBasis.ByNameOnly({ nameAgreement: HumanNameAgreement.FamilyOnly() }),
    },
  ]

/** A merge that changes nothing of the certain match. */
const noChanges = (): Omit<Parameters<typeof Suggestion.MatchCertain>[0], 'matches'> => ({
  differences: [],
  identifiersAdded: [],
})

describe('Suggestion.make', () => {
  it('should hold its choice, or none to leave the record undecided, beside its reason', () => {
    // Arrange / Act
    const suggestions = [
      Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch()),
      Suggestion.make(Option.none(), Suggestion.reasonForMatches(brownByName, noChanges)),
    ]

    // Assert
    expect(suggestions).toEqual([
      { choice: Option.some(RecordChoice.SaveAsNewRecord()), reason: Suggestion.NoMatch() },
      {
        choice: Option.none(),
        reason: Suggestion.reasonForMatches(brownByName, noChanges),
      },
    ])
  })
})

describe('Suggestion.isAskedOfReviewer', () => {
  it('should list a record under Needs a decision when it has matches and none certain, matches another record of the import, or names no patient', () => {
    // Arrange
    const reasons: readonly Suggestion.Reason[] = [
      Suggestion.reasonForMatches(brownByName, noChanges),
      Suggestion.reasonForMatches(tyraByIdentifier, noChanges),
      Suggestion.MatchesIncomingRecords({ matchesWithIncomingRecords: anotherIncomingByName }),
      Suggestion.NamesNoPatient(),
      Suggestion.NoMatch(),
    ]

    // Act
    const needsDecision = reasons.map((reason) => [
      reason._tag,
      Suggestion.isAskedOfReviewer(reason),
    ])

    // Assert
    expect(needsDecision).toEqual([
      ['MatchNotCertain', true],
      ['MatchCertain', false],
      ['MatchesIncomingRecords', true],
      ['NamesNoPatient', true],
      ['NoMatch', false],
    ])
  })
})

describe('Suggestion.blocksImportWithNoReviewer', () => {
  it('should block on a record with matches and none certain and on one that matches another record of the import, and on no other', () => {
    // Arrange
    const reasons: readonly Suggestion.Reason[] = [
      Suggestion.reasonForMatches(brownByName, noChanges),
      Suggestion.reasonForMatches(tyraByIdentifier, noChanges),
      Suggestion.MatchesIncomingRecords({ matchesWithIncomingRecords: anotherIncomingByName }),
      Suggestion.NamesNoPatient(),
      Suggestion.NoMatch(),
    ]

    // Act
    const blocks = reasons.map((reason) => [
      reason._tag,
      Suggestion.blocksImportWithNoReviewer(reason),
    ])

    // Assert
    expect(blocks).toEqual([
      ['MatchNotCertain', true],
      ['MatchCertain', false],
      ['MatchesIncomingRecords', true],
      ['NamesNoPatient', false],
      ['NoMatch', false],
    ])
  })
})

describe('Suggestion.matchesOf and matchesWithIncomingRecordsOf', () => {
  it('should read the server records apart from the import’s own, each off the reason that holds them', () => {
    // Arrange
    const reasons = [
      Suggestion.reasonForMatches(brownByName, noChanges),
      Suggestion.MatchesIncomingRecords({ matchesWithIncomingRecords: anotherIncomingByName }),
      Suggestion.NoMatch(),
    ]

    // Act
    const matches = reasons.map((reason) => [
      Suggestion.matchesOf(reason),
      Suggestion.matchesWithIncomingRecordsOf(reason),
    ])

    // Assert
    expect(matches).toEqual([
      [brownByName, []],
      [[], anotherIncomingByName],
      [[], []],
    ])
  })
})

describe('Suggestion.reasonForMatches', () => {
  it('should give the reason the matches say: certain for one certain match, holding what the merge into it changes, else not certain', () => {
    // Arrange
    const changes = {
      differences: [Difference.FillsGap({ field: 'gender' })],
      identifiersAdded: [],
    }

    // Act
    const reasons = [
      Suggestion.reasonForMatches(tyraByIdentifier, (certainMatch) =>
        certainMatch === storedTyra ? changes : { differences: [], identifiersAdded: [] }
      ),
      Suggestion.reasonForMatches(brownByName, () => changes),
      Suggestion.reasonForMatches([...tyraByIdentifier, ...tyraByIdentifier], () => changes),
    ]

    // Assert
    expect(reasons).toEqual([
      { _tag: 'MatchCertain', matches: tyraByIdentifier, ...changes },
      { _tag: 'MatchNotCertain', matches: brownByName },
      { _tag: 'MatchNotCertain', matches: [...tyraByIdentifier, ...tyraByIdentifier] },
    ])
  })
})
