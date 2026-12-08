import { cleanup } from '@testing-library/react'
import { defaultFormatSettings } from '@wildflowerhealthio/importer-core/formats'
import { reviewOf } from '@wildflowerhealthio/importer-core/review'
import type { JSX } from 'react'
import type * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { manualInspectionRecordCardDomId } from '../manual-inspection-record-card-ids.ts'
import { renderInPlanContexts } from '../plan-contexts.test-helpers.tsx'
import {
  batchCopiesOf,
  incomingRecordOf,
  needingDecision,
  newObservationOf,
  planOfEntries,
  probableMatch,
  READ_AT,
  reviewedPlanOf,
  storedOf,
  tyraWire,
} from '../plan.test-helpers.ts'
import { rendersOf } from '../render-counts.test-helpers.ts'
import { ManualInspectionRecordCard } from './manual-inspection-record-card/manual-inspection-record-card.tsx'
import { ManualInspectionRecords } from './manual-inspection-records.tsx'

/**
 * Covers `ManualInspectionRecords` handing its cards nothing new when nothing
 * changed: rendered again with the same review, under the same actions, it
 * renders no card again.
 */

vi.mock('react', async (importOriginal) => {
  const { withCountedMemo } = await import('../render-counts.test-helpers.ts')
  return withCountedMemo(await importOriginal<typeof React>())
})

afterEach(cleanup)

describe('ManualInspectionRecords', () => {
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
    /** The list as its parent renders it, each time a new element with the same props. */
    const list = (): JSX.Element => (
      <ManualInspectionRecords review={review} importInFlight={false} />
    )
    const { rerender } = renderInPlanContexts(list())
    const before = rendersOf(ManualInspectionRecordCard)

    // Act
    rerender(list())

    // Assert
    expect({
      cardsShown: before,
      rendersAgain: rendersOf(ManualInspectionRecordCard) - before,
    }).toEqual({
      cardsShown: 1,
      rendersAgain: 0,
    })
  })

  it('lists a card for each record that needs a decision, under the DOM id of its place in the plan', () => {
    const tyra = needingDecision(incomingRecordOf(tyraWire(), 'Tyra'), [
      probableMatch(storedOf({ ...tyraWire(), id: 's-1' })),
    ])
    const review = reviewedPlanOf(planOfEntries([newObservationOf(0), tyra]))

    renderInPlanContexts(<ManualInspectionRecords review={review} importInFlight={false} />)

    expect(
      [0, 1].map(
        (index) => document.getElementById(manualInspectionRecordCardDomId(index)) !== null
      )
    ).toEqual([false, true])
  })
})
