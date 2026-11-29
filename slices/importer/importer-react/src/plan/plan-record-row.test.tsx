import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import {
  Difference,
  PlannedRecord,
  RecordChoice,
  MatchedRecord,
  Suggestion,
} from '@wildflowerhealthio/importer-core'
import { Array as Arr, Option } from 'effect'
import { type JSX, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { PlanRecordRow } from './plan-record-row.tsx'
import * as PlanSections from './plan-sections.ts'
import {
  incomingRecordOf,
  planOfRecords,
  reviewedPlanOf,
  storedOf,
  tyraWire,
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
const plannedOf = (suggestion: Suggestion.Type, isFound: boolean): PlannedRecord.Type =>
  PlannedRecord.make(
    MatchedRecord.make({
      record: tyra,
      candidates: isFound ? [{ resource: stored, grade: 'certain', by: 'identifier' }] : [],
      serverRecordUnderDerivedId: Option.none(),
    }),
    suggestion
  )

/** The row of `planned`, alone in its plan. */
const rowOf = (planned: PlannedRecord.Type): PlanSections.Row =>
  Option.getOrThrow(
    Arr.head(
      PlanSections.sectionsOf(reviewedPlanOf(planOfRecords([planned]))).flatMap(({ groups }) =>
        groups.flatMap(PlanSections.rowsOfGroup)
      )
    )
  )

/** The row of `planned`, alone in its plan, rendered. */
const renderRow = (
  planned: PlannedRecord.Type
): { readonly onChoose: ReturnType<typeof vi.fn>; readonly onReset: ReturnType<typeof vi.fn> } => {
  const row = rowOf(planned)
  const onChoose = vi.fn()
  const onReset = vi.fn()
  render(
    <PlanRecordRow
      row={row}
      reasonLine={PlanSections.reasonLineOf('People', row)}
      onChoose={onChoose}
      onReset={onReset}
    />
  )
  return { onChoose, onReset }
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
      plannedOf(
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
    const { onChoose } = renderRow(
      plannedOf(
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

    expect(onChoose.mock.calls).toEqual([[[tyra.key], RecordChoice.DontAdd()]])
  })

  it('marks a changed row and resets it', async () => {
    const { onReset } = renderRow(
      PlannedRecord.withChoice(
        plannedOf(
          Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch()),
          false
        ),
        RecordChoice.DontAdd()
      )
    )

    expect(choice().value).toBe('dont-add')
    expect(screen.getByText('Changed')).toBeDefined()

    await userEvent.click(screen.getByRole('button', { name: 'Reset' }))

    expect(onReset.mock.calls).toEqual([[[tyra.key]]])
  })

  it('is not rendered again with its parent while its props are unchanged, and is once one changes', async () => {
    // Arrange — a parent that renders again on a click, its row's reason line changing or not
    const row = rowOf(
      plannedOf(
        Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch()),
        false
      )
    )
    const onChoose = vi.fn()
    const onReset = vi.fn()
    const Parent = ({ isReasonChanging }: { readonly isReasonChanging: boolean }): JSX.Element => {
      const [renders, setRenders] = useState(0)
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setRenders((previous) => previous + 1)
            }}
          >
            Render again
          </button>
          <PlanRecordRow
            row={row}
            reasonLine={isReasonChanging ? `Reason ${renders}` : 'Reason'}
            onChoose={onChoose}
            onReset={onReset}
          />
        </>
      )
    }
    /** How many times the row renders when its parent renders again once. */
    const rowRendersOnParentRender = async (isReasonChanging: boolean): Promise<number> => {
      render(<Parent isReasonChanging={isReasonChanging} />)
      const before = detailRenders.count
      await userEvent.click(screen.getByRole('button', { name: 'Render again' }))
      const rendered = detailRenders.count - before
      cleanup()
      return rendered
    }

    // Act
    const unchanged = await rowRendersOnParentRender(false)
    const changed = await rowRendersOnParentRender(true)

    // Assert
    expect({ unchanged, changed }).toEqual({ unchanged: 0, changed: 1 })
  })
})
