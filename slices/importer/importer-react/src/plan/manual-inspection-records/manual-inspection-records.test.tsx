import { cleanup, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { type RecordKey, RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import type { JSX } from 'react'
import type * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { manualInspectionRecordCardDomId } from '../manual-inspection-record-card-ids.ts'
import { renderInPlanContexts } from '../plan-contexts.test-helpers.tsx'
import {
  incomingRecordOf,
  needingDecision,
  newObservationOf,
  planOfEntries,
  probableMatch,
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
 * renders no card again; and a card's title opening its record's sheet.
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
    const review = reviewedPlanOf(plan)
    /** The list as its parent renders it, each time a new element with the same props. */
    const list = (): JSX.Element => <ManualInspectionRecords review={review} />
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

    renderInPlanContexts(<ManualInspectionRecords review={review} />)

    expect(
      [0, 1].map(
        (index) => document.getElementById(manualInspectionRecordCardDomId(index)) !== null
      )
    ).toEqual([false, true])
  })

  it('opens the sheet of its own record from a card’s title, and not while the write is in flight', async () => {
    // Arrange
    const tyra = incomingRecordOf(tyraWire(), 'Tyra')
    const review = reviewedPlanOf(
      planOfEntries([
        needingDecision(tyra, [probableMatch(storedOf({ ...tyraWire(), id: 's-1' }))]),
      ])
    )
    const openRecord = vi.fn<(key: RecordKey.Type) => void>()
    const clickTitle = async (writeInFlight: boolean): Promise<void> => {
      const { unmount } = renderInPlanContexts(<ManualInspectionRecords review={review} />, {
        openRecord,
        writeInFlight,
      })
      await userEvent.click(screen.getByRole('button', { name: /^Select a Patient record/u }))
      unmount()
    }

    // Act
    await clickTitle(true)
    const openedWhileWriting = openRecord.mock.calls.length
    await clickTitle(false)

    // Assert
    expect({ openedWhileWriting, opened: openRecord.mock.calls }).toEqual({
      openedWhileWriting: 0,
      opened: [[RecordKeyed.keyOf(tyra)]],
    })
  })
})
