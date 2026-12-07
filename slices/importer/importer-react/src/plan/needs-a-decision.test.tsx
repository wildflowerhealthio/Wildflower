import { cleanup, render } from '@testing-library/react'
import { defaultFormatSettings } from '@wildflowerhealthio/importer-core/formats'
import { reviewOf } from '@wildflowerhealthio/importer-core/review'
import type { JSX } from 'react'
import type * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import type { ImportActions } from '../use-import-machine.ts'
import { DecisionCard } from './decision-card.tsx'
import { NeedsADecision } from './needs-a-decision.tsx'
import {
  batchCopiesOf,
  incomingRecordOf,
  needingDecision,
  planOfEntries,
  probableMatch,
  READ_AT,
  storedOf,
  tyraWire,
} from './plan.test-helpers.ts'
import { rendersOf } from './render-counts.test-helpers.ts'

/**
 * Covers `NeedsADecision` handing its cards the import's actions as they
 * are: rendered again with the same review and actions, it renders no card
 * again.
 */

vi.mock('react', async (importOriginal) => {
  const { withCountedMemo } = await import('./render-counts.test-helpers.ts')
  return withCountedMemo(await importOriginal<typeof React>())
})

afterEach(cleanup)

describe('NeedsADecision', () => {
  it('renders no card again when it is rendered again with the same review and actions', () => {
    // Arrange — Tyra needs a decision between two stored Tyras
    const tyra = incomingRecordOf(tyraWire({ gender: 'female' }), 'Patient/pat-7')
    const plan = planOfEntries([
      needingDecision(tyra, [
        probableMatch(storedOf({ ...tyraWire(), id: 's-1' })),
        probableMatch(storedOf({ ...tyraWire(), id: 's-2' })),
      ]),
    ])
    const review = reviewOf({
      batchCopies: batchCopiesOf(plan),
      settings: defaultFormatSettings,
      readAt: READ_AT,
      plan,
    })
    const makeChoice = vi.fn<ImportActions['makeChoice']>()
    const pickExistingRecord = vi.fn<ImportActions['pickExistingRecord']>()
    /** The list as its parent renders it, each time a new element with the same props. */
    const list = (): JSX.Element => (
      <NeedsADecision
        review={review}
        importInFlight={false}
        makeChoice={makeChoice}
        pickExistingRecord={pickExistingRecord}
      />
    )
    const { rerender } = render(list())
    const before = rendersOf(DecisionCard)

    // Act
    rerender(list())

    // Assert
    expect({ cardsShown: before, rendersAgain: rendersOf(DecisionCard) - before }).toEqual({
      cardsShown: 1,
      rendersAgain: 0,
    })
  })
})
