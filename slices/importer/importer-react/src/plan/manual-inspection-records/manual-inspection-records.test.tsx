import { cleanup, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import type { ImportPlan } from '@wildflowerhealthio/importer-core/domain'
import { type RecordKey, RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import type { JSX } from 'react'
import type * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { manualInspectionRecordCardDomId } from '../manual-inspection-record-card-ids.ts'
import { renderInPlanContexts } from '../plan-contexts.test-helpers.tsx'
import {
  incomingRecordOf,
  combinedPairOf,
  needingDecision,
  STORED_TYRA,
  newObservationOf,
  planOfEntries,
  probableMatch,
  reviewedPlanOf,
  storedOf,
  tyraWire,
} from '../plan.test-helpers.ts'
import { rendersOf } from '../render-counts.test-helpers.ts'
import { NEEDS_A_DECISION_HEADING, NEEDS_A_DECISION_LINE } from '../wording/plan-text.ts'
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

  it('asks a same-person question before the records’ cards, and shows the section when there are only questions, without saying why records are asked about', () => {
    /** The section's cards, in order, and whether it says why records are asked about. */
    const shownOf = (plan: ImportPlan.Type): object => {
      renderInPlanContexts(<ManualInspectionRecords review={reviewedPlanOf(plan)} />)
      const section = screen.getByRole('region', { name: NEEDS_A_DECISION_HEADING })
      const read = {
        cards: within(section)
          .getAllByRole('heading', { level: 3 })
          .map((heading) => heading.textContent),
        saysWhy: screen.queryByText(NEEDS_A_DECISION_LINE) !== null,
      }
      cleanup()
      return read
    }
    const { asked } = combinedPairOf()
    const nadia = needingDecision(
      incomingRecordOf(tyraWire({ name: [{ family: 'Okoro', given: ['Nadia'] }] }), 'Nadia Okoro'),
      [probableMatch(STORED_TYRA)]
    )
    const withRecord: ImportPlan.Type = {
      ...planOfEntries([nadia, ...asked.entries]),
      samePersonQuestions: asked.samePersonQuestions,
    }

    expect([shownOf(asked), shownOf(withRecord)]).toEqual([
      { cards: ['Are these the same person?'], saysWhy: false },
      {
        cards: ['Are these the same person?', 'Select a Patient record for Nadia Okoro from a.har'],
        saysWhy: true,
      },
    ])
  })
})
