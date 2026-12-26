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
      Suggestion.make(Option.none(), Suggestion.MatchNotCertain()),
    ]

    // Assert
    expect(suggestions).toEqual([
      { choice: Option.some(RecordChoice.SaveAsNewRecord()), reason: Suggestion.NoMatch() },
      { choice: Option.none(), reason: Suggestion.MatchNotCertain() },
    ])
  })
})

describe('Suggestion.isAskedOfReviewer', () => {
  it('should list a record under Needs a decision when it has matches and none certain, or it names no patient', () => {
    // Arrange
    const reasons: readonly Suggestion.Reason[] = [
      Suggestion.MatchNotCertain(),
      Suggestion.MatchCertain({ differences: [], identifiersAdded: [] }),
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
