// oxlint-disable import/max-dependencies -- the test builds a plan of importer-core values, each sub-path its own module, to render the provider
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  ImportPlan,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  RecordWithCandidates,
  IncomingResource,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { mergeTakingNoField } from '@wildflowerhealthio/importer-core/testing'
import { HashSet, Option } from 'effect'
import type { JSX } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { stubNativeDialogPerTest } from '../native-dialog.test-helpers.ts'
import type { ChoiceChangeOutcome, ImportActions } from '../use-import-machine.ts'
import { useImportActions } from './import-actions-context.ts'
import { ImportActionsProvider } from './import-actions-provider.tsx'
import { MANY_REFERRERS_RETARGETED } from './many-referrers-retargeted.ts'
import { importActionsOf } from './plan-contexts.test-helpers.tsx'
import {
  batchOf,
  exactMatches,
  incomingRecordOf,
  observationPlanOf,
  planOfEntries,
  READ_AT,
  referencedTyraPlanOf,
  storedOf,
  tyraWire,
} from './plan.test-helpers.ts'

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
        RecordKeyed.keyOf(entry),
        Option.some(IncomingResource.resourceOf(entry))
      ),
    suggested
  )
  const [newEntry, storedEntry] = plan.entries
  if (newEntry === undefined || storedEntry === undefined) throw new Error('Two entries expected')
  return { plan, newEntry, storedEntry }
}

/**
 * A plan of two Observations from two files, each the same as one stored
 * Observation and suggested to merge into it taking no field, the later
 * one edited to its own resource: its edit starts from the stored one with
 * the earlier one's contribution applied.
 */
const laterEditedIntoSharedPlan = (): {
  readonly plan: ImportPlan.Type
  readonly earlierEntry: PlanEntry.Type
} => {
  const wire = { resourceType: 'Observation', status: 'final', code: { text: 'Glucose' } }
  const shared = storedOf({ ...wire, id: 's-0' })
  const entryFrom = (fileName: string): PlanEntry.Type =>
    PlanEntry.make(
      RecordWithCandidates.make(() => `new-${fileName}`, {
        record: incomingRecordOf(wire, `Observation/glucose-${fileName}`, fileName),
        searchResult: exactMatches(shared),
        serverRecordUnderDerivedId: Option.none(),
      }),
      Suggestion.make(
        Option.some(mergeTakingNoField(shared)),
        Suggestion.OneIdentityMatch({ differences: [], identifiersAdded: [] })
      )
    )
  const earlierEntry = entryFrom('a.har')
  const laterEntry = entryFrom('b.har')
  const plan = ImportPlan.setEdit(
    planOfEntries([earlierEntry, laterEntry]),
    RecordKeyed.keyOf(laterEntry),
    Option.some(IncomingResource.resourceOf(laterEntry))
  )
  return { plan, earlierEntry }
}

/** A plan of two new Observations, `merged` merging into `into` and edited. */
const editedIntoNewPlan = (): {
  readonly plan: ImportPlan.Type
  readonly into: PlanEntry.Type
  readonly merged: PlanEntry.Type
} => {
  const suggested = observationPlanOf(2, 0)
  const [into, merged] = suggested.entries
  if (into === undefined || merged === undefined) throw new Error('The plan holds two new records')
  const mergedKey = RecordKeyed.keyOf(merged)
  const plan = ImportPlan.setEdit(
    ImportPlan.choose(
      suggested,
      [mergedKey],
      RecordChoice.MergeIntoIncomingRecord({
        into: RecordKeyed.keyOf(into),
        fieldsTaken: HashSet.empty(),
      })
    ),
    mergedKey,
    Option.some(IncomingResource.resourceOf(merged.record))
  )
  return { plan, into, merged }
}

/** The Review machine started reviewing `plan`, read from the batch {@link batchOf} gives at {@link READ_AT}. */
const reviewingOf = (plan: ImportPlan.Type): ReviewMachine.State =>
  ReviewMachine.startReviewing({ ...batchOf(plan), readAt: READ_AT, plan })

/**
 * The provider over the Review machine reviewing `plan` and the screen's
 * actions `screenActions`; the actions it provides are read through the
 * returned getter.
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
    <ImportActionsProvider actions={screenActions} reviewMachineState={reviewingOf(over)}>
      <Probe />
    </ImportActionsProvider>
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

/** The screen's `changeChoices`, resolving `Changed` as the screen's does once it delivers. */
const changeChoicesChanging = (): ReturnType<typeof vi.fn<ImportActions['changeChoices']>> =>
  vi.fn<ImportActions['changeChoices']>(() => Promise.resolve('Changed'))

describe('ImportActionsProvider', () => {
  it('makes a change that removes no edit at once, asking nothing, and resolves Changed', async () => {
    // Arrange
    const { plan, newEntry } = editedPlan()
    const changeChoices = changeChoicesChanging()
    const { providedActions } = renderHost(plan, importActionsOf({ changeChoices }))

    // Act
    const outcome = providedActions().makeChoice(
      [RecordKeyed.keyOf(newEntry)],
      RecordChoice.DontAdd()
    )

    // Assert
    expect({
      outcome: await outcome,
      made: changeChoices.mock.calls,
      asked: screen.queryByRole('dialog') !== null,
    }).toEqual({
      outcome: 'Changed',
      made: [
        [
          ReviewMachine.Event.ChoiceMade({
            keys: [RecordKeyed.keyOf(newEntry)],
            choice: RecordChoice.DontAdd(),
          }),
        ],
      ],
      asked: false,
    })
  })

  it('asks before a change of one record that removes its edit, resolving Cancelled and making nothing on Cancel, and Changed once made on Change and remove edits', async () => {
    // Arrange
    const { plan, storedEntry } = editedPlan()
    const changeChoices = changeChoicesChanging()
    const { providedActions } = renderHost(plan, importActionsOf({ changeChoices }))
    const confirm = (): HTMLElement =>
      screen.getByRole('dialog', { name: 'Remove your edits to this record?' })
    const dontAddStored = (): Promise<ChoiceChangeOutcome> => {
      let outcome: Promise<ChoiceChangeOutcome> = Promise.resolve('Cancelled')
      act(() => {
        outcome = providedActions().makeChoice(
          [RecordKeyed.keyOf(storedEntry)],
          RecordChoice.DontAdd()
        )
      })
      return outcome
    }

    // Act
    const cancelled = dontAddStored()
    const line = within(confirm()).getByText(/^Your edits were made/u).textContent
    await userEvent.click(within(confirm()).getByRole('button', { name: 'Cancel' }))
    const afterCancel = { outcome: await cancelled, made: changeChoices.mock.calls.length }
    const confirmed = dontAddStored()
    await userEvent.click(
      within(confirm()).getByRole('button', { name: 'Change and remove edits' })
    )

    // Assert
    expect({
      line,
      afterCancel,
      outcome: await confirmed,
      made: changeChoices.mock.calls,
      stillAsked: screen.queryByRole('dialog') !== null,
    }).toEqual({
      line: "Your edits were made for this record's current choice, so changing it removes them. What you typed will be lost.",
      afterCancel: { outcome: 'Cancelled', made: 0 },
      outcome: 'Changed',
      made: [
        [
          ReviewMachine.Event.ChoiceMade({
            keys: [RecordKeyed.keyOf(storedEntry)],
            choice: RecordChoice.DontAdd(),
          }),
        ],
      ],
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
        [RecordKeyed.keyOf(newEntry), RecordKeyed.keyOf(storedEntry)],
        RecordChoice.DontAdd()
      )
    })
    const confirm = screen.getByRole('dialog', { name: 'Remove your edits to 1 record?' })

    // Assert
    expect(within(confirm).getByText(/^1 of these records/u).textContent).toBe(
      '1 of these records has edits made for its current choice, so changing it removes them. What you typed in it will be lost.'
    )
  })

  it('words a change that removes the edit of a later record into the same existing record as removing that record’s edit', () => {
    // Arrange
    const { plan, earlierEntry } = laterEditedIntoSharedPlan()
    const { providedActions } = renderHost(plan, importActionsOf())

    // Act
    act(() => {
      void providedActions().makeChoice([RecordKeyed.keyOf(earlierEntry)], RecordChoice.DontAdd())
    })
    const confirm = screen.getByRole('dialog', { name: 'Remove your edits to 1 record?' })

    // Assert
    expect(within(confirm).getByText(/^Your edits were made/u).textContent).toBe(
      'Your edits were made for the current choices of their records and of the records merged with them, so this change removes them. What you typed will be lost.'
    )
  })

  it('asks before a reset or a pick that removes an edit, and on Cancel makes neither, each resolving Cancelled', async () => {
    // Arrange — the stored one's edit made while not added, so a reset back to its merge moves where it starts; a pick of another server record moves it too
    const { plan, storedEntry } = editedPlan()
    const key = RecordKeyed.keyOf(storedEntry)
    const notAddedThenEdited = ImportPlan.setEdit(
      ImportPlan.choose(plan, [key], RecordChoice.DontAdd()),
      key,
      Option.some(IncomingResource.resourceOf(storedEntry.record))
    )
    const other: FhirResourceWithId = {
      ...IncomingResource.resourceOf(storedEntry.record),
      id: 'other-stored',
    }
    const changeChoices = vi.fn<ImportActions['changeChoices']>()
    const { providedActions } = renderHost(notAddedThenEdited, importActionsOf({ changeChoices }))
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
      changes: changeChoices.mock.calls.length,
    }).toEqual({ outcomes: ['Cancelled', 'Cancelled'], changes: 0 })
  })

  it('asks before an edit removes the edit of another record, delivers it on yes only, and asks nothing about the record’s own', async () => {
    // Arrange — the second new record is merged into the first and edited, so an edit of the first removes its edit
    const { plan, into, merged } = editedIntoNewPlan()
    const setRecordEdit = vi.fn<ImportActions['setRecordEdit']>(() => Promise.resolve('Changed'))
    const { providedActions } = renderHost(plan, importActionsOf({ setRecordEdit }))
    const key = RecordKeyed.keyOf(into)
    const edit = Option.some(IncomingResource.resourceOf(merged.record))
    const answer = async (label: string): Promise<ChoiceChangeOutcome> => {
      let outcome: Promise<ChoiceChangeOutcome> = Promise.resolve('Changed')
      act(() => {
        outcome = providedActions().setRecordEdit(key, edit)
      })
      await userEvent.click(
        within(
          screen.getByRole('dialog', { name: 'Remove your edits to 1 other record?' })
        ).getByRole('button', { name: label })
      )
      return outcome
    }

    // Act
    const onCancel = await answer('Cancel')
    const deliveredOnCancel = setRecordEdit.mock.calls.length
    const onYes = await answer('Keep edit and remove the others')
    const deliveredOnYes = setRecordEdit.mock.calls.length
    const ownRemoved = await providedActions().setRecordEdit(
      RecordKeyed.keyOf(merged),
      Option.none()
    )

    // Assert
    expect({ onCancel, deliveredOnCancel, onYes, deliveredOnYes, ownRemoved }).toEqual({
      onCancel: 'Cancelled',
      deliveredOnCancel: 0,
      onYes: 'Changed',
      deliveredOnYes: 1,
      ownRemoved: 'Changed',
    })
  })

  it('provides one actions object while the screen’s stay the same, reading the plan as it is when called', () => {
    // Arrange — the plan given first has no edit, so only the plan given after can ask
    const { plan, storedEntry } = editedPlan()
    const unedited = ImportPlan.setEdit(plan, RecordKeyed.keyOf(storedEntry), Option.none())
    const changeChoices = changeChoicesChanging()
    const { providedActions, renderOver } = renderHost(unedited, importActionsOf({ changeChoices }))
    const first = providedActions()

    // Act
    renderOver(plan)
    act(() => {
      void providedActions().makeChoice([RecordKeyed.keyOf(storedEntry)], RecordChoice.DontAdd())
    })

    // Assert
    expect({
      same: providedActions() === first,
      asked: screen.queryByRole('dialog', { name: 'Remove your edits to this record?' }) !== null,
      made: changeChoices.mock.calls.length,
    }).toEqual({ same: true, asked: true, made: 0 })
  })
})

describe('ImportActionsProvider: a change that lands many records’ references elsewhere', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'setTimeout'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  /** What the status says while a change of Tyra's, referenced by the threshold, is applied. */
  const UPDATING_MESSAGE = `Updating the references of ${MANY_REFERRERS_RETARGETED} records…`

  /** Tyra's key in `plan`, a plan {@link referencedTyraPlanOf} made. */
  const tyraKeyOf = (plan: ImportPlan.Type): RecordKey.Type => {
    const [tyra] = plan.entries
    if (tyra === undefined) throw new Error('Tyra expected')
    return RecordKeyed.keyOf(tyra)
  }

  /** The status line's text, or `null` when it is not shown. */
  const statusShown = (): string | null => screen.queryByRole('status')?.textContent ?? null

  /** Let the next frame paint, and the task after it run. */
  const paint = async (): Promise<void> => {
    await act(async () => {
      vi.advanceTimersToNextFrame()
      vi.runOnlyPendingTimers()
    })
  }

  it('shows its status before the change is delivered, delivers it once painted, and keeps the status and the action unresolved until the review on screen is another', async () => {
    // Arrange — Tyra referenced by as many records as make a change slow
    const plan = referencedTyraPlanOf(MANY_REFERRERS_RETARGETED)
    const tyra = tyraKeyOf(plan)
    const changeChoices = changeChoicesChanging()
    const { providedActions, renderOver } = renderHost(plan, importActionsOf({ changeChoices }))

    // Act
    let resolved = false
    let outcome: Promise<ChoiceChangeOutcome> = Promise.resolve('Cancelled')
    act(() => {
      outcome = providedActions().makeChoice([tyra], RecordChoice.DontAdd())
    })
    void outcome.then(() => {
      resolved = true
    })
    const beforePaint = { status: statusShown(), made: changeChoices.mock.calls.length }
    await paint()
    const delivered = { status: statusShown(), made: changeChoices.mock.calls.length, resolved }
    renderOver(ImportPlan.choose(plan, [tyra], RecordChoice.DontAdd()))

    // Assert
    expect({ beforePaint, delivered, outcome: await outcome, applied: statusShown() }).toEqual({
      beforePaint: { status: UPDATING_MESSAGE, made: 0 },
      delivered: { status: UPDATING_MESSAGE, made: 1, resolved: false },
      outcome: 'Changed',
      applied: null,
    })
  })

  it('delivers a change that lands fewer records’ references elsewhere at once, showing no status', () => {
    // Arrange — Tyra referenced by one record fewer
    const plan = referencedTyraPlanOf(MANY_REFERRERS_RETARGETED - 1)
    const changeChoices = changeChoicesChanging()
    const { providedActions } = renderHost(plan, importActionsOf({ changeChoices }))

    // Act
    act(() => {
      void providedActions().makeChoice([tyraKeyOf(plan)], RecordChoice.DontAdd())
    })

    // Assert
    expect({ status: statusShown(), made: changeChoices.mock.calls.length }).toEqual({
      status: null,
      made: 1,
    })
  })

  it('shows no status for a change the reviewer cancels in the confirm, and shows it once they say yes, before delivering it', async () => {
    // Arrange — Tyra, saved as new, edited: a merge moves where her edit starts and where she lands
    const referenced = referencedTyraPlanOf(MANY_REFERRERS_RETARGETED)
    const tyra = tyraKeyOf(referenced)
    const plan = ImportPlan.setEdit(
      referenced,
      tyra,
      Option.some(storedOf({ ...tyraWire(), id: 'edited' }))
    )
    const merge = mergeTakingNoField(storedOf({ ...tyraWire(), id: 'p-1' }))
    const changeChoices = changeChoicesChanging()
    const { providedActions } = renderHost(plan, importActionsOf({ changeChoices }))
    const confirmButton = (name: string): HTMLElement =>
      within(screen.getByRole('dialog', { name: 'Remove your edits to this record?' })).getByRole(
        'button',
        { name }
      )

    // Act
    act(() => {
      void providedActions().makeChoice([tyra], merge)
    })
    fireEvent.click(confirmButton('Cancel'))
    await paint()
    const afterCancel = { status: statusShown(), made: changeChoices.mock.calls.length }
    act(() => {
      void providedActions().makeChoice([tyra], merge)
    })
    const whileAsked = statusShown()
    fireEvent.click(confirmButton('Change and remove edits'))
    const beforePaint = { status: statusShown(), made: changeChoices.mock.calls.length }
    await paint()

    // Assert
    expect({
      afterCancel,
      whileAsked,
      beforePaint,
      made: changeChoices.mock.calls.length,
    }).toEqual({
      afterCancel: { status: null, made: 0 },
      whileAsked: null,
      beforePaint: { status: UPDATING_MESSAGE, made: 0 },
      made: 1,
    })
  })

  it('shows its status as a modal dialog, the page inert, and closes it before the action resolves, so its caller can move focus', async () => {
    // Arrange — a control of the page, as one a caller moves focus to on Changed
    const plan = referencedTyraPlanOf(MANY_REFERRERS_RETARGETED)
    const tyra = tyraKeyOf(plan)
    const { providedActions, renderOver } = renderHost(
      plan,
      importActionsOf({ changeChoices: changeChoicesChanging() })
    )
    const control = document.body.appendChild(document.createElement('button'))
    const isControlFocusedOnFocus = (): boolean => {
      control.blur()
      control.focus()
      return document.activeElement === control
    }
    const isStatusInOpenDialog = (): boolean =>
      screen.queryByRole('status')?.closest('dialog')?.open ?? false

    // Act
    let outcome: Promise<ChoiceChangeOutcome> = Promise.resolve('Cancelled')
    act(() => {
      outcome = providedActions().makeChoice([tyra], RecordChoice.DontAdd())
    })
    const whileShown = {
      isStatusInOpenDialog: isStatusInOpenDialog(),
      isControlFocusedOnFocus: isControlFocusedOnFocus(),
    }
    // Read as the action resolves, where its caller's continuation runs.
    const asResolved = outcome.then(() => ({
      isStatusInOpenDialog: isStatusInOpenDialog(),
      isControlFocusedOnFocus: isControlFocusedOnFocus(),
    }))
    await paint()
    renderOver(ImportPlan.choose(plan, [tyra], RecordChoice.DontAdd()))
    const atResolve = await asResolved
    control.remove()

    // Assert
    expect({ whileShown, atResolve }).toEqual({
      whileShown: { isStatusInOpenDialog: true, isControlFocusedOnFocus: false },
      atResolve: { isStatusInOpenDialog: false, isControlFocusedOnFocus: true },
    })
  })
})
