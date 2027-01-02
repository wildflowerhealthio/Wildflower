import { cleanup, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  ImportPlan,
  Difference,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  Suggestion,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import {
  reasonHoldingMatchesOf,
  recordWithMatches,
} from '@wildflowerhealthio/importer-core/testing'
import { Array as Arr, Option } from 'effect'
import type * as React from 'react'
import { createRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import type { ImportActions } from '../../../use-import-machine.ts'
import { renderInPlanContexts } from '../../plan-contexts.test-helpers.tsx'
import {
  answeredPlanOf,
  askedPlanOf,
  automaticChoiceRowsOf,
  incomingRecordOf,
  combinedPairOf,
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

/** Tyra found by identifier as `stored`. */
const foundByIdentifier = recordWithMatches({
  record: tyra,
  searchResult: ResourceMatch.ExactMatches({ candidatesCarryingIdentifier: [stored] }),
  serverRecordUnderDerivedId: Option.none(),
})

/** Tyra suggested `suggestion`, her matches those its reason holds. */
const entryOf = (suggestion: Suggestion.Type): PlanEntry.Type => PlanEntry.make(tyra, suggestion)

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

/**
 * The row of `record`, one of `plan`'s decided automatically, rendered under
 * the page's contexts, with the `makeChoice` those hold.
 */
const renderRowIn = (
  plan: ImportPlan.Type,
  record: RecordKeyed.Type
): {
  readonly makeChoice: ReturnType<typeof vi.fn<ImportActions['makeChoice']>>
} => {
  const row = Option.getOrThrow(
    Arr.findFirst(automaticChoiceRowsOf(reviewedPlanOf(plan)), (listed) =>
      RecordKeyed.sameKey(listed, record)
    )
  )
  const makeChoice = vi.fn<ImportActions['makeChoice']>(() => Promise.resolve('Changed'))
  renderInPlanContexts(
    <AutomaticChoiceRecordRow
      row={row}
      openExistingRecordPicker={vi.fn()}
      fallbackFocus={createRef()}
    />,
    { actions: { makeChoice } }
  )
  return { makeChoice }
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
      entryOf(Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch()))
    )

    expect(optionLabels()).toEqual(['Save as a new record', "Don't add"])
    expect(selectedLabel()).toBe('Save as a new record')
    expect(screen.queryByText('Changed')).toBeNull()
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Tyra Banks1990-01-02 · femalea.har · New · no match',
      'Use existing…',
    ])

    // Its chevron is hidden, so the button is named by its text alone.
    await userEvent.click(
      screen.getByRole('button', { name: 'Tyra Banks1990-01-02 · femalea.har · New · no match' })
    )

    expect(openRecord.mock.calls).toEqual([[tyra.key]])
  })

  it('selects an identity match’s update, and chooses another option', async () => {
    const { makeChoice } = renderRow(
      entryOf(
        Suggestion.make(
          Option.some(
            RecordChoice.mergeFillingGaps(stored, [Difference.FillsGap({ field: 'gender' })])
          ),
          reasonHoldingMatchesOf(foundByIdentifier, {
            differences: [Difference.FillsGap({ field: 'gender' })],
          })
        )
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
        entryOf(Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())),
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
      Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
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
      entryOf(Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch()))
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

  describe('of a record a same-person question asks about', () => {
    /** What the row of `record` in `plan` shows: what it says with a link to the question, its select's choice, its chips and its other buttons. */
    const rowIn = (plan: ImportPlan.Type, record: RecordKeyed.Type): object => {
      renderRowIn(plan, record)
      const link = screen.queryByRole('button', { name: 'Go to the question' })
      const read = {
        says: link?.parentElement?.textContent ?? null,
        selected: screen.queryByRole('combobox') === null ? null : selectedLabel(),
        chips: ['Changed', 'Edited', 'Combined'].filter(
          (chip) => screen.queryByText(chip) !== null
        ),
        links: ['Reset', 'Use existing…'].filter(
          (name) => screen.queryByRole('button', { name }) !== null
        ),
      }
      cleanup()
      return read
    }

    it('says of one the answer combines, in place of a choice, whom it is combined into as they are saved, and leaves one unticked or ticked alone its own choice', () => {
      // Arrange — b.har states a gender, which the combined record takes
      const [a, b, c] = [
        incomingRecordOf(tyraWire(), 'Tyra Banks', 'a.har'),
        incomingRecordOf(tyraWire({ gender: 'female' }), 'Tyra Banks', 'b.har'),
        incomingRecordOf(tyraWire(), 'Tyra Banks', 'c.har'),
      ]
      const asked = askedPlanOf([a, b, c])
      const two = answeredPlanOf(asked, [a, b])
      const renamed = answeredPlanOf(
        asked,
        [a, b],
        Option.some(storedOf({ ...tyraWire({ name: [{ text: 'Tyra L. Banks' }] }), id: 'x' }))
      )
      const unticked = {
        says: null,
        selected: 'Save as a new record',
        chips: [],
        links: ['Use existing…'],
      }
      const combined = (savedAs: string, chips: readonly string[]): object => ({
        says: `This record is being combined above into ${savedAs}. Go to the question`,
        selected: null,
        chips,
        links: [],
      })

      // Act & Assert
      expect({
        kept: rowIn(two, a),
        other: rowIn(two, b),
        otherOfEdited: rowIn(renamed, b),
        unticked: rowIn(two, c),
        tickedAlone: rowIn(answeredPlanOf(asked, [a]), a),
      }).toEqual({
        kept: combined('Tyra Banks', ['Combined']),
        other: combined('Tyra Banks', []),
        otherOfEdited: combined('Tyra L. Banks', []),
        unticked,
        tickedAlone: unticked,
      })
    })

    it('has a Changed chip and Reset for one unticked once its choice is not to save it as new', () => {
      const [a, b] = ['a.har', 'b.har'].map((fileName) =>
        incomingRecordOf(tyraWire(), 'Tyra Banks', fileName)
      )
      if (a === undefined || b === undefined) throw new Error('Two records expected')
      const apart = answeredPlanOf(askedPlanOf([a, b]), [])

      const rows = [RecordChoice.SaveAsNewRecord(), RecordChoice.DontAdd()].map((choiceMade) =>
        rowIn(ImportPlan.choose(apart, [RecordKeyed.keyOf(a)], choiceMade), a)
      )

      expect(rows).toEqual([
        {
          says: null,
          selected: 'Save as a new record',
          chips: [],
          links: ['Use existing…'],
        },
        {
          says: null,
          selected: "Don't add",
          chips: ['Changed'],
          links: ['Reset', 'Use existing…'],
        },
      ])
    })

    it('tags it as new and similar to others, not as decided with no match', () => {
      const { merged, plan } = combinedPairOf()

      renderRowIn(plan, merged)

      expect(screen.getByText(/similar to others/u).textContent).toBe(
        'b.har · New · similar to others in your files'
      )
    })
  })
})
