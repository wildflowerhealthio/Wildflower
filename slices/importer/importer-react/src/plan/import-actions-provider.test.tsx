// oxlint-disable import/max-dependencies -- renders the provider over the Review machine, from plans built here with importer-core's test builders
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  ImportPlan,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  IncomingResource,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import {
  applySamePersonAnswer,
  combineIncomingRecords,
  OnePerson,
  ReviewMachine,
} from '@wildflowerhealthio/importer-core/review'
import { reasonHoldingMatchesOf } from '@wildflowerhealthio/importer-core/testing'
import { Either, Option } from 'effect'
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
  recordFoundBySearch,
  referencedTyraPlanOf,
  STORED_TYRA,
  storedOf,
  suggestedPlanOf,
  tyraFrom,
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
  const entryFrom = (fileName: string): PlanEntry.Type => {
    const found = recordFoundBySearch(
      incomingRecordOf(wire, `Observation/glucose-${fileName}`, fileName),
      exactMatches(shared)
    )
    return PlanEntry.make(
      found.record,
      Suggestion.make(
        Option.some(RecordChoice.mergeTakingNoField(shared)),
        reasonHoldingMatchesOf(found)
      )
    )
  }
  const earlierEntry = entryFrom('a.har')
  const laterEntry = entryFrom('b.har')
  const plan = ImportPlan.setEdit(
    planOfEntries([earlierEntry, laterEntry]),
    RecordKeyed.keyOf(laterEntry),
    Option.some(IncomingResource.resourceOf(laterEntry))
  )
  return { plan, earlierEntry }
}

/**
 * Three Tyras, `b.har`'s and `c.har`'s combined into `a.har`'s, which is
 * saved as new: with the combined record's JSON as `a.har`'s edit when
 * `isKeptEdited`, else with no edit.
 */
const combinedTyrasPlan = (
  isKeptEdited: boolean
): {
  readonly plan: ImportPlan.Type
  readonly kept: PlanEntry.Type
  readonly merged: readonly [PlanEntry.Type, PlanEntry.Type]
} => {
  const [kept, first, second] = [tyraFrom('a.har'), tyraFrom('b.har'), tyraFrom('c.har')]
  const plan = Either.getOrThrow(
    combineIncomingRecords(planOfEntries([kept, first, second]), {
      terminal: RecordKeyed.keyOf(kept),
      otherConstituents: [RecordKeyed.keyOf(first), RecordKeyed.keyOf(second)],
      editOfTerminal: isKeptEdited ? Option.some(IncomingResource.resourceOf(kept)) : Option.none(),
    })
  )
  return { plan, kept, merged: [first, second] }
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

  it('combines two imported records at once, asking nothing though it removes the other constituent’s edit: the combine dialog has said so', async () => {
    // Arrange — two Tyras, the second edited: combining it into the first removes its edit
    const [first, second] = [tyraFrom('a.har'), tyraFrom('b.har')]
    const plan = ImportPlan.setEdit(
      planOfEntries([first, second]),
      RecordKeyed.keyOf(second),
      Option.some(IncomingResource.resourceOf(second))
    )
    const combination = {
      otherConstituents: [RecordKeyed.keyOf(second)],
      terminal: RecordKeyed.keyOf(first),
      editOfTerminal: Option.none(),
    }
    const changeChoices = changeChoicesChanging()
    const { providedActions } = renderHost(plan, importActionsOf({ changeChoices }))

    // Act
    const outcome = providedActions().combineIncomingRecords(combination)

    // Assert
    expect({
      // Anchored to a presence: the combination removes an edit, which a choice would ask about.
      editsRemoved: ReviewMachine.editsRemovedBy({
        state: reviewingOf(plan),
        event: ReviewMachine.Event.IncomingRecordsCombined(combination),
      }),
      outcome: await outcome,
      made: changeChoices.mock.calls,
      asked: screen.queryByRole('dialog') !== null,
    }).toEqual({
      editsRemoved: [RecordKeyed.keyOf(second)],
      outcome: 'Changed',
      made: [[ReviewMachine.Event.IncomingRecordsCombined(combination)]],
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
      'Your edits were made for the current choices of their records and of the records before them that update the same existing record, so this change removes them. What you typed will be lost.'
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

  it('asks before taking a record out of a combination whose kept record is edited, naming the kept record, and asks nothing when it is not', async () => {
    // Arrange
    const edited = combinedTyrasPlan(true)
    const [first, second] = edited.merged
    const changeChoices = changeChoicesChanging()
    const { providedActions } = renderHost(edited.plan, importActionsOf({ changeChoices }))
    const confirm = (name: string): HTMLElement => screen.getByRole('dialog', { name })

    // Act — one taken out, then both, then one out of a combination with no edit
    act(() => {
      void providedActions().makeChoice([RecordKeyed.keyOf(first)], RecordChoice.SaveAsNewRecord())
    })
    const one = within(confirm('Take this record out of the combination?')).getByText(
      /^What it added/u
    ).textContent
    await userEvent.click(screen.getByRole('button', { name: 'Change and take out' }))
    const madeOnTakeOut = changeChoices.mock.calls.length
    act(() => {
      void providedActions().resetChoices([RecordKeyed.keyOf(first), RecordKeyed.keyOf(second)])
    })
    const both = within(confirm('Take 2 records out of their combinations?')).getByText(
      /^What they added/u
    ).textContent
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    cleanup()
    const unedited = combinedTyrasPlan(false)
    const uneditedChanges = changeChoicesChanging()
    const uneditedHost = renderHost(
      unedited.plan,
      importActionsOf({ changeChoices: uneditedChanges })
    )
    const outcome = await uneditedHost
      .providedActions()
      .makeChoice([RecordKeyed.keyOf(unedited.merged[0])], RecordChoice.SaveAsNewRecord())

    // Assert
    expect({
      one,
      madeOnTakeOut,
      both,
      unedited: {
        outcome,
        asked: screen.queryByRole('dialog') !== null,
        made: uneditedChanges.mock.calls.length,
      },
    }).toEqual({
      one: "What it added to Tyra Banks from a.har stays in that record's JSON: to take that out, edit Tyra Banks from a.har. Its identifiers no longer go with Tyra Banks from a.har: they go with it where it is written, and records that reference it reference it there.",
      madeOnTakeOut: 1,
      both: "What they added to Tyra Banks from a.har stays in that record's JSON: to take that out, edit Tyra Banks from a.har. Their identifiers no longer go with Tyra Banks from a.har: they go with them where they are written, and records that reference them reference them there.",
      unedited: { outcome: 'Changed', asked: false, made: 1 },
    })
  })

  it('words a change of a kept record’s choice that removes its edit as removing the combined record’s JSON, which keeps the records combined', () => {
    // Arrange — the kept record saved as new, its edit the combined record's JSON; picking an existing record for it removes that edit
    const { plan, kept } = combinedTyrasPlan(true)
    const { providedActions } = renderHost(plan, importActionsOf())

    // Act
    act(() => {
      void providedActions().pickExistingRecord(RecordKeyed.keyOf(kept), STORED_TYRA)
    })
    const confirm = screen.getByRole('dialog', { name: "Remove the combined record's JSON?" })

    // Assert
    expect({
      line: within(confirm).getByText(/^This record's JSON/u).textContent,
      action: within(confirm).queryByRole('button', { name: 'Change and remove JSON' }) !== null,
    }).toEqual({
      line: "This record's JSON holds what combining put together from the records combined into it, and any changes made to it. It was made for this record's current choice, so changing it removes it. The records stay combined.",
      action: true,
    })
  })

  it('says both when a change removes an edit and takes a record out of a combination whose kept record keeps its edit, and says a combined record’s JSON is among several edits removed', () => {
    // Arrange — a.har's Tyra kept and edited, b.har's and c.har's combined into her; d.har's Tyra edited
    const { plan: combined, kept, merged } = combinedTyrasPlan(true)
    const editedD = tyraFrom('d.har')
    const plan = ImportPlan.setEdit(
      Either.getOrThrow(
        combineIncomingRecords(planOfEntries([kept, ...merged, editedD]), {
          terminal: RecordKeyed.keyOf(kept),
          otherConstituents: merged.map(RecordKeyed.keyOf),
          editOfTerminal: ImportPlan.get(combined, RecordKeyed.keyOf(kept)).pipe(
            Option.flatMap((entry) => entry.edit)
          ),
        })
      ),
      RecordKeyed.keyOf(editedD),
      Option.some(IncomingResource.resourceOf(editedD))
    )
    const { providedActions } = renderHost(plan, importActionsOf())
    const lineOf = (title: string): string | null =>
      within(screen.getByRole('dialog', { name: title })).getByText(/^1 of these|^2 of these/u)
        .textContent

    // Act — b.har's Tyra out of the combination beside d.har's edit; then the kept record beside d.har
    act(() => {
      void providedActions().makeChoice(
        [RecordKeyed.keyOf(merged[0]), RecordKeyed.keyOf(editedD)],
        RecordChoice.mergeTakingNoField(STORED_TYRA)
      )
    })
    const withTakenOut = lineOf('Remove your edits to 1 record?')
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    })
    act(() => {
      void providedActions().makeChoice(
        [RecordKeyed.keyOf(kept), RecordKeyed.keyOf(editedD)],
        RecordChoice.mergeTakingNoField(STORED_TYRA)
      )
    })
    const withCombinedJson = lineOf('Remove your edits to 2 records?')

    // Assert
    expect({ withTakenOut, withCombinedJson }).toEqual({
      withTakenOut:
        "1 of these records has edits made for its current choice, so changing it removes them. What you typed in it will be lost. This change also takes a record out of its combination with Tyra Banks from a.har. What it added to Tyra Banks from a.har stays in that record's JSON: to take that out, edit Tyra Banks from a.har. Its identifiers no longer go with Tyra Banks from a.har: they go with it where it is written, and records that reference it reference it there.",
      withCombinedJson:
        "2 of these records have edits made for their current choice, so changing it removes them. What you typed in 1 of them will be lost, and so will a combined record's JSON, though the records stay combined.",
    })
  })

  it('counts a kept record’s combined JSON once when a change removes it, and says the record the same change takes out of the combination goes where it is written', () => {
    // Arrange — a.har's Tyra kept and edited, b.har's and c.har's combined into her
    const { plan, kept, merged } = combinedTyrasPlan(true)
    const { providedActions } = renderHost(plan, importActionsOf())

    // Act — the kept record and b.har's Tyra both into the stored Tyra
    act(() => {
      void providedActions().makeChoice(
        [RecordKeyed.keyOf(kept), RecordKeyed.keyOf(merged[0])],
        RecordChoice.mergeTakingNoField(STORED_TYRA)
      )
    })

    // Assert
    expect(
      within(screen.getByRole('dialog', { name: 'Remove your edits to 1 record?' })).getByText(
        /^1 of these/u
      ).textContent
    ).toBe(
      "1 of these records has edits made for its current choice, so changing it removes them. The combined record's JSON will be lost. This change also takes a record out of its combination with Tyra Banks from a.har. Its identifiers no longer go with Tyra Banks from a.har: they go with it where it is written, and records that reference it reference it there."
    )
  })

  it('says a record taken out of a combination as not added takes its identifiers with it, and its referrers keep no written record', () => {
    // Arrange
    const { plan, merged } = combinedTyrasPlan(true)
    const { providedActions } = renderHost(plan, importActionsOf())

    // Act
    act(() => {
      void providedActions().makeChoice([RecordKeyed.keyOf(merged[0])], RecordChoice.DontAdd())
    })

    // Assert
    expect(
      within(
        screen.getByRole('dialog', { name: 'Take this record out of the combination?' })
      ).getByText(/^What it added/u).textContent
    ).toBe(
      "What it added to Tyra Banks from a.har stays in that record's JSON: to take that out, edit Tyra Banks from a.har. Its identifiers no longer go with Tyra Banks from a.har. It is not added, so neither are its identifiers, and records that reference it keep a reference by identifier only, or no reference to it."
    )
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

  it('answers a same-person question that keeps records separate at once when it removes no edit', async () => {
    // Arrange
    const { plan, newEntry } = editedPlan()
    const changeChoices = changeChoicesChanging()
    const { providedActions } = renderHost(plan, importActionsOf({ changeChoices }))
    const answer = { onePerson: Option.none(), savedAsNew: [RecordKeyed.keyOf(newEntry)] }

    // Act
    const outcome = await providedActions().answerSamePersonQuestion(answer)

    // Assert
    expect({
      outcome,
      made: changeChoices.mock.calls,
      asked: screen.queryByRole('dialog') !== null,
    }).toEqual({
      outcome: 'Changed',
      made: [[ReviewMachine.Event.SamePersonAnswered({ answer })]],
      asked: false,
    })
  })

  it('answers with the records combined as new at once, asking nothing, as the combine dialog has said what it replaces', async () => {
    // Arrange
    const { plan, kept, merged } = combinedTyrasPlan(true)
    const changeChoices = changeChoicesChanging()
    const { providedActions } = renderHost(plan, importActionsOf({ changeChoices }))
    const answer = {
      onePerson: Option.some(
        OnePerson.CombinedAsNew({
          terminal: RecordKeyed.keyOf(kept),
          otherConstituents: merged.map((entry) => RecordKeyed.keyOf(entry)),
          editOfTerminal: Option.none(),
        })
      ),
      savedAsNew: [],
    }

    // Act
    const outcome = await providedActions().answerSamePersonQuestion(answer)

    // Assert
    expect({
      outcome,
      made: changeChoices.mock.calls,
      asked: screen.queryByRole('dialog') !== null,
    }).toEqual({
      outcome: 'Changed',
      made: [[ReviewMachine.Event.SamePersonAnswered({ answer })]],
      asked: false,
    })
  })

  it('takes an answer back in one event once the reviewer agrees to lose the combined record’s JSON, which the confirm names', async () => {
    // Arrange
    const [first, second] = ['a.har', 'b.har'].map(
      (fileName) =>
        [
          incomingRecordOf(
            tyraWire({
              identifier: [
                { system: 'https://files.example/account', value: fileName },
                { system: 'https://charts.example/number', value: 'C-9' },
              ],
            }),
            `Tyra Banks ${fileName}`,
            fileName
          ),
          ResourceMatch.NothingFound(),
        ] as const
    )
    if (first === undefined || second === undefined) throw new Error('Two records expected')
    const suggested = suggestedPlanOf([first, second])
    const [kept, other] = suggested.entries
    if (kept === undefined || other === undefined) throw new Error('Two entries expected')
    const plan = Either.getOrThrow(
      applySamePersonAnswer(suggested, {
        onePerson: Option.some(
          OnePerson.CombinedAsNew({
            terminal: RecordKeyed.keyOf(kept),
            otherConstituents: [RecordKeyed.keyOf(other)],
            editOfTerminal: Option.some(IncomingResource.resourceOf(kept)),
          })
        ),
        savedAsNew: [],
      })
    )
    const changeChoices = changeChoicesChanging()
    const { providedActions } = renderHost(plan, importActionsOf({ changeChoices }))
    const key = RecordKeyed.keyOf(other)
    /** Take the answer back, and press the button `named` of the confirm it asks, beside what the confirm says. */
    const takeBackAnswering = async (
      named: string
    ): Promise<{ readonly outcome: ChoiceChangeOutcome; readonly line: string | undefined }> => {
      let outcome: Promise<ChoiceChangeOutcome> | undefined
      act(() => {
        outcome = providedActions().takeBackSamePersonAnswer(key)
      })
      const confirm = screen.getByRole('dialog', { name: 'Change your answer?' })
      const line = [...confirm.querySelectorAll('p')].at(-1)?.textContent
      await userEvent.click(within(confirm).getByRole('button', { name: named }))
      if (outcome === undefined) throw new Error('The action was called')
      return { outcome: await outcome, line }
    }

    // Act
    const cancelled = await takeBackAnswering('Cancel')
    const madeOnceCancelled = changeChoices.mock.calls.length
    const agreed = await takeBackAnswering('Change answer')

    // Assert
    expect({ cancelled, madeOnceCancelled, agreed, made: changeChoices.mock.calls }).toEqual({
      cancelled: {
        outcome: 'Cancelled',
        line: "You are asked about these records again. The combined record's JSON, kept as an edit to Tyra Banks from a.har, will be lost, with any change you made to it.",
      },
      madeOnceCancelled: 0,
      agreed: { outcome: 'Changed', line: cancelled.line },
      made: [[ReviewMachine.Event.SamePersonAnswerTakenBack({ key })]],
    })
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
    const merge = RecordChoice.mergeTakingNoField(storedOf({ ...tyraWire(), id: 'p-1' }))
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
