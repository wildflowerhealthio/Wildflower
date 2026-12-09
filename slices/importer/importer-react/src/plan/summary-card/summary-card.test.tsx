import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vite-plus/test'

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
import {
  IMPORT_PLAN_KICKER,
  IMPORTING_PLAN_KICKER,
  openLine,
  summaryTitle,
} from '../wording/plan-text.ts'
import { SummaryCard } from './summary-card.tsx'

afterEach(cleanup)

describe('SummaryCard', () => {
  it('titles the plan by its records and files, and says how many are open only while one is', () => {
    const tyra = needingDecision(incomingRecordOf(tyraWire(), 'Tyra'), [
      probableMatch(storedOf({ ...tyraWire(), id: 's-1' })),
    ])
    const withOpen = reviewedPlanOf(planOfEntries([newObservationOf(0), tyra]))
    const withNoneOpen = reviewedPlanOf(planOfEntries([newObservationOf(0)]))

    const shown = [withOpen, withNoneOpen].map(({ totals, batchCopies }) => {
      render(<SummaryCard totals={totals} batchCopies={batchCopies} writeInFlight={false} />)
      const read = {
        title: screen.getByRole('heading').textContent,
        open: screen.queryByText(openLine(1)) !== null,
      }
      cleanup()
      return read
    })

    expect(shown).toEqual([
      { title: summaryTitle(2, 1), open: true },
      { title: summaryTitle(1, 1), open: false },
    ])
  })

  it('says the plan is not imported yet, and importing while its write is in flight', () => {
    const { totals, batchCopies } = reviewedPlanOf(planOfEntries([newObservationOf(0)]))

    const kickers = [false, true].map((writeInFlight) => {
      const { container } = render(
        <SummaryCard totals={totals} batchCopies={batchCopies} writeInFlight={writeInFlight} />
      )
      const said = [IMPORT_PLAN_KICKER, IMPORTING_PLAN_KICKER].filter((kicker) =>
        container.textContent.includes(kicker)
      )
      cleanup()
      return said
    })

    expect(kickers).toEqual([[IMPORT_PLAN_KICKER], [IMPORTING_PLAN_KICKER]])
  })
})
