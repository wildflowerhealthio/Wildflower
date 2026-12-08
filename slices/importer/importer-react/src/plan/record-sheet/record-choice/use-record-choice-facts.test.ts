import { describe, expect, it } from 'vite-plus/test'

import { asRead, resolvedOf } from '../record-sheet.test-helpers.ts'
import { recordChoiceFactsOf } from './use-record-choice-facts.ts'

/**
 * Covers what **On import** reads of a record beside its entry: how many
 * records reference it, how many existing records it could merge into, and
 * why it is suggested what it is.
 */

describe('recordChoiceFactsOf', () => {
  it('reads how many records reference the record, the existing records it could merge into, and why it is suggested what it is', () => {
    const review = asRead()
    const shownOf = (title: string): unknown => {
      const { referrers, possibleMerges, suggestionReason } = recordChoiceFactsOf(
        review,
        resolvedOf(review, title)
      )
      return { referrers, possibleMerges: possibleMerges.length, suggestionReason }
    }

    expect([shownOf('U0'), shownOf('Dr Bell')]).toEqual([
      {
        referrers: 1,
        possibleMerges: 2,
        suggestionReason: '2 possible matches · referenced by 1 record · same birthDate',
      },
      { referrers: 0, possibleMerges: 0, suggestionReason: 'New · no match' },
    ])
  })
})
