import { cleanup, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import type { ImportPlan, PlannedRecord } from '@wildflowerhealthio/importer-core'
import type * as ReactTundraish from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { TestImportStateProvider } from '../import-state/import-state-provider.test-helpers.tsx'
import { reviewingState } from '../import-state/import-state.test-helpers.ts'
import { usePlanImport } from '../import-state/use-plan-import.ts'
import { NeedsADecision } from './needs-a-decision.tsx'
import { SAVE_AS_NEW_LABEL, selectRecordTitle, USE_EXISTING_LABEL } from './plan-text.ts'
import {
  batchCopiesOf,
  incomingRecordOf,
  needingDecision,
  planOfRecords,
  probableMatch,
  READ_AT,
  storedOf,
  tyraWire,
} from './plan.test-helpers.ts'

/** How many times each card has rendered, by its title: once per render of its `RadioCardGroup`. */
const cardRenders = vi.hoisted(() => new Map<string, number>())

vi.mock('@wildflowerhealthio/react-tundraish', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactTundraish>()
  return {
    ...actual,
    RadioCardGroup: (props: Parameters<typeof actual.RadioCardGroup>[0]): JSX.Element => {
      const title = props['aria-label']
      cardRenders.set(title, (cardRenders.get(title) ?? 0) + 1)
      return <actual.RadioCardGroup {...props} />
    },
  }
})

/** The card titles of Tyra Banks and Naomi Banks, both Patients from `a.har`. */
const TYRA_TITLE = selectRecordTitle({
  resourceType: 'Patient',
  title: 'Tyra Banks',
  fileTitle: 'a.har',
})
const NAOMI_TITLE = selectRecordTitle({
  resourceType: 'Patient',
  title: 'Naomi Banks',
  fileTitle: 'a.har',
})

/** Tyra and Naomi, each matched by name to a stored namesake and left undecided. */
const plan = planOfRecords([
  needingDecision(incomingRecordOf(tyraWire(), 'Patient/tyra'), [
    probableMatch(storedOf({ ...tyraWire(), id: 's-1' })),
  ]),
  needingDecision(
    incomingRecordOf(tyraWire({ name: [{ family: 'Banks', given: ['Naomi'] }] }), 'Patient/naomi'),
    [
      probableMatch(
        storedOf({ ...tyraWire({ name: [{ family: 'Banks', given: ['Naomi'] }] }), id: 's-2' })
      ),
    ]
  ),
])

/** Starts the import, as the import bar's button does. */
const ImportButton = (): JSX.Element => {
  const { importPlan } = usePlanImport()
  return (
    <button type="button" onClick={importPlan}>
      {START_IMPORT}
    </button>
  )
}

/** What the probe button above reads. */
const START_IMPORT = 'Start the import'

/** Needs a decision for `reviewed`, under a state reviewing it, beside a button that starts the import. */
const renderPlan = (reviewed: ImportPlan.Type): void => {
  render(
    <TestImportStateProvider
      state={reviewingState({
        batchCopies: batchCopiesOf(reviewed),
        plan: reviewed,
        readAt: READ_AT,
      })}
    >
      <NeedsADecision />
      <ImportButton />
    </TestImportStateProvider>
  )
}

/** How many times each card renders while `act` runs, by its title, every card shown before it runs included. */
const rendersDuring = async (act: () => Promise<void>): Promise<Record<string, number>> => {
  const before = new Map(cardRenders)
  await act()
  return Object.fromEntries(
    [...cardRenders].map(([title, renders]) => [title, renders - (before.get(title) ?? 0)])
  )
}

/** Pick the option of the card titled `cardTitle` whose name holds `option`. */
const pick = async (cardTitle: string, option: string): Promise<void> => {
  await userEvent.click(
    within(screen.getByRole('radiogroup', { name: cardTitle })).getByRole('radio', {
      name: new RegExp(option, 'u'),
    })
  )
}

/** A stored Tyra with no gender, which the two Tyras below could each merge into. */
const storedTyra = storedOf({ ...tyraWire(), id: 's-1' })

/** Tyra from `fileName`, stating her gender, matched by name to `storedTyra` and left undecided. */
const tyraFrom = (fileName: string): PlannedRecord.Type =>
  needingDecision(
    incomingRecordOf(tyraWire({ gender: 'female' }), `Patient/tyra-${fileName}`, fileName),
    [probableMatch(storedTyra)]
  )

/** The card title of Tyra from `fileTitle`. */
const tyraTitleFrom = (fileTitle: string): string =>
  selectRecordTitle({ resourceType: 'Patient', title: 'Tyra Banks', fileTitle })

afterEach(() => {
  cleanup()
  cardRenders.clear()
})

describe('NeedsADecision', () => {
  it('renders again only the card of the record chosen for after a choice', async () => {
    // Arrange
    renderPlan(plan)

    // Act
    const renders = await rendersDuring(() => pick(TYRA_TITLE, SAVE_AS_NEW_LABEL))

    // Assert
    expect(renders).toEqual({ [TYRA_TITLE]: 1, [NAOMI_TITLE]: 0 })
  })

  it('renders again the card of a record whose possible merges the choice changes', async () => {
    // Arrange — two Tyras that could each merge into one stored Tyra, the one from b.har after
    renderPlan(planOfRecords([tyraFrom('a.har'), tyraFrom('b.har')]))

    // Act — the first merges into the stored Tyra, filling her gender
    const renders = await rendersDuring(() => pick(tyraTitleFrom('a.har'), USE_EXISTING_LABEL))

    // Assert
    expect(renders).toEqual({ [tyraTitleFrom('a.har')]: 1, [tyraTitleFrom('b.har')]: 1 })
  })

  it('renders again every card when the import starts', async () => {
    // Arrange — both records decided, so the plan can be imported
    renderPlan(plan)
    await pick(TYRA_TITLE, SAVE_AS_NEW_LABEL)
    await pick(NAOMI_TITLE, SAVE_AS_NEW_LABEL)

    // Act
    const renders = await rendersDuring(() =>
      userEvent.click(screen.getByRole('button', { name: START_IMPORT }))
    )

    // Assert
    expect(renders).toEqual({ [TYRA_TITLE]: 1, [NAOMI_TITLE]: 1 })
  })
})
