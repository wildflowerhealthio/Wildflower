import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import type * as FhirR4React from '@wildflowerhealthio/fhir-r4-react'
import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  Difference,
  MatchedRecord,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { type Review, ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Equal, Option } from 'effect'
import { type JSX, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { ImportActions } from '../use-import-machine.ts'
import { generatedBatchOf } from './generated-batch.test-helpers.ts'
import {
  countingMinter,
  incomingRecordOf,
  planOfEntries,
  probableMatch,
  reviewedPlanOf,
  storedOf,
  tyraWire,
} from './plan.test-helpers.ts'
import { RecordSheet } from './record-sheet.tsx'

/**
 * Covers a record's sheet: what it shows of a record suggested new and of
 * an identifier match, the choice each option makes, the option its
 * suggestion chose, the existing record named whether or not it is used,
 * the update checkbox's three states, the link into the
 * existing-record picker for a type an existing-record query can be made
 * for and none for a type with no query, the Details, and how it closes.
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

/** The key of the record of `review` whose copies are titled `title`. */
const keyOf = (review: Review, title: string): RecordKey.Type =>
  Option.getOrThrow(Arr.findFirst(review.plan.entries, ({ record }) => record.title === title))
    .record.key

/** What a sheet rendered by {@link renderSheet} was asked to do. */
interface RenderedSheet {
  /** Each choice made in it, in order. */
  readonly choicesMade: readonly RecordChoice.Type[]
  readonly onClosed: ReturnType<typeof vi.fn<() => void>>
}

/**
 * The sheet of the record of `initial` titled `title`, over a review it
 * holds, which the choices made in it step as the Review machine does.
 */
const renderSheet = (initial: Review, title: string): RenderedSheet => {
  const key = keyOf(initial, title)
  const choicesMade: RecordChoice.Type[] = []
  const onClosed = vi.fn<() => void>()
  const Sheet = (): JSX.Element => {
    const [review, setReview] = useState(initial)
    const [actions] = useState((): Pick<ImportActions, 'makeChoice' | 'pickExistingRecord'> => ({
      makeChoice: (keys, choice) => {
        choicesMade.push(choice)
        setReview((current) =>
          afterEvent(current, ReviewMachine.Event.ChoiceMade({ keys: [...keys], choice }))
        )
      },
      pickExistingRecord: (pickedFor, existing) => {
        setReview((current) =>
          afterEvent(
            current,
            ReviewMachine.Event.ExistingRecordPicked({ key: pickedFor, existing })
          )
        )
      },
    }))
    return (
      <RecordSheet
        review={review}
        resolved={Option.getOrThrow(
          Arr.findFirst(review.resolution, ({ entry }) => Equal.equals(entry.record.key, key))
        )}
        importInFlight={false}
        makeChoice={actions.makeChoice}
        pickExistingRecord={actions.pickExistingRecord}
        onClosed={onClosed}
      />
    )
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Sheet />
    </QueryClientProvider>
  )
  return { choicesMade, onClosed }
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

/** The review of a plan of the one record `record`, found by identifier as `stored` and suggested `suggestion`. */
const reviewOfMatch = (
  record: typeof tyra,
  stored: typeof storedTyra,
  suggestion: Suggestion.Type
): Review =>
  reviewedPlanOf(
    planOfEntries([
      PlanEntry.make(
        MatchedRecord.make(countingMinter(), {
          record,
          candidates: [{ resource: stored, grade: 'certain', by: 'identifier' }],
          serverRecordUnderDerivedId: Option.none(),
        }),
        suggestion
      ),
    ])
  )

/** A stored Patient who only looks like Tyra, a `possible` match by name. */
const lookAlikeTyra = storedOf({ ...tyraWire({ birthDate: '1985-05-06' }), id: 's-look-alike' })

/**
 * The review of a plan of Tyra alone: {@link lookAlikeTyra} found by name,
 * listed ahead of {@link storedTyra} stored under her derived id, which her
 * suggestion merges her into, filling its gap; `chosen` is the reviewer's choice, when any.
 */
const reviewOfTyraUnderDerivedId = (chosen: Option.Option<RecordChoice.Type>): Review => {
  const suggested = PlanEntry.make(
    MatchedRecord.make(countingMinter(), {
      record: tyra,
      candidates: [{ resource: lookAlikeTyra, grade: 'possible', by: 'name' }],
      serverRecordUnderDerivedId: Option.some(storedTyra),
    }),
    Suggestion.make(
      Option.some(
        RecordChoice.mergeFillingGaps(storedTyra, [Difference.FillsGap({ field: 'gender' })])
      ),
      Suggestion.OneIdentifierMatch()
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
          description: ['Suggested', 'New · no match', 'Written as a new record.'],
        },
        {
          name: "Don't add",
          checked: false,
          disabled: false,
          description: ['Not written.'],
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

  it('moves between the options by the arrow keys, choosing each', async () => {
    const { choicesMade } = renderSheet(asRead(), 'Tyra')
    option('Use this existing record').focus()

    await userEvent.keyboard('{ArrowDown}{ArrowDown}')

    expect({ choicesMade, chosen: option("Don't add").checked }).toEqual({
      choicesMade: [RecordChoice.SaveAsNewRecord(), RecordChoice.DontAdd()],
      chosen: true,
    })
  })

  it('names the existing record an identifier match uses, and takes every differing field, then none, from its update checkbox', async () => {
    // Arrange — Tyra's gender fills a gap and her birth date overwrites one; her suggestion takes the gap
    const { choicesMade } = renderSheet(
      reviewOfMatch(
        tyra,
        storedTyra,
        Suggestion.make(
          Option.some(
            RecordChoice.mergeFillingGaps(storedTyra, [Difference.FillsGap({ field: 'gender' })])
          ),
          Suggestion.OneIdentifierMatch()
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
              'Identifier match · 2 fields differ',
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
        'Linked to it.',
        'Tyra Banks · existing record',
      ],
    })
  })

  it('names the existing record of a record suggested new while it is saved as new, with no Change link until it is used', async () => {
    // Arrange — Tyra, matched by name and not referenced, so suggested new
    renderSheet(
      reviewedPlanOf(
        planOfEntries([
          PlanEntry.make(
            MatchedRecord.make(countingMinter(), {
              record: tyra,
              candidates: [probableMatch(storedTyra)],
              serverRecordUnderDerivedId: Option.none(),
            }),
            Suggestion.make(
              Option.some(RecordChoice.SaveAsNewRecord()),
              Suggestion.NameMatchNotReferenced()
            )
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
            description: ['Linked to it.', 'Tyra Banks · existing record'],
          },
          {
            name: 'Save as a new record',
            checked: true,
            disabled: false,
            description: ['Suggested', 'New · not referenced', 'Written as a new record.'],
          },
        ],
        buttons: ['Close'],
      },
      onceUsed: {
        options: [
          {
            name: 'Use this existing record',
            checked: true,
            disabled: false,
            description: ['Linked to it.', 'Tyra Banks · existing record'],
          },
          {
            name: 'Save as a new record',
            checked: false,
            disabled: false,
            description: ['Suggested', 'New · not referenced', 'Written as a new record.'],
          },
        ],
        buttons: ['Close', 'Change'],
      },
    })
  })

  it('uses the existing record its suggestion merges into, not the first listed, once another option was chosen', async () => {
    // Arrange — a look-alike listed ahead of the record stored under Tyra's derived id, which her suggestion merges into
    const { choicesMade } = renderSheet(reviewOfTyraUnderDerivedId(Option.none()), 'Tyra')
    await userEvent.click(option('Save as a new record'))

    // Act
    await userEvent.click(option('Use this existing record'))

    // Assert
    expect({
      mergedInto: choicesMade.map((choice) =>
        RecordChoice.is('MergeIntoExistingRecord')(choice) ? choice.existing.id : null
      ),
      isChanged: within(sheet()).queryByText('Changed') !== null,
      description: descriptionOf(option('Use this existing record')).slice(0, 1),
    }).toEqual({ mergedInto: [null, 's-1'], isChanged: false, description: ['Suggested'] })
  })

  it('does not mark an existing record Suggested when the suggestion merges into another', () => {
    renderSheet(
      reviewOfTyraUnderDerivedId(Option.some(RecordChoice.mergeTakingNoField(lookAlikeTyra))),
      'Tyra'
    )

    expect(optionsShown().map(({ checked, description }) => [checked, description[0]])).toEqual([
      [true, 'Linked to it.'],
      [false, 'Written as a new record.'],
      [false, 'Not written.'],
    ])
  })

  it('says what each choice does to the records that reference a record that needs a decision, and why it is suggested', () => {
    renderSheet(asRead(), 'U2')

    expect(optionsShown()).toEqual([
      {
        name: 'Use this existing record',
        checked: true,
        disabled: false,
        description: [
          'Suggested',
          '1 possible match · referenced by 1 record · same name, birthDate',
          '1 record will reference it instead.',
          'U2 Other · existing record',
        ],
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
        description: ['Not written. 1 record keeps the display “U2 Other” with no reference.'],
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
      reviewOfMatch(
        weight,
        storedWeight,
        Suggestion.make(
          Option.some(RecordChoice.mergeTakingNoField(storedWeight)),
          Suggestion.OneIdentifierMatch()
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
      buttons: ['Close'],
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
