import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import {
  Difference,
  PlanEntry,
  RecordChoice,
  MatchedRecord,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, Option } from 'effect'
import type { JSX } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import type { ImportActions } from '../use-import-machine.ts'
import { PlanRecordRow, type PlanRecordRowProps } from './plan-record-row.tsx'
import * as PlanSections from './plan-sections.ts'
import {
  countingMinter,
  incomingRecordOf,
  planOfEntries,
  tyraWire,
  READ_AT,
  reviewedPlanOf,
  storedOf,
} from './plan.test-helpers.ts'
import type * as RowDetailTextModule from './row-detail-text.tsx'

/** How many times a row's detail has rendered: once per render of its row. */
const detailRenders = vi.hoisted(() => ({ count: 0 }))

vi.mock('./row-detail-text.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof RowDetailTextModule>()
  return {
    ...actual,
    RowDetailText: (props: Parameters<typeof actual.RowDetailText>[0]): JSX.Element => {
      detailRenders.count += 1
      return actual.RowDetailText(props)
    },
  }
})

/** Tyra's Patient as `a.har` brings it, giving her a gender. */
const tyra = incomingRecordOf(tyraWire({ gender: 'female' }), 'Patient/pat-7')

/** A stored Tyra with no gender. */
const stored = storedOf({ ...tyraWire(), id: 's-1' })

/** Tyra suggested `suggestion`, found by identifier as `stored` when `isFound`. */
const entryOf = (suggestion: Suggestion.Type, isFound: boolean): PlanEntry.Type =>
  PlanEntry.make(
    MatchedRecord.make(countingMinter(), {
      record: tyra,
      candidates: isFound ? [{ resource: stored, grade: 'certain', by: 'identifier' }] : [],
      serverRecordUnderDerivedId: Option.none(),
    }),
    suggestion
  )

/**
 * The row of `entry`, alone in its plan, rendered. It gives the actions it
 * was handed, its props, and a function that renders it again with `props`.
 */
const renderRow = (
  entry: PlanEntry.Type
): {
  readonly makeChoice: ReturnType<typeof vi.fn<ImportActions['makeChoice']>>
  readonly resetChoices: ReturnType<typeof vi.fn<ImportActions['resetChoices']>>
  readonly props: PlanRecordRowProps
  readonly renderAgain: (props: PlanRecordRowProps) => void
} => {
  const plan = planOfEntries([entry])
  const reviewed = reviewedPlanOf(plan)
  const row = Option.getOrThrow(
    Arr.head(
      PlanSections.sectionsOf(reviewed).flatMap(({ groups }) =>
        groups.flatMap(PlanSections.rowsOfGroup)
      )
    )
  )
  const makeChoice = vi.fn<ImportActions['makeChoice']>()
  const resetChoices = vi.fn<ImportActions['resetChoices']>()
  const props: PlanRecordRowProps = {
    row,
    now: READ_AT,
    plan,
    reasonLine: PlanSections.reasonLineOf('People', row),
    makeChoice,
    resetChoices,
    pickExistingRecord: vi.fn(),
  }
  const { rerender } = render(<PlanRecordRow {...props} />)
  const renderAgain = (againProps: PlanRecordRowProps): void => {
    rerender(<PlanRecordRow {...againProps} />)
  }
  return { makeChoice, resetChoices, props, renderAgain }
}

/** The row's choice. */
const choice = (): HTMLSelectElement =>
  screen.getByRole<HTMLSelectElement>('combobox', { name: 'On import: Tyra Banks' })

/** The labels of the row's options. */
const optionLabels = (): readonly (string | null)[] =>
  [...choice().options].map((option) => option.textContent)

afterEach(cleanup)

describe('PlanRecordRow', () => {
  it('offers a new record its two choices and a link to use an existing record, selects its suggestion, and has no chip or Reset', () => {
    renderRow(
      entryOf(
        Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch()),
        false
      )
    )

    expect(optionLabels()).toEqual(['Save as a new record', "Don't add"])
    expect(choice().value).toBe('save-as-new')
    expect(screen.queryByText('Changed')).toBeNull()
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Use existing…',
    ])
  })

  it('selects an identifier match’s update, and chooses another option', async () => {
    const { makeChoice } = renderRow(
      entryOf(
        Suggestion.make(
          Option.some(
            RecordChoice.mergeFillingGaps(stored, [Difference.FillsGap({ field: 'gender' })])
          ),
          Suggestion.OneIdentifierMatch()
        ),
        true
      )
    )

    expect(optionLabels()).toEqual(['Use Tyra Banks, updated', 'Save as a new record', "Don't add"])
    expect(screen.getByRole('button', { name: 'Choose another existing record…' })).toBeDefined()
    expect(choice().value).toBe('existing-0')
    expect(screen.getByText('a.har · Identifier match · 1 field differs')).toBeDefined()

    await userEvent.selectOptions(choice(), "Don't add")

    expect(makeChoice.mock.calls).toEqual([[[tyra.key], RecordChoice.DontAdd()]])
  })

  it('marks a changed row and resets it', async () => {
    const { resetChoices } = renderRow(
      PlanEntry.withChoice(
        entryOf(
          Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch()),
          false
        ),
        RecordChoice.DontAdd()
      )
    )

    expect(choice().value).toBe('dont-add')
    expect(screen.getByText('Changed')).toBeDefined()

    await userEvent.click(screen.getByRole('button', { name: 'Reset' }))

    expect(resetChoices.mock.calls).toEqual([[[tyra.key]]])
  })

  it('is not rendered again with its parent while its props are unchanged, and is once one changes', () => {
    // Arrange
    const { props, renderAgain } = renderRow(
      entryOf(
        Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch()),
        false
      )
    )
    const before = detailRenders.count

    // Act — its parent renders it again with the same props, then with a new makeChoice
    renderAgain({ ...props })
    const afterSameProps = detailRenders.count
    renderAgain({ ...props, makeChoice: vi.fn() })

    // Assert
    expect([afterSameProps - before, detailRenders.count - afterSameProps]).toEqual([0, 1])
  })
})
