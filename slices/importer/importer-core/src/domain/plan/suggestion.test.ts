import { MatchBasis, type ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import type { Array as Arr } from 'effect'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { storedBrown, storedTyra } from '../../testing/import-plan.test-helpers.ts'
import * as RecordChoice from './record-choice.ts'
import * as Suggestion from './suggestion.ts'

/** Covers what a suggestion holds and which of its reasons need a decision. */

/** A record's matches: Dr. Brown by family name alone. */
const brownByName: Arr.NonEmptyReadonlyArray<ResourceMatch.Type> = [
  { resource: storedBrown, basis: MatchBasis.ByNameOnly({ nameAgreement: 'family only' }) },
]

/** A record's matches: Tyra by her one identifier. */
const tyraByIdentifier: Arr.NonEmptyReadonlyArray<ResourceMatch.Type> = [
  {
    resource: storedTyra,
    basis: MatchBasis.ByIdentifier({
      recordsWithIdentifier: 1,
      nameAgreement: Option.none(),
      toldApartBy: Option.none(),
    }),
  },
]

describe('Suggestion.make', () => {
  it('should hold its choice, or none to leave the record undecided, beside its reason', () => {
    // Arrange / Act
    const suggestions = [
      Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch()),
      Suggestion.make(Option.none(), Suggestion.MatchNotCertain({ matches: brownByName })),
    ]

    // Assert
    expect(suggestions).toEqual([
      { choice: Option.some(RecordChoice.SaveAsNewRecord()), reason: Suggestion.NoMatch() },
      {
        choice: Option.none(),
        reason: Suggestion.MatchNotCertain({ matches: brownByName }),
      },
    ])
  })
})

describe('Suggestion.isAskedOfReviewer', () => {
  it('should list a record under Needs a decision when it has matches and none certain, or it names no patient', () => {
    // Arrange
    const reasons: readonly Suggestion.Reason[] = [
      Suggestion.MatchNotCertain({ matches: brownByName }),
      Suggestion.MatchCertain({ matches: tyraByIdentifier, differences: [], identifiersAdded: [] }),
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
      ['NamesNoPatient', true],
      ['NoMatch', false],
    ])
  })
})
