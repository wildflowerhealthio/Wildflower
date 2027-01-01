import { cleanup, screen } from '@testing-library/react'
import { ImportPlan } from '@wildflowerhealthio/importer-core/domain'
import { type PlanResolution, PlanTotals } from '@wildflowerhealthio/importer-core/review'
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
  NEEDS_A_DECISION_HEADING,
  openLine,
  outsideSummaryCountsLine,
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

  it('counts every record a same-person question asks about as needing a decision, and the question as one open until its answer is confirmed', () => {
    const { asked, plan } = combinedPairOf()

    const shown = [asked, plan].map((planShown) => {
      const review = reviewedPlanOf(planShown)
      renderInPlanContexts(
        <SummaryCard
          totals={review.totals}
          batch={review}
          recordsToDecide={ImportPlan.keysToDecide(review.plan).length}
        />
      )
      const read = screen.getByText(NEEDS_A_DECISION_HEADING).parentElement?.textContent
      cleanup()
      return read
    })

    expect(shown).toEqual([
      `${NEEDS_A_DECISION_HEADING}2${openLine(1)}`,
      `${NEEDS_A_DECISION_HEADING}2`,
    ])
  })

  it('counts each record once: under Needs a decision alone when it is listed there, else under its label, and in the line under the counts when no count is its own', () => {
    const review = reviewedPlanOf(planOfEntries([newObservationOf(0)]))
    const labelled: Partial<Record<PlanResolution.Label, number>> = {
      Create: 3,
      Update: 2,
      DontAdd: 2,
      CombinedIntoNewRecord: 1,
      Open: 1,
    }
    const listedUnderNeedsDecision: Partial<Record<PlanResolution.Label, number>> = {
      Update: 1,
      DontAdd: 1,
      Open: 1,
    }
    const overall = PlanTotals.makeCounts(
      (label) => labelled[label] ?? 0,
      (label) => listedUnderNeedsDecision[label] ?? 0
    )

    renderInPlanContexts(
      <SummaryCard totals={PlanTotals.make(overall, [])} batch={review} recordsToDecide={0} />
    )

    expect({
      counts: screen.getAllByRole('term').map((term) => term.parentElement?.textContent),
      isOutsideCountsLineShown: screen.queryByText('1 not added, 1 combined') !== null,
    }).toEqual({
      counts: ['New3', 'Updated1', 'Linked0', `${NEEDS_A_DECISION_HEADING}3`],
      isOutsideCountsLineShown: true,
    })
  })

  it('shows no line under the counts when every record is in one of them', () => {
    const review = reviewedPlanOf(planOfEntries([newObservationOf(0)]))

    renderInPlanContexts(<SummaryCard totals={review.totals} batch={review} recordsToDecide={0} />)

    expect(outsideSummaryCountsLine(review.totals.overall)).toEqual(Option.none())
    expect(screen.queryByText(/not added|not needed|combined/u)).toBeNull()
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
