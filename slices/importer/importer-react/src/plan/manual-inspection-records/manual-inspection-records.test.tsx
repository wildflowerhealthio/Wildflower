import { cleanup, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import {
  ImportPlan,
  IncomingResource,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import { HashSet, Option } from 'effect'
import type { JSX } from 'react'
import type * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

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
import { recordDomId } from '../record-dom-id.ts'
import { rendersOf } from '../render-counts.test-helpers.ts'
import { MERGE_INTO_IMPORTED_LABEL } from '../wording/plan-text.ts'
import { ManualInspectionRecordCard } from './manual-inspection-record-card/manual-inspection-record-card.tsx'
import { ManualInspectionRecords } from './manual-inspection-records.tsx'

/**
 * Covers `ManualInspectionRecords` handing its cards nothing new when nothing
 * changed: rendered again with the same review, under the same actions, it
 * renders no card again; a card's title opening its
 * record's sheet; and what two cards say when one's record is merged into the
 * other's.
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

  it('lists a card for each record that needs a decision, under its record’s DOM id', () => {
    const tyra = needingDecision(incomingRecordOf(tyraWire(), 'Tyra'), [
      probableMatch(storedOf({ ...tyraWire(), id: 's-1' })),
    ])
    const observation = newObservationOf(0)
    const review = reviewedPlanOf(planOfEntries([observation, tyra]))

    renderInPlanContexts(<ManualInspectionRecords review={review} />)

    expect(
      [observation, tyra].map(
        (entry) => document.getElementById(recordDomId(RecordKeyed.keyOf(entry))) !== null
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

  describe('with one of its records merged into another', () => {
    /** Tyra from the lab and from the pharmacy, each asked about for one stored Tyra. */
    const stored = storedOf({ ...tyraWire(), id: 's-1' })
    const lab = needingDecision(
      incomingRecordOf(tyraWire({ gender: 'female' }), 'Lab', 'lab.pdf'),
      [probableMatch(stored)]
    )
    const pharmacy = needingDecision(
      incomingRecordOf(
        tyraWire({ telecom: [{ system: 'phone', value: '555-0100' }] }),
        'Pharmacy',
        'pharmacy.har'
      ),
      [probableMatch(stored)]
    )
    const labKey = RecordKeyed.keyOf(lab)
    const pharmacyKey = RecordKeyed.keyOf(pharmacy)

    /** The pharmacy's merged into the lab's, which is saved as new. */
    const pharmacyIntoLab = (): ImportPlan.Type =>
      ImportPlan.choose(
        ImportPlan.choose(planOfEntries([lab, pharmacy]), [labKey], RecordChoice.SaveAsNewRecord()),
        [pharmacyKey],
        RecordChoice.MergeIntoIncomingRecord({
          into: labKey,
          fieldsTaken: HashSet.make('telecom'),
        })
      )

    /** The card of the record from `fileName`. */
    const cardFrom = (fileName: string): HTMLElement =>
      screen.getByRole('region', {
        name: `Select a Patient record for Tyra Banks from ${fileName}`,
      })

    it('offers the imported record on the merged one’s card, selected, with its file, and lists the merged one on the other’s, a link to its card', async () => {
      // Arrange
      const scrollIntoView = vi.fn()
      Element.prototype.scrollIntoView = scrollIntoView
      renderInPlanContexts(<ManualInspectionRecords review={reviewedPlanOf(pharmacyIntoLab())} />)

      // Assert
      const merged = cardFrom('pharmacy.har')
      expect(
        within(merged).getByRole<HTMLInputElement>('radio', { name: MERGE_INTO_IMPORTED_LABEL })
          .checked
      ).toBe(true)
      expect(within(merged).getByText('lab.pdf')).toBeDefined()
      expect(
        within(merged).getByRole<HTMLInputElement>('checkbox', {
          name: 'Update with details from pharmacy.har',
        }).checked
      ).toBe(true)
      const mergedInto = cardFrom('lab.pdf')
      expect(within(mergedInto).getByText('Merged into this record')).toBeDefined()

      // Act
      await userEvent.click(
        within(mergedInto).getByRole('button', { name: 'Tyra Banks from pharmacy.har' })
      )

      // Assert
      expect(scrollIntoView.mock.contexts).toEqual([merged])
      expect(merged.contains(document.activeElement)).toBe(true)
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    })

    it('shows an edit made while nothing is decided as what saving it as new would write, which keeps it', () => {
      // Arrange — the lab's not added, then the pharmacy's edited to another phone number
      const plan = ImportPlan.setEdit(
        ImportPlan.choose(pharmacyIntoLab(), [labKey], RecordChoice.DontAdd()),
        pharmacyKey,
        Option.some(
          IncomingResource.resourceOf(
            incomingRecordOf(
              tyraWire({ telecom: [{ system: 'phone', value: '555-0999' }] }),
              'Pharmacy',
              'pharmacy.har'
            )
          )
        )
      )

      // Act
      renderInPlanContexts(<ManualInspectionRecords review={reviewedPlanOf(plan)} />)

      // Assert
      expect(cardFrom('pharmacy.har').textContent).toContain('555-0999')
      expect(
        RecordReviewed.isEdited(
          Option.getOrThrow(
            ImportPlan.get(
              ImportPlan.choose(plan, [pharmacyKey], RecordChoice.SaveAsNewRecord()),
              pharmacyKey
            )
          )
        )
      ).toBe(true)
    })

    it('names each file of an imported record a third could merge into apart, in its option', () => {
      // Arrange
      const clinic = needingDecision(incomingRecordOf(tyraWire(), 'Clinic', 'clinic.har'), [
        probableMatch(stored),
      ])
      const pharmacyMerged = pharmacyIntoLab()
      const plan = ImportPlan.choose(
        planOfEntries([...pharmacyMerged.entries, clinic]),
        [RecordKeyed.keyOf(clinic)],
        RecordChoice.MergeIntoIncomingRecord({ into: labKey, fieldsTaken: HashSet.empty() })
      )

      // Act
      renderInPlanContexts(<ManualInspectionRecords review={reviewedPlanOf(plan)} />)

      // Assert
      const card = cardFrom('clinic.har')
      const chips = ['lab.pdf', 'pharmacy.har'].map((file) => within(card).getByText(file))
      expect(chips.map(({ tagName }) => tagName)).toEqual(['CODE', 'CODE'])
      expect(chips[0]?.parentElement?.textContent).toBe('lab.pdf and pharmacy.har')
    })

    it('offers the server record the other went into first, saying so and nothing selected, and says on the other’s card that one needs a decision', () => {
      // Arrange
      const plan = ImportPlan.choose(
        pharmacyIntoLab(),
        [labKey],
        RecordChoice.MergeIntoExistingRecord({ existing: stored, fieldsTaken: HashSet.empty() })
      )

      // Act
      renderInPlanContexts(<ManualInspectionRecords review={reviewedPlanOf(plan)} />)

      // Assert
      const merged = cardFrom('pharmacy.har')
      expect(
        within(merged)
          .getAllByRole<HTMLInputElement>('radio')
          .map((radio) => radio.checked)
      ).toEqual([false, false, false])
      expect(
        within(merged).getByText(
          /^Not selected · was merged into Tyra Banks, which is no longer saved as new · /u
        )
      ).toBeDefined()
      expect(within(merged).getByText('Tyra Banks from lab.pdf was merged into this')).toBeDefined()
      expect(
        within(cardFrom('lab.pdf')).getByText(
          '1 record that was merged into this one needs a decision'
        )
      ).toBeDefined()
    })
  })
})
