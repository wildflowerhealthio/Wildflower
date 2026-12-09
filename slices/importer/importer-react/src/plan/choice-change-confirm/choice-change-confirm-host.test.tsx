import { act, cleanup, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  ImportPlan,
  IncomingRecord,
  type PlanEntry,
  RecordChoice,
} from '@wildflowerhealthio/importer-core/domain'
import { Option } from 'effect'
import type { JSX } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import type { ChoiceChangeOutcome, ImportActions } from '../../use-import-machine.ts'
import { useImportActions } from '../import-actions-context.ts'
import { stubNativeDialogPerTest } from '../native-dialog.test-helpers.ts'
import { importActionsOf, PlanContexts } from '../plan-contexts.test-helpers.tsx'
import { observationPlanOf } from '../plan.test-helpers.ts'
import { ChoiceChangeConfirmHost } from './choice-change-confirm-host.tsx'

stubNativeDialogPerTest()

afterEach(() => {
  cleanup()
})

/**
 * A plan of one new Observation and one the same as a stored one, both
 * edited to their own resource: Don't add keeps the new one's edit, which
 * starts from its own resource either way, and removes the stored one's,
 * which starts from its merge.
 */
const editedPlan = (): {
  readonly plan: ImportPlan.Type
  readonly newEntry: PlanEntry.Type
  readonly storedEntry: PlanEntry.Type
} => {
  const suggested = observationPlanOf(1, 1)
  const plan = suggested.entries.reduce(
    (planSoFar, entry) =>
      ImportPlan.setEdit(
        planSoFar,
        entry.record.key,
        Option.some(IncomingRecord.resourceOf(entry.record))
      ),
    suggested
  )
  const [newEntry, storedEntry] = plan.entries
  if (newEntry === undefined || storedEntry === undefined) throw new Error('Two entries expected')
  return { plan, newEntry, storedEntry }
}

/**
 * The host over `plan`, under the screen's actions `screenActions`; the
 * actions it provides are read through the returned getter.
 */
const renderHost = (
  plan: ImportPlan.Type,
  screenActions: ImportActions
): {
  readonly providedActions: () => ImportActions
  readonly renderOver: (plan: ImportPlan.Type) => void
} => {
  let provided: ImportActions | undefined
  const Probe = (): JSX.Element | null => {
    provided = useImportActions()
    return null
  }
  const ui = (over: ImportPlan.Type): JSX.Element => (
    <PlanContexts actions={screenActions}>
      <ChoiceChangeConfirmHost plan={over}>
        <Probe />
      </ChoiceChangeConfirmHost>
    </PlanContexts>
  )
  const { rerender } = render(ui(plan))
  return {
    providedActions: () => {
      if (provided === undefined) throw new Error('The probe has not rendered')
      return provided
    },
    renderOver: (over) => {
      rerender(ui(over))
    },
  }
}

/** The screen's `makeChoice`, resolving `Changed` as the screen's does once it delivers. */
const makeChoiceChanging = (): ReturnType<typeof vi.fn<ImportActions['makeChoice']>> =>
  vi.fn<ImportActions['makeChoice']>(() => Promise.resolve('Changed'))

describe('ChoiceChangeConfirmHost', () => {
  it('makes a change that removes no edit at once, asking nothing, and resolves Changed', async () => {
    // Arrange
    const { plan, newEntry } = editedPlan()
    const makeChoice = makeChoiceChanging()
    const { providedActions } = renderHost(plan, importActionsOf({ makeChoice }))

    // Act
    const outcome = providedActions().makeChoice([newEntry.record.key], RecordChoice.DontAdd())

    // Assert
    expect({
      outcome: await outcome,
      made: makeChoice.mock.calls,
      asked: screen.queryByRole('dialog') !== null,
    }).toEqual({
      outcome: 'Changed',
      made: [[[newEntry.record.key], RecordChoice.DontAdd()]],
      asked: false,
    })
  })

  it('asks before a change of one record that removes its edit, resolving Cancelled and making nothing on Cancel, and Changed once made on Change and remove edits', async () => {
    // Arrange
    const { plan, storedEntry } = editedPlan()
    const makeChoice = makeChoiceChanging()
    const { providedActions } = renderHost(plan, importActionsOf({ makeChoice }))
    const confirm = (): HTMLElement =>
      screen.getByRole('dialog', { name: 'Remove your edits to this record?' })
    const dontAddStored = (): Promise<ChoiceChangeOutcome> => {
      let outcome: Promise<ChoiceChangeOutcome> = Promise.resolve('Cancelled')
      act(() => {
        outcome = providedActions().makeChoice([storedEntry.record.key], RecordChoice.DontAdd())
      })
      return outcome
    }

    // Act
    const cancelled = dontAddStored()
    const line = within(confirm()).getByText(/^Your edits were made/u).textContent
    await userEvent.click(within(confirm()).getByRole('button', { name: 'Cancel' }))
    const afterCancel = { outcome: await cancelled, made: makeChoice.mock.calls.length }
    const confirmed = dontAddStored()
    await userEvent.click(
      within(confirm()).getByRole('button', { name: 'Change and remove edits' })
    )

    // Assert
    expect({
      line,
      afterCancel,
      outcome: await confirmed,
      made: makeChoice.mock.calls,
      stillAsked: screen.queryByRole('dialog') !== null,
    }).toEqual({
      line: "Your edits were made for this record's current choice, so changing it removes them. What you typed will be lost.",
      afterCancel: { outcome: 'Cancelled', made: 0 },
      outcome: 'Changed',
      made: [[[storedEntry.record.key], RecordChoice.DontAdd()]],
      stillAsked: false,
    })
  })

  it('words a change of several records by how many edits it removes, counting none it keeps', () => {
    // Arrange
    const { plan, newEntry, storedEntry } = editedPlan()
    const { providedActions } = renderHost(plan, importActionsOf())

    // Act
    act(() => {
      void providedActions().makeChoice(
        [newEntry.record.key, storedEntry.record.key],
        RecordChoice.DontAdd()
      )
    })
    const confirm = screen.getByRole('dialog', { name: 'Remove your edits to 1 record?' })

    // Assert
    expect(within(confirm).getByText(/^1 of these records/u).textContent).toBe(
      '1 of these records has edits made for its current choice, so changing it removes them. What you typed in it will be lost.'
    )
  })

  it('asks before a reset or a pick that removes an edit, and on Cancel makes neither, each resolving Cancelled', async () => {
    // Arrange — the stored one's edit made while not added, so a reset back to its merge moves where it starts; a pick of another server record moves it too
    const { plan, storedEntry } = editedPlan()
    const key = storedEntry.record.key
    const notAddedThenEdited = ImportPlan.setEdit(
      ImportPlan.choose(plan, [key], RecordChoice.DontAdd()),
      key,
      Option.some(IncomingRecord.resourceOf(storedEntry.record))
    )
    const other: FhirResourceWithId = {
      ...IncomingRecord.resourceOf(storedEntry.record),
      id: 'other-stored',
    }
    const resetChoices = vi.fn<ImportActions['resetChoices']>()
    const pickExistingRecord = vi.fn<ImportActions['pickExistingRecord']>()
    const { providedActions } = renderHost(
      notAddedThenEdited,
      importActionsOf({ resetChoices, pickExistingRecord })
    )
    const cancel = async (): Promise<void> => {
      await userEvent.click(
        within(screen.getByRole('dialog', { name: 'Remove your edits to this record?' })).getByRole(
          'button',
          { name: 'Cancel' }
        )
      )
    }

    // Act
    let reset: Promise<ChoiceChangeOutcome> = Promise.resolve('Changed')
    act(() => {
      reset = providedActions().resetChoices([key])
    })
    await cancel()
    let pick: Promise<ChoiceChangeOutcome> = Promise.resolve('Changed')
    act(() => {
      pick = providedActions().pickExistingRecord(key, other)
    })
    await cancel()

    // Assert
    expect({
      outcomes: [await reset, await pick],
      resets: resetChoices.mock.calls.length,
      picks: pickExistingRecord.mock.calls.length,
    }).toEqual({ outcomes: ['Cancelled', 'Cancelled'], resets: 0, picks: 0 })
  })

  it('provides one actions object while the screen’s stay the same, reading the plan as it is when called', () => {
    // Arrange — the plan given first has no edit, so only the plan given after can ask
    const { plan, storedEntry } = editedPlan()
    const unedited = ImportPlan.setEdit(plan, storedEntry.record.key, Option.none())
    const makeChoice = makeChoiceChanging()
    const { providedActions, renderOver } = renderHost(unedited, importActionsOf({ makeChoice }))
    const first = providedActions()

    // Act
    renderOver(plan)
    act(() => {
      void providedActions().makeChoice([storedEntry.record.key], RecordChoice.DontAdd())
    })

    // Assert
    expect({
      same: providedActions() === first,
      asked: screen.queryByRole('dialog', { name: 'Remove your edits to this record?' }) !== null,
      made: makeChoice.mock.calls.length,
    }).toEqual({ same: true, asked: true, made: 0 })
  })
})
