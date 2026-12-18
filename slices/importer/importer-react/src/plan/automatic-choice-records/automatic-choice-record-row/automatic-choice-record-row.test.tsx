import { cleanup, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  Difference,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordWithCandidates,
  Suggestion,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import { computeAccessibleName } from 'dom-accessibility-api'
import { Array as Arr, Option } from 'effect'
import type * as React from 'react'
import { createRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import type { ImportActions } from '../../../use-import-machine.ts'
import { renderInPlanContexts } from '../../plan-contexts.test-helpers.tsx'
import {
  automaticChoiceRowsOf,
  countingMinter,
  incomingRecordOf,
  planOfEntries,
  tyraWire,
  reviewedPlanOf,
  storedOf,
} from '../../plan.test-helpers.ts'
import { rendersOf } from '../../render-counts.test-helpers.ts'
import {
  AutomaticChoiceRecordRow,
  type AutomaticChoiceRecordRowProps,
} from './automatic-choice-record-row.tsx'

vi.mock('react', async (importOriginal) => {
  const { withCountedMemo } = await import('../../render-counts.test-helpers.ts')
  return withCountedMemo(await importOriginal<typeof React>())
})

/** Tyra's Patient as `a.har` brings it, giving her a gender. */
const tyra = incomingRecordOf(tyraWire({ gender: 'female' }), 'Patient/pat-7')

/** A stored Tyra with no gender. */
const stored = storedOf({ ...tyraWire(), id: 's-1' })

/** Tyra suggested `suggestion`, found by identifier as `stored` when `isFound`. */
const entryOf = (suggestion: Suggestion.Type, isFound: boolean): PlanEntry.Type =>
  PlanEntry.make(
    RecordWithCandidates.make(countingMinter(), {
      record: tyra,
      searchResult: isFound
        ? ResourceMatch.ExactMatches({ resources: [stored] })
        : ResourceMatch.NothingFound(),
      serverRecordUnderDerivedId: Option.none(),
    }),
    suggestion
  )

/**
 * The row of `entry`, alone in its plan, rendered under the page's contexts.
 * It gives the actions and `openRecord` those hold, its props, and a function
 * that renders it again with `props` under the same contexts.
 */
const renderRow = (
  entry: PlanEntry.Type
): {
  readonly makeChoice: ReturnType<typeof vi.fn<ImportActions['makeChoice']>>
  readonly resetChoices: ReturnType<typeof vi.fn<ImportActions['resetChoices']>>
  readonly openRecord: ReturnType<typeof vi.fn<(key: RecordKey.Type) => void>>
  readonly props: AutomaticChoiceRecordRowProps
  readonly renderAgain: (props: AutomaticChoiceRecordRowProps) => void
} => {
  const plan = planOfEntries([entry])
  const reviewed = reviewedPlanOf(plan)
  const row = Option.getOrThrow(Arr.head(automaticChoiceRowsOf(reviewed)))
  const makeChoice = vi.fn<ImportActions['makeChoice']>()
  const resetChoices = vi.fn<ImportActions['resetChoices']>()
  const openRecord = vi.fn<(key: RecordKey.Type) => void>()
  const props: AutomaticChoiceRecordRowProps = {
    row,
    openExistingRecordPicker: vi.fn(),
    fallbackFocus: createRef(),
  }
  const { rerender } = renderInPlanContexts(<AutomaticChoiceRecordRow {...props} />, {
    actions: { makeChoice, resetChoices },
    openRecord,
  })
  const renderAgain = (againProps: AutomaticChoiceRecordRowProps): void => {
    rerender(<AutomaticChoiceRecordRow {...againProps} />)
  }
  return { makeChoice, resetChoices, openRecord, props, renderAgain }
}

/** The row's choice. */
const choice = (): HTMLSelectElement =>
  screen.getByRole<HTMLSelectElement>('combobox', { name: 'On import: Tyra Banks' })

/** The label of the option the row's choice selects. */
const selectedLabel = (): string | null | undefined => choice().selectedOptions[0]?.textContent

/** The labels of the row's options. */
const optionLabels = (): readonly (string | null)[] =>
  [...choice().options].map((option) => option.textContent)

afterEach(cleanup)

describe('AutomaticChoiceRecordRow', () => {
  it('offers a new record its two choices and a link to use an existing record, selects its suggestion, has no chip or Reset, and opens its record’s sheet from its text', async () => {
    const { openRecord } = renderRow(
      entryOf(
        Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch()),
        false
      )
    )

    expect(optionLabels()).toEqual(['Save as a new record', "Don't add"])
    expect(selectedLabel()).toBe('Save as a new record')
    expect(screen.queryByText('Changed')).toBeNull()
    expect(screen.getAllByRole('button').map((button) => computeAccessibleName(button))).toEqual([
      'Tyra Banks1990-01-02 · femalea.har · New · no match',
      'Use existing…',
    ])

    // Its chevron is hidden, so the button is named by its text alone.
    await userEvent.click(
      screen.getByRole('button', { name: 'Tyra Banks1990-01-02 · femalea.har · New · no match' })
    )

    expect(openRecord.mock.calls).toEqual([[tyra.key]])
  })

  it('selects an identifier match’s update, and chooses another option', async () => {
    const { makeChoice } = renderRow(
      entryOf(
        Suggestion.make(
          Option.some(
            RecordChoice.mergeFillingGaps(stored, [Difference.FillsGap({ field: 'gender' })])
          ),
          Suggestion.OneIdentityMatch({
            differences: [Difference.FillsGap({ field: 'gender' })],
            identifiersAdded: [],
          })
        ),
        true
      )
    )

    expect(optionLabels()).toEqual(['Use Tyra Banks, updated', 'Save as a new record', "Don't add"])
    expect(screen.getByRole('button', { name: 'Choose another existing record…' })).toBeDefined()
    expect(selectedLabel()).toBe('Use Tyra Banks, updated')
    expect(screen.getByText('a.har · Identifier match · 1 field differs')).toBeDefined()

    await userEvent.selectOptions(choice(), "Don't add")

    expect(makeChoice.mock.calls).toEqual([[[tyra.key], RecordChoice.DontAdd()]])
  })

  it('marks a changed row and resets it, focus on its choice once the reset is made', async () => {
    const { resetChoices } = renderRow(
      PlanEntry.withChoice(
        entryOf(
          Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch()),
          false
        ),
        RecordChoice.DontAdd()
      )
    )

    expect(selectedLabel()).toBe("Don't add")
    expect(screen.getByText('Changed')).toBeDefined()

    resetChoices.mockResolvedValue('Changed')
    await userEvent.click(screen.getByRole('button', { name: 'Reset' }))

    expect({
      reset: resetChoices.mock.calls.map(([keys]) => keys),
      focused: document.activeElement === choice(),
    }).toEqual({ reset: [[tyra.key]], focused: true })
  })

  it('marks an edited row beside its Changed chip, and offers Reset for its choice alone', () => {
    const suggestedNew = entryOf(
      Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch()),
      false
    )
    const edited = PlanEntry.withEdit(
      suggestedNew,
      Option.some(RecordReviewed.reviewedResourceOf(suggestedNew))
    )
    /** The row's chips and whether it offers Reset. */
    const marks = (): unknown => ({
      chips: ['Changed', 'Edited'].filter((chip) => screen.queryByText(chip) !== null),
      hasReset: screen.queryByRole('button', { name: 'Reset' }) !== null,
    })

    renderRow(edited)
    const editedOnly = marks()
    cleanup()
    renderRow(
      PlanEntry.withEdit(
        PlanEntry.withChoice(suggestedNew, RecordChoice.DontAdd()),
        Option.some(RecordReviewed.reviewedResourceOf(suggestedNew))
      )
    )

    expect([editedOnly, marks()]).toEqual([
      { chips: ['Edited'], hasReset: false },
      { chips: ['Changed', 'Edited'], hasReset: true },
    ])
  })

  it('is not rendered again with its parent while its props are unchanged, and is once one changes', () => {
    // Arrange
    const { props, renderAgain } = renderRow(
      entryOf(
        Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch()),
        false
      )
    )
    const before = rendersOf(AutomaticChoiceRecordRow)

    // Act — its parent renders it again with the same props, then with a new openExistingRecordPicker
    renderAgain({ ...props })
    const afterSameProps = rendersOf(AutomaticChoiceRecordRow)
    renderAgain({ ...props, openExistingRecordPicker: vi.fn() })

    // Assert
    expect([afterSameProps - before, rendersOf(AutomaticChoiceRecordRow) - afterSameProps]).toEqual(
      [0, 1]
    )
  })
})
