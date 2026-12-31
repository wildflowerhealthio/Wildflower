import { cleanup, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { RecordChoice, type RecordKey, RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import { Option } from 'effect'
import type { JSX } from 'react'
import type * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import type { ImportActions } from '../../use-import-machine.ts'
import { manualInspectionRecordCardDomId } from '../manual-inspection-record-card-ids.ts'
import { renderInPlanContexts } from '../plan-contexts.test-helpers.tsx'
import {
  incomingRecordOf,
  KEPT_CHOICES,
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

  describe('with one record that needs a decision merged into another', () => {
    /** The card of the Tyra that the file `fileName` brings. */
    const cardOf = (fileName: string): HTMLElement =>
      screen.getByRole('region', {
        name: `Select a Patient record for Tyra Banks from ${fileName}`,
      })

    /** The labels of the options a card has selected, and whether it says nothing is selected. */
    const selectionOf = (card: HTMLElement): object => ({
      selected: within(card)
        .getAllByRole<HTMLInputElement>('radio')
        .filter((radio) => radio.checked)
        .map((radio) => radio.closest('label')?.textContent),
      saysNotSelected: card.textContent.includes('Not selected'),
    })

    it('says on the merged record’s card where it goes, for each choice its kept record can have, and asks only at the kept record', () => {
      const cards = KEPT_CHOICES.map(([, keptChoice]) => {
        const { plan } = combinedPairOf(keptChoice, { combinedNeedsDecision: true })
        renderInPlanContexts(<ManualInspectionRecords review={reviewedPlanOf(plan)} />)
        const merged = cardOf('b.har')
        const read = {
          whereItGoes: within(merged).getByText(/^Combined into/u).firstChild?.textContent,
          merged: selectionOf(merged),
          keptSaysNotSelected: cardOf('a.har').textContent.includes('Not selected'),
        }
        cleanup()
        return read
      })

      const combinedIntoKept = {
        selected: ['Combine into this imported record'],
        saysNotSelected: false,
      }
      expect(cards).toEqual([
        {
          whereItGoes:
            'Combined into Tyra Banks from a.har, which is saved as new. Choose another option to take this record out of the combination.',
          merged: combinedIntoKept,
          keptSaysNotSelected: false,
        },
        {
          whereItGoes:
            'Combined into Tyra Banks from a.har, which goes into the existing record Tyra Banks. Choose another option to take this record out of the combination.',
          merged: combinedIntoKept,
          keptSaysNotSelected: false,
        },
        {
          whereItGoes:
            'Combined into Tyra Banks from a.har, which is not added. Choose another option to take this record out of the combination.',
          merged: combinedIntoKept,
          keptSaysNotSelected: false,
        },
        {
          whereItGoes:
            'Combined into Tyra Banks from a.har, which needs a decision. Choose another option to take this record out of the combination.',
          merged: combinedIntoKept,
          keptSaysNotSelected: true,
        },
      ])
    })

    it('offers no link to change the merge on either card, the kept record’s listing the record combined into it, and offers to merge Patient records over the cards', () => {
      const { plan } = combinedPairOf(Option.none(), { combinedNeedsDecision: true })
      const twoApart = planOfEntries(
        ['a.har', 'b.har'].map((fileName) =>
          needingDecision(incomingRecordOf(tyraWire(), 'Tyra Banks', fileName), [
            probableMatch(STORED_TYRA),
          ])
        )
      )
      /** The links of a card, in the order it shows them: every button but its title's. */
      const linksOf = (card: HTMLElement): readonly (string | null)[] =>
        within(card)
          .getAllByRole('button')
          .slice(1)
          .map((link) => link.textContent)

      renderInPlanContexts(<ManualInspectionRecords review={reviewedPlanOf(plan)} />)
      const merged = {
        mergedCardLinks: linksOf(cardOf('b.har')),
        keptCardLinks: linksOf(cardOf('a.har')),
        combinedIntoKept: within(cardOf('a.har')).getByText('Combined into this record')
          .nextElementSibling?.textContent,
        // One record of the two can still be combined, so there is nothing to combine it with.
        offersToMerge: screen.queryByRole('button', { name: 'Combine Patient records…' }) !== null,
      }
      cleanup()
      renderInPlanContexts(<ManualInspectionRecords review={reviewedPlanOf(twoApart)} />)

      expect({
        merged,
        offersToMergeTwoApart:
          screen.queryByRole('button', { name: 'Combine Patient records…' }) !== null,
      }).toEqual({
        merged: {
          mergedCardLinks: ['Choose another existing record…'],
          keptCardLinks: ['Choose another existing record…'],
          combinedIntoKept: 'Tyra Banks from b.har',
          offersToMerge: false,
        },
        offersToMergeTwoApart: true,
      })
    })

    it('undoes the merge by any other option of the merged record’s card', async () => {
      const { merged, plan } = combinedPairOf(Option.none(), { combinedNeedsDecision: true })
      const makeChoice = vi.fn<ImportActions['makeChoice']>(() => Promise.resolve('Changed'))
      renderInPlanContexts(<ManualInspectionRecords review={reviewedPlanOf(plan)} />, {
        actions: { makeChoice },
      })

      await userEvent.click(
        within(cardOf('b.har')).getByRole('radio', { name: /Save as a new record/u })
      )

      expect(makeChoice.mock.calls).toEqual([
        [[RecordKeyed.keyOf(merged)], RecordChoice.SaveAsNewRecord()],
      ])
    })
  })
})
