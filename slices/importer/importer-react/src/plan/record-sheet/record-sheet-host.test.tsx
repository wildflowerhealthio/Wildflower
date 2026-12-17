import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  RecordChoice,
  RecordKeyed,
  RequestedSettings,
} from '@wildflowerhealthio/importer-core/domain'
import { SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import { type Review, ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import { type JSX, StrictMode, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type * as RowChoiceSelectModule from '../automatic-choice-records/automatic-choice-record-row/row-choice-select/row-choice-select.tsx'
import { generatedBatchOf } from '../generated-batch.test-helpers.ts'
import { ImportPlanPage } from '../import-plan-page.tsx'
import { importActionsOf, PlanContexts } from '../plan-contexts.test-helpers.tsx'

/**
 * Covers the record sheet the import plan page's `RecordSheetHost` holds
 * and shows for its rows: a row opens its record's sheet, a choice made in
 * the sheet is the row's, the sheet does not open again for a record a read again dropped
 * once a later one brings it back, where focus goes when it closes, and
 * that opening and closing it, and following a reference in it, renders
 * no row again. Rendered under
 * StrictMode, as in development.
 */

/** The rows rendered since last cleared, each by its select's name. */
const rowsRendered = vi.hoisted(() => new Set<string>())

vi.mock(
  '../automatic-choice-records/automatic-choice-record-row/row-choice-select/row-choice-select.tsx',
  async (importOriginal) => {
    const actual = await importOriginal<typeof RowChoiceSelectModule>()
    const { onImportLabel } = await import('../wording/plan-text.ts')
    return {
      ...actual,
      RowChoiceSelect: (props: Parameters<typeof actual.RowChoiceSelect>[0]): JSX.Element => {
        rowsRendered.add(onImportLabel(props.row.title))
        return <actual.RowChoiceSelect {...props} />
      },
    }
  }
)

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
  const outcome = ReviewMachine.apply({
    state: { review, choicesNotKept: [], editsNotKept: [] },
    event,
  })
  return outcome._tag === 'Continues' ? outcome.destination.review : review
}

/** `review` after a read again lands as the generated batch with the file-set records titled one of `leftOut` dropped. */
const afterReadAgain = (review: Review, leftOut: readonly string[]): Review =>
  ReviewMachine.applyReadAgainFinished({
    state: { review, choicesNotKept: [], editsNotKept: [] },
    plannedBatch: generatedBatchOf(6, '', leftOut),
  }).review

/** The import plan page, under StrictMode as in development, over a review it holds, whose actions step it, and a way to step it from outside. */
const renderPage = (initial: Review): ((step: (review: Review) => Review) => void) => {
  let stepFromOutside: (step: (review: Review) => Review) => void = () => {}
  const Page = (): JSX.Element => {
    const [review, setReview] = useState(initial)
    stepFromOutside = setReview
    const [actions] = useState(() =>
      importActionsOf({
        makeChoice: (keys, choice) => {
          setReview((current) =>
            afterEvent(current, ReviewMachine.Event.ChoiceMade({ keys: [...keys], choice }))
          )
          return Promise.resolve('Changed' as const)
        },
        resetChoices: (keys) => {
          setReview((current) =>
            afterEvent(current, ReviewMachine.Event.ChoicesReset({ keys: [...keys] }))
          )
          return Promise.resolve('Changed' as const)
        },
        pickExistingRecord: (key, existing) => {
          setReview((current) =>
            afterEvent(current, ReviewMachine.Event.ExistingRecordPicked({ key, existing }))
          )
          return Promise.resolve('Changed' as const)
        },
        setRecordEdit: (key, edit) => {
          setReview((current) =>
            afterEvent(current, ReviewMachine.Event.RecordEditSet({ key, edit }))
          )
        },
      })
    )
    return (
      <PlanContexts actions={actions}>
        <ImportPlanPage
          review={review}
          writeFailure={Option.none()}
          requestedSettings={RequestedSettings.empty}
          settingsStatus={SettingsStatus.Applied()}
          choicesNotKept={0}
          editsNotKept={0}
        />
      </PlanContexts>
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

/** The select named "On import: `title`". */
const choiceOf = (title: string): HTMLSelectElement =>
  screen.getByLabelText<HTMLSelectElement>(`On import: ${title}`)

/** The button that opens the sheet of the row whose record is titled `title`: the row's text. */
const rowTextOf = (title: string): HTMLElement =>
  within(
    Option.getOrThrow(Option.fromNullable(choiceOf(title).closest<HTMLElement>('li')))
  ).getByRole('button', { name: new RegExp(`^${title}`, 'u') })

/** Closes the sheet by its ×. */
const closeSheet = async (): Promise<void> => {
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }))
}

describe('the record sheet the import plan page’s RecordSheetHost holds', () => {
  it('opens for the row clicked, makes its choice the row’s, and puts focus back on the row when it closes', async () => {
    // Arrange
    renderPage(ReviewMachine.startReviewing(generatedBatchOf(6)).review)

    // Act — Dr Bell's sheet, Don't add chosen in it, then closed
    await userEvent.click(rowTextOf('Bo Bell'))
    const dialog = screen.getByRole('dialog')
    const sheetTitle = within(dialog).getByRole('heading', { level: 3 }).textContent
    await userEvent.click(within(dialog).getByRole('radio', { name: "Don't add" }))
    const choiceWhileOpen = choiceOf('Bo Bell').selectedOptions[0]?.textContent
    await closeSheet()

    // Assert
    expect({
      sheetTitle,
      choiceWhileOpen,
      dialogs: screen.queryAllByRole('dialog').length,
      isFocusOnRow: document.activeElement === rowTextOf('Bo Bell'),
    }).toEqual({
      sheetTitle: 'Bo Bell',
      choiceWhileOpen: "Don't add",
      dialogs: 0,
      isFocusOnRow: true,
    })
  })

  it('renders no row again when it opens or closes, and only the row chosen for after a choice made in it', async () => {
    // Arrange
    renderPage(ReviewMachine.startReviewing(generatedBatchOf(6)).review)
    const bell = rowTextOf('Bo Bell')
    rowsRendered.clear()

    // Act — Dr Bell's sheet opened, Don't add chosen in it, then closed
    await userEvent.click(bell)
    const onOpening = [...rowsRendered]
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('radio', { name: "Don't add" })
    )
    const onChoice = [...rowsRendered].filter((name) => name === 'On import: Bo Bell')
    rowsRendered.clear()
    await closeSheet()

    // Assert
    expect({ onOpening, onChoice, onClosing: [...rowsRendered] }).toEqual({
      onOpening: [],
      onChoice: ['On import: Bo Bell'],
      onClosing: [],
    })
  })

  it('shows the record a reference names without rendering a row again, and puts focus back on the row that opened it when it closes', async () => {
    // Arrange
    renderPage(ReviewMachine.startReviewing(generatedBatchOf(6)).review)
    const prescription = rowTextOf('Drug 1 · active')
    rowsRendered.clear()

    // Act — the prescription's sheet, and its requester followed
    await userEvent.click(prescription)
    await userEvent.click(
      within(screen.getByRole('region', { name: 'References' })).getByRole('button', {
        name: /Bo Bell/u,
      })
    )
    const shown = within(screen.getByRole('dialog')).getByRole('heading', { level: 3 }).textContent
    await closeSheet()

    // Assert
    expect({
      shown,
      rowsRendered: [...rowsRendered],
      focusIsOnTheRow: document.activeElement === prescription,
    }).toEqual({ shown: 'Bo Bell', rowsRendered: [], focusIsOnTheRow: true })
  })

  it('puts focus on the Decided automatically heading when a choice made in it folded away the row that opened it', async () => {
    // Arrange — Dr Ames, the same as his stored record, set to Don't add, so he is listed
    const asRead = ReviewMachine.startReviewing(generatedBatchOf(6)).review
    const ames = RecordKeyed.keyOf(
      Option.getOrThrow(
        Option.fromNullable(
          asRead.plan.entries.find(({ record }) => record.designation === 'Dr Ames')
        )
      )
    )
    renderPage(
      afterEvent(
        asRead,
        ReviewMachine.Event.ChoiceMade({ keys: [ames], choice: RecordChoice.DontAdd() })
      )
    )
    await userEvent.click(rowTextOf('Ann Ames'))

    // Act — using his existing record is his suggestion again, which folds his row away
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('radio', { name: 'Use this existing record' })
    )
    const isOpenWithRowFolded = screen.queryAllByRole('dialog').length === 1
    await closeSheet()

    // Assert
    expect({
      isOpenWithRowFolded,
      isRowShown: screen.queryByLabelText('On import: Ann Ames') !== null,
      focused: document.activeElement?.tagName,
      focusedText: document.activeElement?.textContent,
    }).toEqual({
      isOpenWithRowFolded: true,
      isRowShown: false,
      focused: 'H2',
      focusedText: 'Decided automatically',
    })
  })

  it('does not open again for a record a read again dropped while it was open, once a later one brings it back', async () => {
    // Arrange — the sheet open for Dr Bell
    const stepPage = renderPage(ReviewMachine.startReviewing(generatedBatchOf(6)).review)
    await userEvent.click(rowTextOf('Bo Bell'))
    const openBefore = screen.queryAllByRole('dialog').length

    // Act — a read again drops him, and the next brings him back
    stepPage((review) => afterReadAgain(review, ['Dr Bell']))
    const openWhileDropped = screen.queryAllByRole('dialog').length
    const focusedWhileDropped = document.activeElement?.textContent
    stepPage((review) => afterReadAgain(review, []))

    // Assert — focus on the Decided automatically heading once his sheet is gone
    expect({
      openBefore,
      openWhileDropped,
      focusedWhileDropped,
      isListedAgain: screen.queryByLabelText('On import: Bo Bell') !== null,
      openAfter: screen.queryAllByRole('dialog').length,
    }).toEqual({
      openBefore: 1,
      openWhileDropped: 0,
      focusedWhileDropped: 'Decided automatically',
      isListedAgain: true,
      openAfter: 0,
    })
  })

  it('stays open for its record through a read again that keeps the record', async () => {
    // Arrange — the sheet open for Dr Bell
    const stepPage = renderPage(ReviewMachine.startReviewing(generatedBatchOf(6)).review)
    await userEvent.click(rowTextOf('Bo Bell'))

    // Act — a read again that drops another record
    stepPage((review) => afterReadAgain(review, ['Dr Ames']))

    // Assert
    expect(
      screen
        .getAllByRole('dialog')
        .map((dialog) => within(dialog).getByRole('heading', { level: 3 }).textContent)
    ).toEqual(['Bo Bell'])
  })
})
