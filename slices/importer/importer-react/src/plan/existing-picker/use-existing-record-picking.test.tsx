// oxlint-disable import/max-dependencies -- the test renders the plan page's two lists, which hold the picker, beside the hook alone
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, renderHook, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  ExistingRecord,
  type PlanEntry,
  RecordChoice,
  RecordKeyed,
  RequestedSettings,
  IncomingResource,
} from '@wildflowerhealthio/importer-core/domain'
import { type Review, ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import { createRef, type JSX, type ReactNode, StrictMode, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { stubNativeDialogPerTest } from '../../native-dialog.test-helpers.ts'
import { AutomaticChoiceRecords } from '../automatic-choice-records/automatic-choice-records.tsx'
import { generatedBatchOf } from '../generated-batch.test-helpers.ts'
import { ManualInspectionRecords } from '../manual-inspection-records/manual-inspection-records.tsx'
import { importActionsOf, PlanContexts } from '../plan-contexts.test-helpers.tsx'
import { usePlanPageMemo } from '../use-plan-page-memo.ts'
import { useReferencedRecords } from '../use-referenced-records.ts'
import { useExistingRecordPicking } from './use-existing-record-picking.ts'

/**
 * Covers the existing-record picker a list holds and shows for its rows:
 * once a pick closes it, it does not open again when the row the pick
 * folded away or sorted below its group's shown page comes back, and once a
 * read again drops its record, it does not open again when a later one
 * brings the record back, nor when a read again moves its record to the
 * other list and back; and where focus goes when it closes. Rendered under
 * StrictMode, as in development. And the picker's props the hook gives a
 * list: none while it is closed or open for a record it cannot be.
 */

/** The titles of the three name-matched Patients: with nothing on the server matching them, none needs a decision. */
const NAME_MATCHED_PATIENTS = ['U0', 'U1', 'U2']

vi.mock('@wildflowerhealthio/fhir-r4-react', async (importOriginal) => {
  const actual = await importOriginal<typeof FhirR4React>()
  return { ...actual, useRunAuthed: (): RunSmart => () => new Promise<never>(() => {}) }
})

stubNativeDialogPerTest()

afterEach(() => {
  cleanup()
})

/** `review` after `event`, as the Review machine gives it. */
const afterEvent = (review: Review, event: ReviewMachine.Event): Review => {
  const outcome = ReviewMachine.apply({
    state: { review, choicesNotKept: [], editsNotKept: [] },
    event,
  })
  return outcome._tag === 'Continues' ? outcome.destination.review : review
}

/**
 * `review` after a read again lands as the generated batch with the
 * file-set records titled one of `leftOut` dropped, and nothing on the
 * server matching those titled one of `unmatched`.
 */
const afterReadAgain = (
  review: Review,
  leftOut: readonly string[],
  unmatched: readonly string[] = []
): Review =>
  ReviewMachine.applyReadAgainFinished({
    state: { review, choicesNotKept: [], editsNotKept: [] },
    plannedBatch: generatedBatchOf(6, '', leftOut, 0, unmatched),
  }).review

/** The two lists of the plan page, under StrictMode as in development, over a review they hold, whose actions step it, and a way to step it from outside. */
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
          return Promise.resolve('Changed' as const)
        },
      })
    )
    const planPageMemo = usePlanPageMemo(review)
    const referencedRecords = useReferencedRecords(planPageMemo, review)
    return (
      <PlanContexts actions={actions}>
        <div>
          <ManualInspectionRecords review={review} />
          <AutomaticChoiceRecords
            review={review}
            planPageMemo={planPageMemo}
            referencedRecords={referencedRecords}
            requestedSettings={RequestedSettings.empty}
            headingRef={createRef()}
          />
        </div>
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

/** The row whose select is named "On import: `title`". */
const rowOf = (title: string): HTMLElement =>
  Option.getOrThrow(
    Option.fromNullable(screen.getByLabelText(`On import: ${title}`).closest<HTMLElement>('li'))
  )

describe('the existing-record picker a list holds', () => {
  it('does not open again when the row a pick folded away is unfolded', async () => {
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
    await userEvent.click(
      within(rowOf('Ann Ames')).getByRole('button', { name: 'Choose another record…' })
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

  it('puts focus on its group’s heading when a pick folded away the row that opened it', async () => {
    // Arrange — Dr Ames set to Don't add, his stored record selected in the picker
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
    await userEvent.click(
      within(rowOf('Ann Ames')).getByRole('button', { name: 'Choose another record…' })
    )
    const dialog = screen.getByRole('dialog')
    const [firstRecord] = within(dialog).getAllByRole('radio')
    if (firstRecord === undefined) throw new Error('The picker lists his stored record')
    await userEvent.click(firstRecord)

    // Act — the pick folds his row, and the link that opened the picker, away
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use this record' }))

    // Assert
    expect({
      isRowShown: screen.queryByLabelText('On import: Ann Ames') !== null,
      focused: document.activeElement?.tagName,
      isFocusOnPractitioners: (document.activeElement?.textContent ?? '').includes('Practitioner'),
    }).toEqual({ isRowShown: false, focused: 'H4', isFocusOnPractitioners: true })
  })

  it('puts focus back on the link that opened it when it closes with the row still shown', async () => {
    // Arrange — the picker open for Dr Bell
    renderPage(ReviewMachine.startReviewing(generatedBatchOf(6)).review)
    const link = within(rowOf('Bo Bell')).getByRole('button', { name: 'Use another record…' })
    await userEvent.click(link)

    // Act
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }))

    // Assert
    expect({
      dialogs: screen.queryAllByRole('dialog').length,
      isFocusOnLink: document.activeElement === link,
    }).toEqual({ dialogs: 0, isFocusOnLink: true })
  })

  it('does not open again for a card whose record stopped needing a decision, once a later read again makes it need one', async () => {
    // Arrange — the picker open for the first Patient that needs a decision
    const stepPage = renderPage(ReviewMachine.startReviewing(generatedBatchOf(6)).review)
    const [cardLink] = within(
      screen.getByRole('region', { name: 'Needs a decision' })
    ).getAllByRole('button', { name: 'Choose another record…' })
    if (cardLink === undefined) throw new Error('A Patient needs a decision')
    await userEvent.click(cardLink)
    const openBefore = screen.queryAllByRole('dialog').length

    // Act — a read again that finds nothing matching the Patients leaves no
    // record needing a decision, the Patients still in the plan; the next finds their matches again
    stepPage((review) => afterReadAgain(review, [], NAME_MATCHED_PATIENTS))
    const cardsWhileNoneNeeded = screen.queryAllByRole('region', {
      name: 'Needs a decision',
    }).length
    const openWhileNoneNeeded = screen.queryAllByRole('dialog').length
    stepPage((review) => afterReadAgain(review, []))

    // Assert
    expect({
      openBefore,
      cardsWhileNoneNeeded,
      openWhileNoneNeeded,
      cardsAfter: screen.queryAllByRole('region', { name: 'Needs a decision' }).length,
      openAfter: screen.queryAllByRole('dialog').length,
    }).toEqual({
      openBefore: 1,
      cardsWhileNoneNeeded: 0,
      openWhileNoneNeeded: 0,
      cardsAfter: 1,
      openAfter: 0,
    })
  })

  it('closes when a read again moves its record from its group to the cards', async () => {
    // Arrange — nothing on the server matches the Patients, so they are rows; the picker open for the first
    const stepPage = renderPage(
      ReviewMachine.startReviewing(generatedBatchOf(6, '', [], 0, NAME_MATCHED_PATIENTS)).review
    )
    await userEvent.click(
      within(rowOf('U0 Other')).getByRole('button', { name: /another record…/u })
    )
    const openBefore = screen.queryAllByRole('dialog').length

    // Act — a read again finds its name match, so the Patient needs a decision and leaves its group
    stepPage((review) => afterReadAgain(review, []))

    // Assert
    expect({
      openBefore,
      isStillARow: screen.queryByLabelText('On import: U0 Other') !== null,
      openAfter: screen.queryAllByRole('dialog').length,
    }).toEqual({ openBefore: 1, isStillARow: false, openAfter: 0 })
  })

  it('does not open again for a record a read again dropped while it was open, once a later one brings it back', async () => {
    // Arrange — the picker open for Dr Bell
    const stepPage = renderPage(ReviewMachine.startReviewing(generatedBatchOf(6)).review)
    await userEvent.click(
      within(rowOf('Bo Bell')).getByRole('button', { name: 'Use another record…' })
    )
    const openBefore = screen.queryAllByRole('dialog').length

    // Act — a read again drops him, and the next brings him back
    stepPage((review) => afterReadAgain(review, ['Dr Bell']))
    const openWhileDropped = screen.queryAllByRole('dialog').length
    const focusedWhileDropped = {
      tag: document.activeElement?.tagName,
      isPractitioners: (document.activeElement?.textContent ?? '').includes('Practitioner'),
    }
    stepPage((review) => afterReadAgain(review, []))

    // Assert — focus on his group's heading once the picker is gone
    expect({
      openBefore,
      openWhileDropped,
      focusedWhileDropped,
      isListedAgain: screen.queryByLabelText('On import: Bo Bell') !== null,
      openAfter: screen.queryAllByRole('dialog').length,
    }).toEqual({
      openBefore: 1,
      openWhileDropped: 0,
      focusedWhileDropped: { tag: 'H4', isPractitioners: true },
      isListedAgain: true,
      openAfter: 0,
    })
  })

  it('does not open again when the row a pick moved below its group’s shown page is shown by Show more', async () => {
    // Arrange — seven more Practitioners and Dr Cole set to Don't add, so eight
    // changed rows lead the group and Dr Cole, first in plan order, is on its first page
    const asRead = ReviewMachine.startReviewing(generatedBatchOf(6, '', [], 7)).review
    const notAdded = asRead.plan.entries
      .filter(
        ({ record }) =>
          record.designation === 'Dr Cole' || record.designation.startsWith('Dr Other')
      )
      .map(RecordKeyed.keyOf)
    renderPage(
      afterEvent(
        asRead,
        ReviewMachine.Event.ChoiceMade({ keys: notAdded, choice: RecordChoice.DontAdd() })
      )
    )
    await userEvent.click(
      within(rowOf('Cole Cole')).getByRole('button', { name: 'Choose another record…' })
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

describe('useExistingRecordPicking, the picker it gives', () => {
  it('gives the picker for the record it is opened for, which picks for that record, and none while closed or for a record of a type no server query is made for', () => {
    // Arrange — a Patient and an Observation of the generated batch, the list's records
    const review = ReviewMachine.startReviewing(generatedBatchOf(6)).review
    const { plan, readAt } = review
    const entryOfType = (resourceType: string): PlanEntry.Type =>
      Option.getOrThrow(
        Option.fromNullable(
          plan.entries.find(
            ({ record }) => IncomingResource.resourceTypeOf(record) === resourceType
          )
        )
      )
    const patient = entryOfType('Patient')
    const observation = entryOfType('Observation')
    const pickExistingRecord = vi.fn()
    const pickIncomingRecord = vi.fn()
    const actions = importActionsOf({ pickExistingRecord, pickIncomingRecord })
    const { result } = renderHook(
      () => useExistingRecordPicking(createRef(), readAt, review, plan, [patient, observation]),
      {
        wrapper: ({ children }: { readonly children: ReactNode }) => (
          <PlanContexts actions={actions}>{children}</PlanContexts>
        ),
      }
    )
    const whenClosed = result.current.existingRecordPicker

    // Act
    act(() => {
      result.current.openExistingRecordPicker(RecordKeyed.keyOf(observation))
    })
    const forObservation = result.current.existingRecordPicker
    act(() => {
      result.current.openExistingRecordPicker(RecordKeyed.keyOf(patient))
    })
    const forPatient = Option.getOrThrow(result.current.existingRecordPicker)
    const existing = { ...IncomingResource.resourceOf(patient.record), id: 's-1' }
    void forPatient.onPick({
      into: existing,
      knownBy: ExistingRecord.ChosenByReviewer(),
      insteadOf: Option.none(),
    })
    void forPatient.onPick({
      into: existing,
      knownBy: { _tag: 'SavedAsNewByThisImport', savedAsNew: observation, alsoMergedInto: [] },
      insteadOf: Option.none(),
    })

    // Assert
    expect({
      whenClosed: Option.isSome(whenClosed),
      forObservation: Option.isSome(forObservation),
      forPatient: { entry: forPatient.entry, resourceType: forPatient.resourceType },
      pickedExisting: pickExistingRecord.mock.calls,
      pickedIncoming: pickIncomingRecord.mock.calls,
    }).toEqual({
      whenClosed: false,
      forObservation: false,
      forPatient: { entry: patient, resourceType: 'Patient' },
      pickedExisting: [[RecordKeyed.keyOf(patient), existing]],
      pickedIncoming: [[RecordKeyed.keyOf(patient), RecordKeyed.keyOf(observation)]],
    })
  })
})
