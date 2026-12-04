import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import { RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import { defaultFormatSettings } from '@wildflowerhealthio/importer-core/formats'
import { type Review, ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import { type JSX, StrictMode, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { ImportActions } from '../use-import-machine.ts'
import { DecidedAutomatically } from './decided-automatically.tsx'
import { generatedBatchOf } from './generated-batch.test-helpers.ts'
import { NeedsADecision } from './needs-a-decision.tsx'

/**
 * Covers the existing-record picker a list holds for its rows: once its row
 * leaves the page while it is open, by a pick that folds the row away or
 * sorts it below its group's shown page, or a read again that drops the
 * record, it does not open again when the row comes back. Under StrictMode, whose effects run twice on mount, an
 * opened picker stays open.
 */

vi.mock('@wildflowerhealthio/fhir-r4-react', async (importOriginal) => {
  const actual = await importOriginal<typeof FhirR4React>()
  return { ...actual, useRunAuthed: (): RunSmart => () => new Promise<never>(() => {}) }
})

const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close')

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(): void {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function closeDialog(): void {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  cleanup()
  for (const [key, descriptor] of [
    ['showModal', originalShowModal],
    ['close', originalClose],
  ] as const) {
    if (descriptor === undefined) Reflect.deleteProperty(HTMLDialogElement.prototype, key)
    else Object.defineProperty(HTMLDialogElement.prototype, key, descriptor)
  }
})

/** `review` after `event`, as the Review machine gives it. */
const afterEvent = (review: Review, event: ReviewMachine.Event): Review => {
  const outcome = ReviewMachine.apply({ state: { review, choicesNotKept: [] }, event })
  return outcome._tag === 'Continues' ? outcome.destination.review : review
}

/** `review` after a read again lands as the generated batch with the copies titled one of `leftOut` dropped. */
const afterReadAgain = (review: Review, leftOut: readonly string[]): Review =>
  ReviewMachine.applyReadAgainFinished({
    state: { review, choicesNotKept: [] },
    plannedBatch: generatedBatchOf(6, '', leftOut),
  }).review

/** The two lists of the plan page, under StrictMode as in development, over a review they hold, whose actions step it, and a way to step it from outside. */
const renderPage = (initial: Review): ((step: (review: Review) => Review) => void) => {
  let stepFromOutside: (step: (review: Review) => Review) => void = () => {}
  const Page = (): JSX.Element => {
    const [review, setReview] = useState(initial)
    stepFromOutside = setReview
    const [actions] = useState((): ImportActions => ({
      pickFiles: vi.fn(),
      changeSettings: vi.fn(),
      askToReadAgain: vi.fn(),
      askToImport: vi.fn(),
      startOver: vi.fn(),
      makeChoice: (keys, choice) => {
        setReview((current) =>
          afterEvent(current, ReviewMachine.Event.ChoiceMade({ keys: [...keys], choice }))
        )
      },
      resetChoices: (keys) => {
        setReview((current) =>
          afterEvent(current, ReviewMachine.Event.ChoicesReset({ keys: [...keys] }))
        )
      },
      pickExistingRecord: (key, existing) => {
        setReview((current) =>
          afterEvent(current, ReviewMachine.Event.ExistingRecordPicked({ key, existing }))
        )
      },
    }))
    return (
      <div>
        <NeedsADecision
          review={review}
          importing={false}
          makeChoice={actions.makeChoice}
          pickExistingRecord={actions.pickExistingRecord}
        />
        <DecidedAutomatically
          review={review}
          importing={false}
          settings={defaultFormatSettings}
          actions={actions}
        />
      </div>
    )
  }
  render(
    <StrictMode>
      <QueryClientProvider client={new QueryClient()}>
        <Page />
      </QueryClientProvider>
    </StrictMode>
  )
  return (step) => {
    act(() => {
      stepFromOutside(step)
    })
  }
}

/** The row whose select is named "On import: `title`". */
const rowOf = (title: string): HTMLElement =>
  Option.getOrThrow(
    Option.fromNullable(screen.getByLabelText(`On import: ${title}`).closest<HTMLElement>('li'))
  )

describe('the existing-record picker a list holds', () => {
  it('does not open again when the row a pick folded away is unfolded', async () => {
    // Arrange — Dr Ames, the same as his stored record, set to Don't add, so he is listed
    const asRead = ReviewMachine.startReviewing(generatedBatchOf(6)).review
    const ames = Option.getOrThrow(
      Option.fromNullable(asRead.plan.entries.find(({ record }) => record.title === 'Dr Ames'))
    ).record.key
    renderPage(
      afterEvent(
        asRead,
        ReviewMachine.Event.ChoiceMade({ keys: [ames], choice: RecordChoice.DontAdd() })
      )
    )
    await userEvent.click(
      within(rowOf('Ann Ames')).getByRole('button', { name: 'Choose another existing record…' })
    )
    const dialog = screen.getByRole('dialog')
    const [firstRecord] = within(dialog).getAllByRole('radio')
    if (firstRecord === undefined) throw new Error('The picker lists his stored record')
    await userEvent.click(firstRecord)

    // Act — the pick links him again, which folds his row away; then the fold is opened
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use this record' }))
    await userEvent.click(screen.getByRole('button', { name: /same as existing/u }))

    // Assert
    expect({
      isListedAgain: screen.queryByLabelText('On import: Ann Ames') !== null,
      dialogs: screen.queryAllByRole('dialog').length,
    }).toEqual({ isListedAgain: true, dialogs: 0 })
  })

  it('does not open again for a record a read again dropped while it was open, once a later one brings it back', async () => {
    // Arrange — the picker open for Dr Bell
    const stepPage = renderPage(ReviewMachine.startReviewing(generatedBatchOf(6)).review)
    await userEvent.click(within(rowOf('Bo Bell')).getByRole('button', { name: 'Use existing…' }))
    const openBefore = screen.queryAllByRole('dialog').length

    // Act — a read again drops him, and the next brings him back
    stepPage((review) => afterReadAgain(review, ['Dr Bell']))
    const openWhileDropped = screen.queryAllByRole('dialog').length
    stepPage((review) => afterReadAgain(review, []))

    // Assert
    expect({
      openBefore,
      openWhileDropped,
      isListedAgain: screen.queryByLabelText('On import: Bo Bell') !== null,
      openAfter: screen.queryAllByRole('dialog').length,
    }).toEqual({ openBefore: 1, openWhileDropped: 0, isListedAgain: true, openAfter: 0 })
  })

  it('does not open again when the row a pick moved below its group’s shown page is shown by Show more', async () => {
    // Arrange — seven more Practitioners and Dr Cole set to Don't add, so eight
    // changed rows lead the group and Dr Cole, first in plan order, is on its first page
    const asRead = ReviewMachine.startReviewing(generatedBatchOf(6, '', [], 7)).review
    const notAdded = asRead.plan.entries
      .filter(({ record }) => record.title === 'Dr Cole' || record.title.startsWith('Dr Other'))
      .map(({ record }) => record.key)
    renderPage(
      afterEvent(
        asRead,
        ReviewMachine.Event.ChoiceMade({ keys: notAdded, choice: RecordChoice.DontAdd() })
      )
    )
    await userEvent.click(
      within(rowOf('Cole Cole')).getByRole('button', { name: 'Choose another existing record…' })
    )
    const dialog = screen.getByRole('dialog')
    const [storedCole] = within(dialog).getAllByRole('radio')
    if (storedCole === undefined) throw new Error('The picker lists his stored record')
    await userEvent.click(storedCole)

    // Act — picking his stored record is his suggestion again, so he is no
    // longer changed and sorts after the seven changed rows, off the first
    // page; then the group shows more
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use this record' }))
    const isOnFirstPageAfterPick = screen.queryByLabelText('On import: Cole Cole') !== null
    await userEvent.click(screen.getByRole('button', { name: /^Show \d+ more$/u }))

    // Assert
    expect({
      isOnFirstPageAfterPick,
      isShownAgain: screen.queryByLabelText('On import: Cole Cole') !== null,
      dialogs: screen.queryAllByRole('dialog').length,
    }).toEqual({ isOnFirstPageAfterPick: false, isShownAgain: true, dialogs: 0 })
  })
})
