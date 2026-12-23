import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as RecordChoice from './record-choice.ts'
import * as Suggestion from './suggestion.ts'

/** Covers what a suggestion holds and which of its reasons need a decision. */

describe('Suggestion.make', () => {
  it('should hold its choice, or none to leave the record undecided, beside its reason', () => {
    // Arrange / Act
    const suggestions = [
      Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch()),
      Suggestion.make(Option.none(), Suggestion.SeveralIdentityMatches()),
    ]

    // Assert
    expect(suggestions).toEqual([
      { choice: Option.some(RecordChoice.SaveAsNewRecord()), reason: Suggestion.NoMatch() },
      { choice: Option.none(), reason: Suggestion.SeveralIdentityMatches() },
    ])
  })
})

describe('Suggestion.isAskedOfReviewer', () => {
  it('should list a record under Needs a decision when several server records are it, one is it but about another person, it names no patient or a fuzzy match is referenced', () => {
    // Arrange
    const reasons: readonly Suggestion.Reason[] = [
      Suggestion.SeveralIdentityMatches(),
      Suggestion.IdentityMatchOfAnotherPerson(),
      Suggestion.OneIdentityMatch({ differences: [], identifiersAdded: [] }),
      Suggestion.NamesNoPatient(),
      Suggestion.NoMatch(),
      Suggestion.NameMatchReferenced(),
      Suggestion.NameMatchNotReferenced(),
    ]

    // Act
    const needsDecision = reasons.map((reason) => [
      reason._tag,
      Suggestion.isAskedOfReviewer(reason),
    ])

    // Assert
    expect(needsDecision).toEqual([
      ['SeveralIdentityMatches', true],
      ['IdentityMatchOfAnotherPerson', true],
      ['OneIdentityMatch', false],
      ['NamesNoPatient', true],
      ['NoMatch', false],
      ['NameMatchReferenced', true],
      ['NameMatchNotReferenced', false],
    ])
  })
})
