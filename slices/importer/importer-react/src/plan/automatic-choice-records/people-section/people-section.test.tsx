import { cleanup, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import type { PlanEntry } from '@wildflowerhealthio/importer-core/domain'
import { RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { stubNativeDialogPerTest } from '../../../native-dialog.test-helpers.ts'
import type { ImportActions } from '../../../use-import-machine.ts'
import { renderInPlanContexts } from '../../plan-contexts.test-helpers.tsx'
import {
  automaticChoiceSectionsOf,
  batchOf,
  planOfEntries,
  READ_AT,
  reviewedPlanOf,
  storedOf,
  tyraFrom,
  tyraMatchedByIdentifier,
  tyraWire,
} from '../../plan.test-helpers.ts'
import {
  CANCEL_LABEL,
  CHECK_COMBINED_RECORD_LABEL,
  COMBINE_RECORDS_LABEL,
  COMBINE_RECORDS_TITLE,
  combineWithAnotherLabel,
  sameAsExistingLine,
} from '../../wording/plan-text.ts'
import { PeopleSection } from './people-section.tsx'

const COMBINE_LABEL = combineWithAnotherLabel('Patient')

/** The people's section over the plan of `entries`, with the combination it delivers. */
const renderPeople = (
  entries: readonly PlanEntry.Type[]
): ReturnType<typeof vi.fn<ImportActions['combineIncomingRecords']>> => {
  const plan = planOfEntries(entries)
  const combineIncomingRecords = vi.fn<ImportActions['combineIncomingRecords']>(() =>
    Promise.resolve('Changed')
  )
  renderInPlanContexts(
    <PeopleSection
      rowsByResourceType={automaticChoiceSectionsOf(reviewedPlanOf(plan)).people}
      now={READ_AT}
      batch={batchOf(plan)}
      plan={plan}
    />,
    { actions: { combineIncomingRecords } }
  )
  return combineIncomingRecords
}

/** The rows' selects, in order. */
const selects = (): readonly HTMLSelectElement[] => screen.getAllByRole('combobox')

/** Whether each row, the ones folded as the same as existing ones shown last, offers to combine its record with another. */
const offersToCombine = async (): Promise<readonly boolean[]> => {
  await userEvent.click(screen.getByRole('button', { name: new RegExp(sameAsExistingLine(1)) }))
  return selects().map((select) => [...select.options].some(({ text }) => text === COMBINE_LABEL))
}

stubNativeDialogPerTest()

afterEach(cleanup)

describe('PeopleSection, combining from a row', () => {
  const fromA = tyraFrom('a.har')
  const fromB = tyraFrom('b.har', { gender: 'female' })

  it('opens the combine dialog with the row’s record ticked, focus on the next one to tick, and combines the two', async () => {
    const combineIncomingRecords = renderPeople([fromA, fromB])

    await userEvent.selectOptions(selects()[1] ?? document.body, COMBINE_LABEL)
    const dialog = screen.getByRole('dialog', { name: COMBINE_RECORDS_TITLE })
    const ticked = within(dialog)
      .getAllByRole<HTMLInputElement>('checkbox')
      .map((checkbox) => [checkbox.ariaLabel, checkbox.checked])
    const focused = document.activeElement?.getAttribute('aria-label')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Tyra Banks from a.har' }))
    await userEvent.click(within(dialog).getByRole('button', { name: CHECK_COMBINED_RECORD_LABEL }))
    await userEvent.click(within(dialog).getByRole('button', { name: COMBINE_RECORDS_LABEL }))

    expect({
      ticked,
      focused,
      combined: combineIncomingRecords.mock.calls.map(([{ terminal, otherConstituents }]) => ({
        terminal,
        otherConstituents,
      })),
    }).toEqual({
      ticked: [
        ['Tyra Banks from a.har', false],
        ['Tyra Banks from b.har', true],
      ],
      focused: 'Tyra Banks from a.har',
      combined: [
        { terminal: RecordKeyed.keyOf(fromA), otherConstituents: [RecordKeyed.keyOf(fromB)] },
      ],
    })
  })

  it('puts focus back on the row’s select on Cancel, and opens with the other row’s record alone next time', async () => {
    renderPeople([fromA, fromB])
    const [first = document.body, second = document.body] = selects()

    await userEvent.selectOptions(first, COMBINE_LABEL)
    await userEvent.click(screen.getByRole('button', { name: CANCEL_LABEL }))
    const focusedAfterCancel = document.activeElement === first
    await userEvent.selectOptions(second, COMBINE_LABEL)

    expect({
      focusedAfterCancel,
      ticked: screen
        .getAllByRole<HTMLInputElement>('checkbox')
        .filter(({ checked }) => checked)
        .map((checkbox) => checkbox.getAttribute('aria-label')),
    }).toEqual({ focusedAfterCancel: true, ticked: ['Tyra Banks from b.har'] })
  })

  it('offers it only on a record that can be combined, and only while there is another', async () => {
    const onServer = tyraMatchedByIdentifier('d.har', storedOf({ ...tyraWire(), id: 's-1' }))

    renderPeople([fromA, fromB, onServer])
    const withTwo = await offersToCombine()
    cleanup()
    renderPeople([fromA, onServer])

    expect({ withTwo, withOne: await offersToCombine() }).toEqual({
      withTwo: [true, true, false],
      withOne: [false, false],
    })
  })
})
