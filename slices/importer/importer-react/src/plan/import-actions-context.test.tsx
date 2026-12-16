// oxlint-disable import/max-dependencies -- the test renders the two lists of the plan page over the import's own values and counts their memoised rows and cards
import { cleanup, render, renderHook } from '@testing-library/react'
import { RequestedSettings } from '@wildflowerhealthio/importer-core/domain'
import { type Review, ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { NoContextException } from '@wildflowerhealthio/react-kitchen-sink'
import { createRef, type JSX } from 'react'
import type * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import type { ImportActions } from '../use-import-machine.ts'
import { AutomaticChoiceRecordRow } from './automatic-choice-records/automatic-choice-record-row/automatic-choice-record-row.tsx'
import { AutomaticChoiceRecords } from './automatic-choice-records/automatic-choice-records.tsx'
import { generatedBatchOf } from './generated-batch.test-helpers.ts'
import { useImportActions } from './import-actions-context.ts'
import { ManualInspectionRecordCard } from './manual-inspection-records/manual-inspection-record-card/manual-inspection-record-card.tsx'
import { ManualInspectionRecords } from './manual-inspection-records/manual-inspection-records.tsx'
import { useOpenRecordAction } from './open-record-action-context.ts'
import { importActionsOf, PlanContexts } from './plan-contexts.test-helpers.tsx'
import * as PlanPageMemo from './plan-page-memo.ts'
import { rendersOf } from './render-counts.test-helpers.ts'
import { useWriteInFlight } from './write-in-flight-context.ts'

/**
 * Covers why the import's actions reach the rows and cards through a
 * context: the screen rendering the review again under the same actions
 * renders no memoised row or card again, while new actions render every
 * one; and the hooks that read the plan page's three contexts throw outside
 * them.
 */

vi.mock('react', async (importOriginal) => {
  const { withCountedMemo } = await import('./render-counts.test-helpers.ts')
  return withCountedMemo(await importOriginal<typeof React>())
})

afterEach(cleanup)

/** The review of the generated batch of six prescriptions, as read. */
const review: Review = ReviewMachine.startReviewing(generatedBatchOf(6)).review

/** What the plan page makes of each record of {@link review}'s read. */
const planPageMemo = PlanPageMemo.emptyWithReadAt(review.readAt)

/** Every record of {@link review}'s resolution, titled once, as the plan page titles them. */
const referencedRecords = PlanPageMemo.referencedRecordsOf(planPageMemo, review.resolution)

/** The two lists of the plan page under `actions`, as the screen renders them, each time a new element with the same props. */
const listsUnder = (actions: ImportActions): JSX.Element => (
  <PlanContexts actions={actions}>
    <ManualInspectionRecords review={review} />
    <AutomaticChoiceRecords
      review={review}
      planPageMemo={planPageMemo}
      referencedRecords={referencedRecords}
      requestedSettings={RequestedSettings.empty}
      headingRef={createRef()}
    />
  </PlanContexts>
)

/** How many times every row and every card has rendered so far, together. */
const rowAndCardRenders = (): number =>
  rendersOf(AutomaticChoiceRecordRow) + rendersOf(ManualInspectionRecordCard)

describe('ImportActionsContext', () => {
  it('renders no row or card again when its parent renders it again with the same actions, and every one with new actions', () => {
    // Arrange
    const actions = importActionsOf()
    const { rerender } = render(listsUnder(actions))
    const shown = rowAndCardRenders()

    // Act — the parent renders again with the same actions, then with new ones
    rerender(listsUnder(actions))
    const afterSameActions = rowAndCardRenders()
    rerender(listsUnder(importActionsOf()))

    // Assert
    expect({
      shownSome: shown > 0,
      rendersAgainUnderSameActions: afterSameActions - shown,
      rendersAgainUnderNewActions: rowAndCardRenders() - afterSameActions,
    }).toEqual({
      shownSome: true,
      rendersAgainUnderSameActions: 0,
      rendersAgainUnderNewActions: shown,
    })
  })

  it('throws from useImportActions, useOpenRecordAction and useWriteInFlight outside their providers', () => {
    // Arrange — React reports the error it rethrows
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    try {
      // Act and assert
      expect(() => renderHook(useImportActions)).toThrow(NoContextException)
      expect(() => renderHook(useOpenRecordAction)).toThrow(NoContextException)
      expect(() => renderHook(useWriteInFlight)).toThrow(NoContextException)
    } finally {
      consoleError.mockRestore()
    }
  })
})
