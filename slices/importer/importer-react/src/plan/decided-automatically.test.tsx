import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import {
  Difference,
  type ImportPlan,
  MatchedRecord,
  PlannedRecord,
  RecordChoice,
  Suggestion,
} from '@wildflowerhealthio/importer-core'
import type * as ReactTundraish from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import type { JSX } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { TestImportStateProvider } from '../import-state/import-state-provider.test-helpers.tsx'
import { reviewingState } from '../import-state/import-state.test-helpers.ts'
import { DecidedAutomatically } from './decided-automatically.tsx'
import { DONT_ADD_LABEL, onImportLabel, UNNEEDED_LINE } from './plan-text.ts'
import {
  batchCopiesOf,
  incomingRecordOf,
  placeholderRecordOf,
  planOfRecords,
  READ_AT,
  storedOf,
  suggestedNewOf,
  tyraWire,
} from './plan.test-helpers.ts'

/** How many times each row has rendered, by its select's name (as "On import: Weight"): once per render of its `RecordRow`. */
const rowRenders = vi.hoisted(() => new Map<string, number>())

vi.mock('@wildflowerhealthio/react-tundraish', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactTundraish>()
  return {
    ...actual,
    RecordRow: (props: Parameters<typeof actual.RecordRow>[0]): JSX.Element => {
      rowRenders.set(props.choiceLabel, (rowRenders.get(props.choiceLabel) ?? 0) + 1)
      return <actual.RecordRow {...props} />
    },
  }
})

/** Tyra, a prescription for her (naming her by her provisional literal), and a weight, each new. */
const plan = planOfRecords([
  suggestedNewOf(tyraWire(), 'Patient/tyra'),
  suggestedNewOf(
    {
      resourceType: 'MedicationRequest',
      status: 'active',
      intent: 'order',
      subject: { reference: 'Patient/stage-id' },
      medicationCodeableConcept: { text: 'Amoxicillin' },
    },
    'MedicationRequest/rx'
  ),
  suggestedNewOf(
    { resourceType: 'Observation', status: 'final', code: { text: 'Weight' } },
    'Observation/weight'
  ),
])

/** How many times each row renders while `act` runs, by its select's name, every row shown before it runs included. */
const rendersDuring = async (act: () => Promise<void>): Promise<Record<string, number>> => {
  const before = new Map(rowRenders)
  await act()
  return Object.fromEntries(
    [...rowRenders].map(([name, renders]) => [name, renders - (before.get(name) ?? 0)])
  )
}

/** Each row's renders by its select's name, from its renders by its title. */
const rendersOf = (byTitle: Record<string, number>): Record<string, number> =>
  Object.fromEntries(
    Object.entries(byTitle).map(([title, renders]) => [onImportLabel(title), renders])
  )

/** Choose Don't add on the row titled `title`. */
const dontAdd = async (title: string): Promise<void> => {
  await userEvent.selectOptions(
    screen.getByRole('combobox', { name: onImportLabel(title) }),
    DONT_ADD_LABEL
  )
}

/** Decided automatically for `reviewed`, under a state reviewing it. */
const renderPlan = (reviewed: ImportPlan.Type): void => {
  render(
    <TestImportStateProvider
      state={reviewingState({
        batchCopies: batchCopiesOf(reviewed),
        plan: reviewed,
        readAt: READ_AT,
      })}
    >
      <DecidedAutomatically />
    </TestImportStateProvider>
  )
}

/** A stored Tyra with no gender. */
const storedTyra = storedOf({ ...tyraWire(), id: 's-1' })

/** A Tyra stating her gender, named `given`, from `fileName`, keyed by her own identifier, found by it as `storedTyra` and suggested to fill its gap. */
const tyraFoundOf = (given: string, fileName: string): PlannedRecord.Type =>
  PlannedRecord.make(
    MatchedRecord.make({
      record: incomingRecordOf(
        tyraWire({
          name: [{ family: 'Banks', given: [given] }],
          identifier: [{ system: 'https://a.example/Patient', value: given }],
          gender: 'female',
        }),
        `Patient/${given}`,
        fileName
      ),
      candidates: [{ resource: storedTyra, grade: 'certain', by: 'identifier' }],
      serverRecordUnderDerivedId: Option.none(),
    }),
    Suggestion.make(
      Option.some(
        RecordChoice.mergeFillingGaps(storedTyra, [Difference.FillsGap({ field: 'gender' })])
      ),
      Suggestion.OneIdentifierMatch()
    )
  )

afterEach(() => {
  cleanup()
  rowRenders.clear()
})

describe('DecidedAutomatically', () => {
  it('renders again only the row of the record chosen for after a choice, not the rows it leaves as they were', async () => {
    // Arrange
    renderPlan(plan)

    // Act
    const renders = await rendersDuring(() => dontAdd('Weight'))

    // Assert
    expect(renders).toEqual(rendersOf({ 'Tyra Banks': 0, 'Amoxicillin · active': 0, Weight: 1 }))
  })

  it('renders again a row that names the record chosen for', async () => {
    // Arrange
    renderPlan(plan)

    // Act
    const renders = await rendersDuring(() => dontAdd('Tyra Banks'))

    // Assert
    expect(renders).toEqual(rendersOf({ 'Tyra Banks': 1, 'Amoxicillin · active': 1, Weight: 0 }))
  })

  it('renders again the row of a record sharing a server record with the record chosen for', async () => {
    // Arrange — two Tyras merging into one stored Tyra, and a weight
    renderPlan(
      planOfRecords([
        tyraFoundOf('Tyra', 'a.har'),
        tyraFoundOf('Ty', 'b.har'),
        suggestedNewOf(
          { resourceType: 'Observation', status: 'final', code: { text: 'Weight' } },
          'Observation/weight'
        ),
      ])
    )

    // Act
    const renders = await rendersDuring(() => dontAdd('Tyra Banks'))

    // Assert
    expect(renders).toEqual(rendersOf({ 'Tyra Banks': 1, 'Ty Banks': 1, Weight: 0 }))
  })

  it('renders again the row of a placeholder the record chosen for names, once it is no longer needed', async () => {
    // Arrange — a prescription naming Tyra, whom only a placeholder brings, and a weight
    renderPlan(
      planOfRecords([
        PlannedRecord.make(
          MatchedRecord.unmatched(placeholderRecordOf(tyraWire(), 'Patient/tyra')),
          Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
        ),
        ...plan.records.slice(1),
      ])
    )
    const notNeededBefore = screen.queryAllByText(new RegExp(UNNEEDED_LINE, 'u')).length

    // Act
    const renders = await rendersDuring(() => dontAdd('Amoxicillin · active'))

    // Assert
    expect({
      renders,
      notNeeded: [notNeededBefore, screen.queryAllByText(new RegExp(UNNEEDED_LINE, 'u')).length],
    }).toEqual({
      renders: rendersOf({ 'Tyra Banks': 1, 'Amoxicillin · active': 1, Weight: 0 }),
      notNeeded: [0, 1],
    })
  })
})
