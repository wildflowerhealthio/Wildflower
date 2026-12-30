import { cleanup, screen } from '@testing-library/react'
import { ImportPlan } from '@wildflowerhealthio/importer-core/domain'
import { Option } from 'effect'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import { renderInPlanContexts } from '../plan-contexts.test-helpers.tsx'
import {
  incomingRecordOf,
  combinedPairOf,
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

    const shown = [withOpen, withNoneOpen].map((review) => {
      renderInPlanContexts(
        <SummaryCard
          totals={review.totals}
          batch={review}
          recordsToDecide={ImportPlan.keysToDecide(review.plan).length}
        />
      )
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

  it('says one open for a record combined with a record that needs a decision, which the plan counts apart', () => {
    const review = reviewedPlanOf(combinedPairOf(Option.none()).plan)

    renderInPlanContexts(
      <SummaryCard
        totals={review.totals}
        batch={review}
        recordsToDecide={ImportPlan.keysToDecide(review.plan).length}
      />
    )

    expect({
      openRecords: review.totals.overall.byLabel.Open,
      combinedWithUndecided: review.totals.overall.byLabel.CombinedIntoUndecidedRecord,
      saysOneOpen: screen.queryByText(openLine(1)) !== null,
    }).toEqual({ openRecords: 1, combinedWithUndecided: 1, saysOneOpen: true })
  })

  it('says aloud that the plan is not imported yet, and importing while its write is in flight', () => {
    const review = reviewedPlanOf(planOfEntries([newObservationOf(0)]))

    const kickers = [false, true].map((writeInFlight) => {
      renderInPlanContexts(
        <SummaryCard totals={review.totals} batch={review} recordsToDecide={0} />,
        { writeInFlight }
      )
      const kicker = screen.getByText(writeInFlight ? IMPORTING_PLAN_KICKER : IMPORT_PLAN_KICKER)
      const live = kicker.getAttribute('aria-live')
      cleanup()
      return live
    })

    expect(kickers).toEqual(['polite', 'polite'])
  })
})
