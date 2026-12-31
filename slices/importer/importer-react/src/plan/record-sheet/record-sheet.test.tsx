import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import { MatchBasis } from '@wildflowerhealthio/fhir-r4/clients'
import { HumanNameAgreement } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  Difference,
  ImportPlan,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  type RecordWithMatches,
  Suggestion,
  IncomingResource,
  OnePerRecord,
} from '@wildflowerhealthio/importer-core/domain'
import { type Review, ReviewMachine } from '@wildflowerhealthio/importer-core/review'
// oxlint-disable import/max-dependencies -- a sheet's tests need the plan's contexts and helpers, a stubbed server and the native dialog stub, each its own module
import {
  reasonHoldingMatchesOf,
  recordWithMatches,
} from '@wildflowerhealthio/importer-core/testing'
import { Array as Arr, Equal, HashSet, Option } from 'effect'
import { type JSX, useMemo, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { stubNativeDialogPerTest } from '../../native-dialog.test-helpers.ts'
import { generatedBatchOf } from '../generated-batch.test-helpers.ts'
import { importActionsOf, PlanContexts } from '../plan-contexts.test-helpers.tsx'
import * as PlanPageMemo from '../plan-page-memo.ts'
import {
  exactMatches,
  fuzzyMatches,
  incomingRecordOf,
  combinedPairOf,
  planOfEntries,
  probableMatch,
  reviewedPlanOf,
  storedOf,
  tyraWire,
} from '../plan.test-helpers.ts'
import { EDIT_KEPT_RECORD_LINE } from '../wording/plan-text.ts'
import { RecordSheet } from './record-sheet.tsx'

/**
 * Covers a record's sheet: what it shows of a record suggested new and of
 * an identity match, the choice each option makes, the option its
 * suggestion chose, the existing record named whether or not it is used,
 * the update checkbox's three states, the link into the
 * existing-record picker for a type an existing-record query can be made
 * for and none for a type with no query, the Details, and how it closes;
 * then its other sections: the changed fields and the field each checkbox
 * takes, the records that reference a record not added, how many records
 * reference a record by field, and the references a record makes, a
 * reference to a record of the import showing that record; then its JSON
 * editor: an edit kept, changed and removed, and an edit refused; then a
 * record combined into another imported record, and its kept record.
 */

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
    state: { review, choicesNotCarriedOver: [], editsNotCarriedOver: [] },
    event,
  })
  return outcome._tag === 'Continues' ? outcome.destination.review : review
}

/** The key of the record of `review` whose file-set records are titled `title`. */
const keyOf = (review: Review, title: string): RecordKey.Type =>
  RecordKeyed.keyOf(
    Option.getOrThrow(
      Arr.findFirst(review.plan.entries, ({ record }) => record.designation === title)
    )
  )

/** What a sheet rendered by {@link renderSheet} was asked to do. */
interface RenderedSheet {
  /** Each choice made in it, in order. */
  readonly choicesMade: readonly RecordChoice.Type[]
  /** Each edit kept or removed in it, in order. */
  readonly editsMade: readonly PlanEntry.Type['edit'][]
  readonly onClosed: ReturnType<typeof vi.fn<() => void>>
}

/**
 * The sheet of the record of `initial` titled `title`, over a review it
 * holds, which the choices made in it step as the Review machine does,
 * while the files are read again when `isReadingAgain`.
 */
const renderSheet = (initial: Review, title: string, isReadingAgain = false): RenderedSheet => {
  const initialKey = keyOf(initial, title)
  const choicesMade: RecordChoice.Type[] = []
  const editsMade: PlanEntry.Type['edit'][] = []
  const onClosed = vi.fn<() => void>()
  const Sheet = (): JSX.Element => {
    const [review, setReview] = useState(initial)
    const [key, setKey] = useState(initialKey)
    const [actions] = useState(() =>
      importActionsOf({
        makeChoice: (keys, choice) => {
          choicesMade.push(choice)
          setReview((current) =>
            afterEvent(current, ReviewMachine.Event.ChoiceMade({ keys: [...keys], choice }))
          )
          return Promise.resolve('Changed' as const)
        },
        pickExistingRecord: (pickedFor, existing) => {
          setReview((current) =>
            afterEvent(
              current,
              ReviewMachine.Event.ExistingRecordPicked({ key: pickedFor, existing })
            )
          )
          return Promise.resolve('Changed' as const)
        },
        setRecordEdit: (editedKey, edit) => {
          editsMade.push(edit)
          setReview((current) =>
            afterEvent(current, ReviewMachine.Event.RecordEditSet({ key: editedKey, edit }))
          )
        },
      })
    )
    const planPageMemo = useMemo(() => PlanPageMemo.emptyWithReadAt(review.readAt), [review.readAt])
    const referencedRecords = useMemo(
      () => PlanPageMemo.referencedRecordsOf(planPageMemo, review.resolution),
      [planPageMemo, review.resolution]
    )
    return (
      <PlanContexts actions={actions}>
        <RecordSheet
          review={review}
          referencedRecords={referencedRecords}
          resolved={Option.getOrThrow(OnePerRecord.get(review.resolution, key))}
          isReadingAgain={isReadingAgain}
          switchActiveRecord={setKey}
          onClosed={onClosed}
        />
      </PlanContexts>
    )
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Sheet />
    </QueryClientProvider>
  )
  return { choicesMade, editsMade, onClosed }
}

/** The sheet's dialog. */
const sheet = (): HTMLDialogElement => screen.getByRole<HTMLDialogElement>('dialog')

/** The radio of the sheet's choice named `name`. */
const option = (name: string): HTMLInputElement =>
  within(screen.getByRole('radiogroup', { name: 'On import' })).getByRole<HTMLInputElement>(
    'radio',
    { name }
  )

/** The sheet's Details, as text. */
const detailsShown = (): string | null | undefined => sheet().querySelector('details')?.textContent

/** What describes `element`: the text of each element its `aria-describedby` names, in order. */
const descriptionOf = (element: HTMLElement): readonly (string | null)[] =>
  (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? null)

/** The sheet's choice as it reads: each option's name, whether it is chosen or disabled, and what describes it. */
const optionsShown = (): readonly {
  readonly name: string | null | undefined
  readonly checked: boolean
  readonly disabled: boolean
  readonly description: readonly (string | null)[]
}[] =>
  within(screen.getByRole('radiogroup', { name: 'On import' }))
    .getAllByRole<HTMLInputElement>('radio')
    .map((radio) => ({
      name: document.getElementById(radio.getAttribute('aria-labelledby') ?? '')?.textContent,
      checked: radio.checked,
      disabled: radio.disabled,
      description: descriptionOf(radio),
    }))

/** The generated batch as read: Tyra found by identifier, Dr Bell new, and three Patients matched by name, each referenced by a weight. */
const asRead = (): Review => ReviewMachine.startReviewing(generatedBatchOf(6)).review

/** Tyra as `a.har` brings her, a woman born 1990-01-02. */
const tyra = incomingRecordOf(tyraWire({ gender: 'female' }), 'Tyra')

/** A stored Tyra with another birth date and no gender. */
const storedTyra = storedOf({ ...tyraWire({ birthDate: '1991-03-04' }), id: 's-1' })

/** What merging Tyra into a stored Tyra with another birth date changes: her birth date overwrites one, her gender fills a gap. */
const TYRA_DIFFERENCES = [
  Difference.Overwrites({ field: 'birthDate' }),
  Difference.FillsGap({ field: 'gender' }),
]

/** A weight as `a.har` brings it. */
const weight = incomingRecordOf(
  { resourceType: 'Observation', status: 'final', code: { text: 'Weight' } },
  'Weight'
)

/** The weight as stored, preliminary. */
const storedWeight = storedOf({
  resourceType: 'Observation',
  id: 's-weight',
  status: 'preliminary',
  code: { text: 'Weight' },
})

/** The review of a plan of the one record `record`, found by identifier as `stored` and suggested what `suggest` gives for it so found. */
const reviewOfMatch = (
  record: typeof tyra,
  stored: typeof storedTyra,
  suggest: (found: RecordWithMatches.Type) => Suggestion.Type
): Review => {
  const found = recordWithMatches({
    record,
    searchResult: exactMatches(stored),
    serverRecordUnderDerivedId: Option.none(),
  })
  return reviewedPlanOf(planOfEntries([PlanEntry.make(found.record, suggest(found))]))
}

/** A stored Patient who only resembles Tyra, a `possible` fuzzy match by name. */
const fuzzyMatchTyra = storedOf({ ...tyraWire({ birthDate: '1985-05-06' }), id: 's-fuzzy-match' })

/**
 * The review of a plan of Tyra alone: {@link fuzzyMatchTyra} found by name,
 * listed ahead of {@link storedTyra} stored under her derived id, which her
 * suggestion merges her into, filling its gap; `chosen` is the reviewer's choice, when any.
 */
const reviewOfTyraUnderDerivedId = (chosen: Option.Option<RecordChoice.Type>): Review => {
  const found = recordWithMatches({
    record: tyra,
    searchResult: fuzzyMatches({
      resource: fuzzyMatchTyra,
      basis: MatchBasis.ByNameOnly({
        nameAgreement: HumanNameAgreement.FamilyOnly(),
      }),
    }),
    serverRecordUnderDerivedId: Option.some(storedTyra),
  })
  const suggested = PlanEntry.make(
    found.record,
    Suggestion.make(
      Option.some(
        RecordChoice.mergeFillingGaps(storedTyra, [Difference.FillsGap({ field: 'gender' })])
      ),
      reasonHoldingMatchesOf(found, { differences: TYRA_DIFFERENCES })
    )
  )
  return reviewedPlanOf(
    planOfEntries([
      Option.match(chosen, {
        onNone: () => suggested,
        onSome: (choice) => PlanEntry.withChoice(suggested, choice),
      }),
    ])
  )
}

describe('RecordSheet', () => {
  it('shows a new record under its type, its title and its file, with the option its suggestion chose and the reference it is written under', () => {
    renderSheet(asRead(), 'Dr Bell')

    expect({
      type: within(sheet()).getByRole('heading', { level: 2 }).textContent,
      title: within(sheet()).getByRole('heading', { level: 3 }).textContent,
      hasFile: within(sheet()).queryByText('a.har') !== null,
      options: optionsShown(),
      details: detailsShown(),
    }).toEqual({
      type: 'Practitioner',
      title: 'Bo Bell',
      hasFile: true,
      options: [
        {
          name: 'Use this existing record',
          checked: false,
          disabled: true,
          description: ['Select an existing record.'],
        },
        {
          name: 'Save as a new record',
          checked: true,
          disabled: false,
          description: ['Suggested', 'New · no match', '2 records will reference the new record.'],
        },
        {
          name: "Don't add",
          checked: false,
          disabled: false,
          description: ['Not written. 2 records keep a reference to “Bo Bell” by identifier only.'],
        },
      ],
      details: 'DetailsPractitioner/bell',
    })
  })

  it('makes the choice of the option chosen, marks the record changed, and says a record not added has no reference', async () => {
    const { choicesMade } = renderSheet(asRead(), 'Dr Bell')

    await userEvent.click(option("Don't add"))

    expect({
      choicesMade,
      chosen: option("Don't add").checked,
      isChanged: within(sheet()).queryByText('Changed') !== null,
      details: detailsShown(),
    }).toEqual({
      choicesMade: [RecordChoice.DontAdd()],
      chosen: true,
      isChanged: true,
      details: 'DetailsNot written, so it has no reference',
    })
  })

  it('says an implied record that nothing written names has no reference and is not written, though it is saved as new', () => {
    const read = asRead()
    const rxZeroNotAdded = afterEvent(
      read,
      ReviewMachine.Event.ChoiceMade({
        keys: [keyOf(read, 'Rx 0')],
        choice: RecordChoice.DontAdd(),
      })
    )

    renderSheet(rxZeroNotAdded, 'Dr Unnamed')

    expect({
      options: optionsShown(),
      details: detailsShown(),
    }).toEqual({
      options: [
        {
          name: 'Use this existing record',
          checked: false,
          disabled: true,
          description: ['Select an existing record.'],
        },
        {
          name: 'Save as a new record',
          checked: true,
          disabled: false,
          description: [
            'Suggested',
            'New · no match',
            'Not written: no record written references it.',
          ],
        },
        { name: "Don't add", checked: false, disabled: false, description: ['Not written.'] },
      ],
      details: 'DetailsNot written, so it has no reference',
    })
  })

  it('moves between the options by the arrow keys, choosing each', async () => {
    const { choicesMade } = renderSheet(asRead(), 'Tyra')
    option('Use this existing record').focus()

    await userEvent.keyboard('{ArrowDown}{ArrowDown}')

    expect({ choicesMade, chosen: option("Don't add").checked }).toEqual({
      choicesMade: [RecordChoice.SaveAsNewRecord(), RecordChoice.DontAdd()],
      chosen: true,
    })
  })

  it('names the existing record an identity match uses, and takes every differing field, then none, from its update checkbox', async () => {
    // Arrange — Tyra's gender fills a gap and her birth date overwrites one; her suggestion takes the gap
    const { choicesMade } = renderSheet(
      reviewOfMatch(tyra, storedTyra, (found) =>
        Suggestion.make(
          Option.some(
            RecordChoice.mergeFillingGaps(storedTyra, [Difference.FillsGap({ field: 'gender' })])
          ),
          reasonHoldingMatchesOf(found, { differences: TYRA_DIFFERENCES })
        )
      ),
      'Tyra'
    )
    const update = (): HTMLInputElement =>
      within(sheet()).getByRole<HTMLInputElement>('checkbox', {
        name: /^Update with import details/u,
      })
    const updateShown = (): unknown => ({
      label: update().closest('label')?.textContent,
      checked: update().checked,
      indeterminate: update().indeterminate,
    })
    const asSuggested = { options: optionsShown().slice(0, 1), update: updateShown() }

    // Act
    await userEvent.click(update())
    const takingEvery = updateShown()
    await userEvent.click(update())

    // Assert
    expect({
      asSuggested,
      hasExistingRecord: within(sheet()).queryByText('Tyra Banks · existing record') !== null,
      takingEvery,
      takingNone: updateShown(),
      choicesMade,
      details: detailsShown(),
    }).toEqual({
      asSuggested: {
        options: [
          {
            name: 'Use this existing record',
            checked: true,
            disabled: false,
            description: [
              'Suggested',
              'identifier match, but another birth date',
              'Linked to it.',
              'Tyra Banks · existing record',
            ],
          },
        ],
        update: {
          label: 'Update with import details · 1 of 2',
          checked: false,
          indeterminate: true,
        },
      },
      hasExistingRecord: true,
      takingEvery: {
        label: 'Update with import details · 2 of 2',
        checked: true,
        indeterminate: false,
      },
      takingNone: {
        label: 'Update with import details · 0 of 2',
        checked: false,
        indeterminate: false,
      },
      choicesMade: [
        RecordChoice.mergeTakingEveryField(storedTyra, [
          Difference.FillsGap({ field: 'gender' }),
          Difference.Overwrites({ field: 'birthDate' }),
        ]),
        RecordChoice.mergeTakingNoField(storedTyra),
      ],
      details: 'DetailsPatient/s-1',
    })
  })

  it('uses the existing record again, filling its gaps, once another option was chosen', async () => {
    const { choicesMade } = renderSheet(asRead(), 'Tyra')
    await userEvent.click(option('Save as a new record'))

    await userEvent.click(option('Use this existing record'))

    expect({
      fieldsTaken: choicesMade.map((choice) =>
        RecordChoice.is('MergeIntoExistingRecord')(choice) ? [...choice.fieldsTaken] : null
      ),
      isChanged: within(sheet()).queryByText('Changed') !== null,
      description: descriptionOf(option('Use this existing record')),
    }).toEqual({
      fieldsTaken: [null, ['gender']],
      isChanged: false,
      description: [
        'Suggested',
        'Identifier match · 1 field differs',
        '6 records will reference it instead.',
        'Tyra Banks · existing record',
      ],
    })
  })

  it('names the existing record of a record the reviewer saves as new, with no Change link until it is used', async () => {
    // Arrange — Tyra, matched by name so suggested a merge into that match, and saved as new by the reviewer
    const foundByName = recordWithMatches({
      record: tyra,
      searchResult: fuzzyMatches(probableMatch(storedTyra)),
      serverRecordUnderDerivedId: Option.none(),
    })
    renderSheet(
      reviewedPlanOf(
        planOfEntries([
          PlanEntry.withChoice(
            PlanEntry.make(
              foundByName.record,
              Suggestion.make(
                Option.some(RecordChoice.mergeTakingNoField(storedTyra)),
                reasonHoldingMatchesOf(foundByName)
              )
            ),
            RecordChoice.SaveAsNewRecord()
          ),
        ])
      ),
      'Tyra'
    )
    const useExistingShown = (): unknown => ({
      options: optionsShown().slice(0, 2),
      buttons: within(sheet())
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label') ?? button.textContent),
    })
    const whileNew = useExistingShown()

    // Act
    await userEvent.click(option('Use this existing record'))

    // Assert
    expect({ whileNew, onceUsed: useExistingShown() }).toEqual({
      whileNew: {
        options: [
          {
            name: 'Use this existing record',
            checked: false,
            disabled: false,
            description: [
              'Suggested',
              '1 name match · same name',
              'Linked to it.',
              'Tyra Banks · existing record',
            ],
          },
          {
            name: 'Save as a new record',
            checked: true,
            disabled: false,
            description: ['Written as a new record.'],
          },
        ],
        buttons: ['Close', 'Edit JSON'],
      },
      onceUsed: {
        options: [
          {
            name: 'Use this existing record',
            checked: true,
            disabled: false,
            description: [
              'Suggested',
              '1 name match · same name',
              'Linked to it.',
              'Tyra Banks · existing record',
            ],
          },
          {
            name: 'Save as a new record',
            checked: false,
            disabled: false,
            description: ['Written as a new record.'],
          },
        ],
        buttons: ['Close', 'Change', 'Edit JSON'],
      },
    })
  })

  it('uses the existing record its suggestion merges into, not the first listed, once another option was chosen', async () => {
    // Arrange — a fuzzy match listed ahead of the record stored under Tyra's derived id, which her suggestion merges into
    const { choicesMade } = renderSheet(reviewOfTyraUnderDerivedId(Option.none()), 'Tyra')
    await userEvent.click(option('Save as a new record'))

    // Act
    await userEvent.click(option('Use this existing record'))

    // Assert
    expect({
      combinedInto: choicesMade.map((choice) =>
        RecordChoice.is('MergeIntoExistingRecord')(choice) ? choice.existing.id : null
      ),
      isChanged: within(sheet()).queryByText('Changed') !== null,
      description: descriptionOf(option('Use this existing record')).slice(0, 1),
    }).toEqual({ combinedInto: [null, 's-1'], isChanged: false, description: ['Suggested'] })
  })

  it('does not mark an existing record Suggested when the suggestion merges into another', () => {
    renderSheet(
      reviewOfTyraUnderDerivedId(Option.some(RecordChoice.mergeTakingNoField(fuzzyMatchTyra))),
      'Tyra'
    )

    expect(optionsShown().map(({ checked, description }) => [checked, description[0]])).toEqual([
      [true, 'Linked to it.'],
      [false, 'Written as a new record.'],
      [false, 'Not written.'],
    ])
  })

  it('says what each choice does to the records that reference a record that needs a decision, and suggests none of them', () => {
    renderSheet(asRead(), 'U2')

    expect(optionsShown()).toEqual([
      {
        name: 'Use this existing record',
        checked: false,
        disabled: false,
        description: ['1 record will reference it instead.', 'U2 Other · existing record'],
      },
      {
        name: 'Save as a new record',
        checked: false,
        disabled: false,
        description: ['1 record will reference the new record.'],
      },
      {
        name: "Don't add",
        checked: false,
        disabled: false,
        description: ['Not written. 1 record keeps a reference to “U2 Other” by identifier only.'],
      },
    ])
  })

  it('opens the existing-record picker over the sheet from Change, and from the button of a record with no existing record', async () => {
    // Arrange
    renderSheet(asRead(), 'Tyra')

    // Act — Tyra's existing record is changed from its link
    await userEvent.click(within(sheet()).getByRole('button', { name: 'Change' }))
    const dialogsFromChange = screen
      .getAllByRole('dialog')
      .map((dialog) => within(dialog).getAllByRole('heading', { level: 2 })[0]?.textContent)
    cleanup()
    renderSheet(asRead(), 'Dr Bell')
    await userEvent.click(
      within(sheet()).getByRole('button', { name: 'Choose an existing record…' })
    )

    // Assert
    expect({
      dialogsFromChange,
      dialogsFromButton: screen.getAllByRole('dialog').length,
      chosenStill: option('Save as a new record').checked,
    }).toEqual({
      dialogsFromChange: ['Patient', 'Existing records'],
      dialogsFromButton: 2,
      chosenStill: true,
    })
  })

  it('offers a record of a type with no existing-record query its existing record, and no way into the picker', () => {
    renderSheet(
      reviewOfMatch(weight, storedWeight, (found) =>
        Suggestion.make(
          Option.some(RecordChoice.mergeTakingNoField(storedWeight)),
          reasonHoldingMatchesOf(found)
        )
      ),
      'Weight'
    )

    expect({
      options: optionsShown().map(({ name }) => name),
      chosen: option('Use this existing record').checked,
      buttons: within(sheet())
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label') ?? button.textContent),
    }).toEqual({
      options: ['Use this existing record', 'Save as a new record', "Don't add"],
      chosen: true,
      buttons: ['Close', 'Edit JSON'],
    })
  })

  it('offers a record with no existing record, of a type with no existing-record query, only to save it or not', () => {
    renderSheet(asRead(), 'Rx 0')

    expect(optionsShown().map(({ name }) => name)).toEqual(['Save as a new record', "Don't add"])
  })

  it('says it has closed on its × and on Escape', async () => {
    // Arrange
    const { onClosed } = renderSheet(asRead(), 'Dr Bell')

    // Act — its ×, then, shown again, Escape as a browser handles it
    const dialog = sheet()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    const closedByButton = onClosed.mock.calls.length
    act(() => {
      dialog.showModal()
    })
    act(() => {
      if (fireEvent(dialog, new Event('cancel', { cancelable: true }))) dialog.close()
    })

    // Assert
    expect({ closedByButton, closedByEscape: onClosed.mock.calls.length }).toEqual({
      closedByButton: 1,
      closedByEscape: 2,
    })
  })
})

/** The sheet's section named `heading`; `null` when it shows none. */
const section = (heading: string): HTMLElement | null =>
  within(sheet()).queryByRole('region', { name: heading })

/** The items of the list in the sheet's section named `heading`, each as text. */
const itemsOf = (heading: string): readonly (string | null)[] =>
  within(screen.getByRole('region', { name: heading }))
    .getAllByRole('listitem')
    .map((item) => item.textContent)

/** Tyra found by identifier as {@link storedTyra}, her suggestion taking the gender it lacks and leaving its birth date. */
const reviewOfTyraFillingGaps = (): Review =>
  reviewOfMatch(tyra, storedTyra, (found) =>
    Suggestion.make(
      Option.some(
        RecordChoice.mergeFillingGaps(storedTyra, [Difference.FillsGap({ field: 'gender' })])
      ),
      reasonHoldingMatchesOf(found, { differences: TYRA_DIFFERENCES })
    )
  )

describe('RecordSheet changed fields', () => {
  /** The changed fields as they read: the line over them, and each field with whether it is taken. */
  const changedFieldsShown = (): unknown => {
    const changedFields = within(screen.getByRole('region', { name: 'Changed fields' }))
    return {
      headline: changedFields.getByText(/from the import\.$/u).textContent,
      fields: changedFields.getAllByRole('listitem').map((field) => ({
        text: field.textContent,
        take: within(field).getByRole<HTMLInputElement>('checkbox').getAttribute('aria-label'),
        taken: within(field).getByRole<HTMLInputElement>('checkbox').checked,
      })),
    }
  }

  it('lists each field the import differs on, with its two values and whether the merge takes it', () => {
    renderSheet(reviewOfTyraFillingGaps(), 'Tyra')

    expect(changedFieldsShown()).toEqual({
      headline: 'Takes 1 of 2 fields from the import.',
      fields: [
        {
          text: 'birthDateTakeExisting1991-03-04Imported1990-01-02',
          take: 'Take birthDate',
          taken: false,
        },
        {
          text: 'genderTakeExistingNot recordedImportedfemale',
          take: 'Take gender',
          taken: true,
        },
      ],
    })
  })

  it('takes one field, and then leaves another, keeping the rest of the merge as it is', async () => {
    const { choicesMade } = renderSheet(reviewOfTyraFillingGaps(), 'Tyra')

    await userEvent.click(within(sheet()).getByRole('checkbox', { name: 'Take birthDate' }))
    const takingBoth = changedFieldsShown()
    await userEvent.click(within(sheet()).getByRole('checkbox', { name: 'Take gender' }))

    // Assert — each choice by `Equal`, since a set of fields has no one structure
    const expectedChoices = [
      RecordChoice.MergeIntoExistingRecord({
        existing: storedTyra,
        fieldsTaken: HashSet.make('gender', 'birthDate'),
      }),
      RecordChoice.MergeIntoExistingRecord({
        existing: storedTyra,
        fieldsTaken: HashSet.make('birthDate'),
      }),
    ]
    expect({
      choicesAreAsExpected: Arr.zipWith(choicesMade, expectedChoices, Equal.equals),
      takingBoth,
      takingBirthDate: changedFieldsShown(),
    }).toMatchObject({
      choicesAreAsExpected: [true, true],
      takingBoth: {
        headline: 'Takes 2 of 2 fields from the import.',
        fields: [{ taken: true }, { taken: true }],
      },
      takingBirthDate: {
        headline: 'Takes 1 of 2 fields from the import.',
        fields: [{ taken: true }, { taken: false }],
      },
    })
  })

  it('says no field is taken once none is, and shows no changed fields for a record that merges into none', async () => {
    renderSheet(reviewOfTyraFillingGaps(), 'Tyra')

    await userEvent.click(within(sheet()).getByRole('checkbox', { name: 'Take gender' }))
    const takingNone = changedFieldsShown()
    await userEvent.click(option('Save as a new record'))

    expect({ takingNone, onceSavedAsNew: section('Changed fields') }).toMatchObject({
      takingNone: { headline: 'No fields taken from the import.' },
      onceSavedAsNew: null,
    })
  })

  it('shows no changed fields for a merge into an existing record the import does not differ from', () => {
    renderSheet(asRead(), 'Dr Ames')

    expect({
      chosen: option('Use this existing record').checked,
      changedFields: section('Changed fields'),
    }).toEqual({ chosen: true, changedFields: null })
  })
})

describe('RecordSheet referrers', () => {
  it('says how many records reference a record, by their type and field', () => {
    renderSheet(asRead(), 'U0')

    expect({
      referencedBy: itemsOf('Referenced by'),
      referencingRecords: section('Referencing records'),
    }).toEqual({ referencedBy: ['Observation.subject1'], referencingRecords: null })
  })

  it('shows no referrers for a record nothing references', () => {
    renderSheet(asRead(), 'Rx 1')

    expect(section('Referenced by')).toBeNull()
  })

  it('lists the records that reference a Patient not added, and warns that their subject is no linked Patient record', async () => {
    renderSheet(asRead(), 'U0')

    await userEvent.click(option("Don't add"))

    expect({
      warning: within(screen.getByRole('region', { name: 'Referencing records' }))
        .getByRole('status')
        .querySelector('p')?.textContent,
      referencingRecords: itemsOf('Referencing records'),
    }).toEqual({
      warning: 'Warning: 1 record will have a subject with no linked Patient record.',
      referencingRecords: ['Weight 0subject.display “U0 Other”, no reference value'],
    })
  })

  it('counts a record that references a Patient by its provisional literal alone the same in On import, Referencing records and Referenced by', () => {
    // Arrange — the weight names Pat by the literal Pat was placed under, not by an identifier
    const pat = incomingRecordOf(
      { resourceType: 'Patient', name: [{ family: 'Park', given: ['Pat'] }] },
      'Pat'
    )
    const weightOfPat = incomingRecordOf(
      {
        resourceType: 'Observation',
        status: 'final',
        code: { text: 'Weight' },
        subject: { reference: Arr.headNonEmpty(pat.provisionalLiterals) },
      },
      'Weight'
    )
    const entryOf = (record: typeof pat, choice: RecordChoice.Type): PlanEntry.Type =>
      PlanEntry.make(record, Suggestion.make(Option.some(choice), Suggestion.NoMatch()))

    // Act
    renderSheet(
      reviewedPlanOf(
        planOfEntries([
          entryOf(pat, RecordChoice.DontAdd()),
          entryOf(weightOfPat, RecordChoice.SaveAsNewRecord()),
        ])
      ),
      'Pat'
    )

    // Assert
    expect({
      onImport: optionsShown().map(({ name, description }) => [name, description.at(-1)]),
      warning: within(screen.getByRole('region', { name: 'Referencing records' }))
        .getByRole('status')
        .querySelector('p')?.textContent,
      referencedBy: itemsOf('Referenced by'),
    }).toEqual({
      onImport: [
        ['Use this existing record', 'Select an existing record.'],
        ['Save as a new record', '1 record will reference the new record.'],
        ["Don't add", 'Not written. 1 record keeps the display “Pat Park” with no reference.'],
      ],
      warning: 'Warning: 1 record will have a subject with no linked Patient record.',
      referencedBy: ['Observation.subject1'],
    })
  })
})

describe('RecordSheet references', () => {
  it('lists each reference a record makes, by its field and the type it names, with what became of that record', () => {
    renderSheet(asRead(), 'Rx 1')

    expect(itemsOf('References')).toEqual([
      'subject → PatientTyra BanksUpdated',
      'requester → PractitionerBo BellNew',
    ])
  })

  it('shows the record a reference names in the same sheet, with focus on its title', async () => {
    renderSheet(asRead(), 'Rx 1')

    await userEvent.click(
      within(screen.getByRole('region', { name: 'References' })).getByRole('button', {
        name: /Tyra Banks/u,
      })
    )

    const title = within(sheet()).getByRole('heading', { level: 3 })
    expect({
      type: within(sheet()).getByRole('heading', { level: 2 }).textContent,
      title: title.textContent,
      titleHasFocus: document.activeElement === title,
      references: section('References'),
    }).toEqual({ type: 'Patient', title: 'Tyra Banks', titleHasFocus: true, references: null })
  })

  it('lists a reference that names no record of the import as a plain row, saying when it keeps its display alone', () => {
    // Arrange — a weight whose subject is a display alone and whose performer is a record outside the import
    const review = reviewedPlanOf(
      planOfEntries([
        PlanEntry.make(
          incomingRecordOf(
            {
              resourceType: 'Observation',
              status: 'final',
              code: { text: 'Weight' },
              subject: { display: 'Somebody' },
              performer: [{ reference: 'Practitioner/elsewhere' }],
            },
            'Weight'
          ),
          Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
        ),
      ])
    )

    renderSheet(review, 'Weight')

    expect({
      references: itemsOf('References'),
      buttons: within(screen.getByRole('region', { name: 'References' })).queryAllByRole('button')
        .length,
    }).toEqual({
      references: ['performer → PractitionerPractitioner/elsewhere', 'subjectSomebodyDisplay only'],
      buttons: 0,
    })
  })
})

describe('RecordSheet edit', () => {
  /** The editor's dialog, open over the sheet. */
  const editor = (): HTMLElement => screen.getByRole('dialog', { name: 'Edit JSON' })

  /** The editor's text field. */
  const editorText = (): HTMLTextAreaElement =>
    within(editor()).getByLabelText<HTMLTextAreaElement>('Record JSON')

  /** Replace the editor's text with `text`, pasted. */
  const replaceEditorTextWith = async (text: string): Promise<void> => {
    await userEvent.clear(editorText())
    await userEvent.click(editorText())
    await userEvent.paste(text)
  }

  /** The confirm Remove edit asks, open over the sheet. */
  const removeEditConfirm = (): HTMLElement =>
    screen.getByRole('dialog', { name: 'Remove your edit?' })

  /** Remove edit by the links into the editor, confirmed. */
  const removeEditConfirmed = async (): Promise<void> => {
    await userEvent.click(within(links()).getByRole('button', { name: 'Remove edit' }))
    await userEvent.click(within(removeEditConfirm()).getByRole('button', { name: 'Remove edit' }))
  }

  /** The sheet's links into the editor. */
  const links = (): HTMLElement =>
    Option.getOrThrow(
      Option.fromNullable(
        screen.getByRole('button', { name: /^(Edit JSON|Change edit)$/u }).parentElement
      )
    )

  /** The sheet's chips and its links into the editor, as they read. */
  const editShown = (): unknown => ({
    chips: ['Changed', 'Edited'].filter((chip) => within(sheet()).queryByText(chip) !== null),
    links: ['Edit JSON', 'Change edit', 'Remove edit'].filter(
      (name) => within(sheet()).queryByRole('button', { name }) !== null
    ),
  })

  it('opens the editor over the sheet on the record as it is written, keeps an edit, and says the record is edited', async () => {
    const { editsMade } = renderSheet(asRead(), 'Dr Bell')
    const before = editShown()

    await userEvent.click(screen.getByRole('button', { name: 'Edit JSON' }))
    const seeded = editorText().value
    await replaceEditorTextWith(seeded.replace('"Bell"', '"Belle"'))
    await userEvent.click(within(editor()).getByRole('button', { name: 'Keep edit' }))

    expect({
      before,
      seededWith: [seeded.includes('"resourceType": "Practitioner"'), seeded.includes('"Bell"')],
      edits: editsMade.map(Option.map((edit) => JSON.stringify(edit).includes('"Belle"'))),
      title: within(sheet()).getByRole('heading', { level: 3 }).textContent,
      after: editShown(),
      focusOn: document.activeElement?.textContent,
    }).toEqual({
      before: { chips: [], links: ['Edit JSON'] },
      seededWith: [true, true],
      edits: [Option.some(true)],
      title: 'Bo Belle',
      after: { chips: ['Edited'], links: ['Change edit', 'Remove edit'] },
      focusOn: 'Change edit',
    })
  })

  it('changes an edit from where it stands, and removes it, with focus on the link left', async () => {
    const { editsMade } = renderSheet(asRead(), 'Dr Bell')
    await userEvent.click(screen.getByRole('button', { name: 'Edit JSON' }))
    await replaceEditorTextWith(editorText().value.replace('"Bell"', '"Belle"'))
    await userEvent.click(within(editor()).getByRole('button', { name: 'Keep edit' }))

    await userEvent.click(screen.getByRole('button', { name: 'Change edit' }))
    const seededAgain = editorText().value.includes('"Belle"')
    await userEvent.click(within(editor()).getByRole('button', { name: 'Cancel' }))
    await removeEditConfirmed()

    expect({
      seededAgain,
      edits: editsMade.map(Option.isSome),
      title: within(sheet()).getByRole('heading', { level: 3 }).textContent,
      shown: editShown(),
      focusOn: document.activeElement?.textContent,
    }).toEqual({
      seededAgain: true,
      edits: [true, false],
      title: 'Bo Bell',
      shown: { chips: [], links: ['Edit JSON'] },
      focusOn: 'Edit JSON',
    })
  })

  it('keeps the editor open on text that is not JSON, saying why, and edits nothing', async () => {
    const { editsMade } = renderSheet(asRead(), 'Dr Bell')
    await userEvent.click(screen.getByRole('button', { name: 'Edit JSON' }))

    await replaceEditorTextWith('{ not json')
    await userEvent.click(within(editor()).getByRole('button', { name: 'Keep edit' }))

    expect({
      alerts: within(editor()).getAllByRole('alert').length,
      edits: editsMade.length,
    }).toEqual({ alerts: 1, edits: 0 })
  })

  it('keeps nothing when the text is kept as it was', async () => {
    const { editsMade } = renderSheet(asRead(), 'Dr Bell')
    await userEvent.click(screen.getByRole('button', { name: 'Edit JSON' }))

    await userEvent.click(within(editor()).getByRole('button', { name: 'Keep edit' }))

    expect({ edits: editsMade.length, shown: editShown() }).toEqual({
      edits: 0,
      shown: { chips: [], links: ['Edit JSON'] },
    })
  })

  /** A stored Tyra with a phone number the import does not carry, another birth date and no gender. */
  const storedTyraWithPhone = storedOf({
    ...tyraWire({ birthDate: '1991-03-04', telecom: [{ system: 'phone', value: '555-0100' }] }),
    id: 's-1',
  })

  /** The review of Tyra alone, found by identifier as {@link storedTyraWithPhone}, which her suggestion merges her into, taking her gender. */
  const reviewOfTyraIntoStoredWithPhone = (): Review =>
    reviewOfMatch(tyra, storedTyraWithPhone, (found) =>
      Suggestion.make(
        Option.some(
          RecordChoice.mergeFillingGaps(storedTyraWithPhone, [
            Difference.FillsGap({ field: 'gender' }),
          ])
        ),
        reasonHoldingMatchesOf(found, { differences: TYRA_DIFFERENCES })
      )
    )

  /** The editor's text, parsed. */
  const editorJson = (): unknown => JSON.parse(editorText().value)

  it('opens the editor of a merge on what the merge writes, under the existing record’s id, and keeps nothing when it is kept as it was', async () => {
    const { editsMade } = renderSheet(reviewOfTyraIntoStoredWithPhone(), 'Tyra')
    await userEvent.click(screen.getByRole('button', { name: 'Edit JSON' }))
    const seeded = editorJson()
    const line = within(editor()).queryByText(
      "Written as is over the existing record. Its resourceType, id and identifiers can't be changed."
    )

    await userEvent.click(within(editor()).getByRole('button', { name: 'Keep edit' }))

    expect({ seeded, hasLine: line !== null, edits: editsMade.length }).toEqual({
      seeded: {
        ...tyraWire({
          birthDate: '1991-03-04',
          gender: 'female',
          telecom: [{ system: 'phone', value: '555-0100' }],
        }),
        id: 's-1',
      },
      hasLine: true,
      edits: 0,
    })
  })

  it('keeps an edit of a merge with every field only the existing record holds, and its id', async () => {
    const { editsMade } = renderSheet(reviewOfTyraIntoStoredWithPhone(), 'Tyra')
    await userEvent.click(screen.getByRole('button', { name: 'Edit JSON' }))

    await replaceEditorTextWith(editorText().value.replace('"1991-03-04"', '"1990-01-02"'))
    await userEvent.click(within(editor()).getByRole('button', { name: 'Keep edit' }))

    expect(editsMade).toEqual([
      Option.some(
        storedOf({
          ...tyraWire({ gender: 'female', telecom: [{ system: 'phone', value: '555-0100' }] }),
          id: 's-1',
        })
      ),
    ])
  })

  it('says what an edit of a record saved as new is written over', async () => {
    renderSheet(asRead(), 'Dr Bell')

    await userEvent.click(screen.getByRole('button', { name: 'Edit JSON' }))

    expect(
      within(editor()).queryByText(
        "Saved as is, in place of the record read from the file. Its resourceType and identifiers can't be changed."
      )
    ).not.toBeNull()
  })

  it('disables Edit JSON while the files are read again', () => {
    renderSheet(asRead(), 'Dr Bell', true)

    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Edit JSON' }).disabled).toBe(true)
  })

  it('disables Change edit while the files are read again, and leaves Remove edit, which moves focus to the title', async () => {
    const review = asRead()
    const key = keyOf(review, 'Dr Bell')
    const { record } = Option.getOrThrow(ImportPlan.get(review.plan, key))
    const edited = afterEvent(
      review,
      ReviewMachine.Event.RecordEditSet({
        key,
        edit: Option.some(IncomingResource.resourceOf(record)),
      })
    )

    renderSheet(edited, 'Dr Bell', true)
    const disabled = ['Change edit', 'Remove edit'].map(
      (name) => screen.getByRole<HTMLButtonElement>('button', { name }).disabled
    )
    await removeEditConfirmed()

    expect({ disabled, focusOn: document.activeElement?.tagName }).toEqual({
      disabled: [true, false],
      focusOn: 'H3',
    })
  })

  it('asks before Remove edit takes an edit away, and keeps it on Cancel', async () => {
    const { editsMade } = renderSheet(asRead(), 'Dr Bell')
    await userEvent.click(screen.getByRole('button', { name: 'Edit JSON' }))
    await replaceEditorTextWith(editorText().value.replace('"Bell"', '"Belle"'))
    await userEvent.click(within(editor()).getByRole('button', { name: 'Keep edit' }))

    await userEvent.click(within(links()).getByRole('button', { name: 'Remove edit' }))
    const asked = within(removeEditConfirm()).getByText('What you typed will be lost.')
    await userEvent.click(within(removeEditConfirm()).getByRole('button', { name: 'Cancel' }))

    expect({
      asked: asked.textContent,
      edits: editsMade.map(Option.isSome),
      shown: editShown(),
    }).toEqual({
      asked: 'What you typed will be lost.',
      edits: [true],
      shown: { chips: ['Edited'], links: ['Change edit', 'Remove edit'] },
    })
  })

  it('shows an edited merge’s changed fields read only under the edit, and Remove edit there brings back the fields ticked, with focus on the first', async () => {
    const { editsMade } = renderSheet(reviewOfTyraFillingGaps(), 'Tyra')
    await userEvent.click(screen.getByRole('button', { name: 'Edit JSON' }))
    await replaceEditorTextWith(editorText().value.replace('"female"', '"other"'))
    await userEvent.click(within(editor()).getByRole('button', { name: 'Keep edit' }))
    const changedFields = (): HTMLElement => screen.getByRole('region', { name: 'Changed fields' })
    const edited = {
      line:
        within(changedFields()).queryByText("Your edit decides this record's content.") !== null,
      headline: within(changedFields()).queryByText(/from the import\.$/u),
      checkboxes: within(changedFields()).queryAllByRole('checkbox').length,
      fields: within(changedFields())
        .getAllByRole('listitem')
        .map((field) => field.textContent),
    }

    await userEvent.click(within(changedFields()).getByRole('button', { name: 'Remove edit' }))
    await userEvent.click(within(removeEditConfirm()).getByRole('button', { name: 'Remove edit' }))

    expect({
      edited,
      edits: editsMade.map(Option.isSome),
      focusOn: document.activeElement?.getAttribute('aria-label'),
      ticks: within(changedFields())
        .getAllByRole<HTMLInputElement>('checkbox')
        .map((checkbox) => [checkbox.getAttribute('aria-label'), checkbox.checked]),
    }).toEqual({
      edited: {
        line: true,
        headline: null,
        checkboxes: 0,
        fields: ['genderExistingNot recordedImportedother'],
      },
      edits: [true, false],
      focusOn: 'Take birthDate',
      ticks: [
        ['Take birthDate', false],
        ['Take gender', true],
      ],
    })
  })

  it('shows a field an edited merge removes after those it writes, the existing value under Removed', async () => {
    renderSheet(reviewOfTyraFillingGaps(), 'Tyra')
    await userEvent.click(screen.getByRole('button', { name: 'Edit JSON' }))
    await replaceEditorTextWith(editorText().value.replace(/"birthDate": "1991-03-04",\s*/u, ''))
    await userEvent.click(within(editor()).getByRole('button', { name: 'Keep edit' }))
    const changedFields = screen.getByRole('region', { name: 'Changed fields' })

    expect(
      within(changedFields)
        .getAllByRole('listitem')
        .map((field) => field.textContent)
    ).toEqual(['genderExistingNot recordedImportedfemale', 'birthDateRemoved1991-03-04'])
  })

  it('moves focus to the title once Remove edit leaves the record differing on no field', async () => {
    const storedAsRead = storedOf({ ...tyraWire({ gender: 'female' }), id: 's-same' })
    renderSheet(
      reviewOfMatch(tyra, storedAsRead, (found) =>
        Suggestion.make(
          Option.some(RecordChoice.mergeTakingNoField(storedAsRead)),
          reasonHoldingMatchesOf(found)
        )
      ),
      'Tyra'
    )
    await userEvent.click(screen.getByRole('button', { name: 'Edit JSON' }))
    await replaceEditorTextWith(editorText().value.replace('"female"', '"other"'))
    await userEvent.click(within(editor()).getByRole('button', { name: 'Keep edit' }))
    const changedFields = (): HTMLElement | null =>
      screen.queryByRole('region', { name: 'Changed fields' })
    const shownWhileEdited = changedFields() !== null

    await userEvent.click(
      within(changedFields() ?? sheet()).getByRole('button', { name: 'Remove edit' })
    )
    await userEvent.click(within(removeEditConfirm()).getByRole('button', { name: 'Remove edit' }))

    expect({
      shownWhileEdited,
      shownAfter: changedFields() !== null,
      focusOn: document.activeElement?.tagName,
    }).toEqual({ shownWhileEdited: true, shownAfter: false, focusOn: 'H3' })
  })
})

describe('RecordSheet of merged records', () => {
  /** The sheet of the record of `plan` under `key`, which follows a link to another record. */
  const renderSheetIn = (plan: ImportPlan.Type, key: RecordKey.Type): void => {
    const review = reviewedPlanOf(plan)
    const Sheet = (): JSX.Element => {
      const [activeKey, setActiveKey] = useState(key)
      const [actions] = useState(() => importActionsOf())
      const referencedRecords = useMemo(
        () =>
          PlanPageMemo.referencedRecordsOf(
            PlanPageMemo.emptyWithReadAt(review.readAt),
            review.resolution
          ),
        []
      )
      return (
        <PlanContexts actions={actions}>
          <RecordSheet
            review={review}
            referencedRecords={referencedRecords}
            resolved={Option.getOrThrow(OnePerRecord.get(review.resolution, activeKey))}
            isReadingAgain={false}
            switchActiveRecord={setActiveKey}
            onClosed={vi.fn()}
          />
        </PlanContexts>
      )
    }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Sheet />
      </QueryClientProvider>
    )
  }

  it('shows a merged record as combined into its kept record, says where it goes, and offers no edit but says where to edit', () => {
    const { merged, plan } = combinedPairOf(Option.some(RecordChoice.SaveAsNewRecord()))

    renderSheetIn(plan, RecordKeyed.keyOf(merged))

    expect({
      firstOption: optionsShown()[0],
      otherOptions: optionsShown()
        .slice(1)
        .map(({ name, checked }) => [name, checked]),
      editLinks: within(sheet()).queryAllByRole('button', { name: /Edit JSON|Change edit/u })
        .length,
      saysWhereToEdit: sheet().textContent.includes(EDIT_KEPT_RECORD_LINE),
    }).toEqual({
      firstOption: {
        name: 'Combine into this imported record',
        checked: true,
        disabled: false,
        description: [
          'Combined into Tyra Banks from a.har, which is saved as new. Choose another option to take this record out of the combination.',
        ],
      },
      otherOptions: [
        ['Use this existing record', false],
        ['Save as a new record', false],
        ["Don't add", false],
      ],
      editLinks: 0,
      saysWhereToEdit: true,
    })
  })

  it('follows a merged record’s one link, to its kept record, where to edit, and lists there the records combined into it and the files of them all', async () => {
    const { merged, plan } = combinedPairOf(Option.some(RecordChoice.SaveAsNewRecord()))
    renderSheetIn(plan, RecordKeyed.keyOf(merged))
    /** The sheet's links that name a record. */
    const recordLinks = (): readonly (string | null)[] =>
      within(sheet())
        .queryAllByRole('button', { name: /Tyra Banks from/u })
        .map((link) => link.textContent)

    /** The files the sheet's heading says its record is from. */
    const filesInHeading = (): string | null | undefined =>
      within(sheet()).getByRole('heading', { level: 3 }).parentElement?.nextElementSibling
        ?.textContent

    const linksOfMerged = recordLinks()
    const filesOfMerged = filesInHeading()
    await userEvent.click(within(sheet()).getByRole('button', { name: 'Tyra Banks from a.har' }))
    const recordsCombinedIntoIt = within(
      screen.getByRole('region', { name: 'Combined into this record' })
    )

    expect({
      linksOfMerged,
      filesOfMerged,
      linksOfKept: recordLinks(),
      filesOfKept: filesInHeading(),
      mergedRecordsListed: recordsCombinedIntoIt
        .getAllByRole('listitem')
        .map((item) => item.textContent),
      keptHasEditLink: within(sheet()).queryAllByRole('button', { name: 'Edit JSON' }).length,
    }).toEqual({
      linksOfMerged: ['Tyra Banks from a.har'],
      filesOfMerged: 'b.har',
      linksOfKept: [],
      filesOfKept: 'a.har and b.har',
      mergedRecordsListed: ['Tyra Banks from b.har'],
      keptHasEditLink: 1,
    })
  })
})
