/**
 * Import actions provider: the import's actions for the review on screen,
 * its choice actions asking the reviewer first when a change removes
 * edits, and the one confirm they ask with.
 *
 * @packageDocumentation
 */
import { ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { Match, Option } from 'effect'
import { type JSX, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import {
  type ChoiceChange,
  type ChoiceChangeOutcome,
  choiceActionsOf,
  type ImportActions,
} from '../use-import-machine.ts'
import { ChoiceChangeConfirmDialog } from './choice-change-confirm-dialog.tsx'
import { ImportActionsContext } from './import-actions-context.ts'
import { type ChoiceChangeConfirmWording, choiceChangeConfirmWording } from './wording/plan-text.ts'

/** A choice change waiting on the reviewer's answer: what the confirm says, and what each answer does. */
interface AskedChoiceChange {
  readonly wording: ChoiceChangeConfirmWording
  /** Make the change; the action resolves as it does. */
  readonly confirm: () => void
  /** Make nothing; the action resolves `Cancelled`. */
  readonly cancel: () => void
}

/** How many records `change` names: its keys, or the one an existing record is picked for. */
const recordCountOf = (change: ChoiceChange): number =>
  Match.valueTags(change, {
    ChoiceMade: ({ keys }) => keys.length,
    ChoicesReset: ({ keys }) => keys.length,
    ExistingRecordPicked: () => 1,
  })

/** What {@link ImportActionsProvider} provides, and over which review. */
interface ImportActionsProviderProps {
  /** The screen's actions (`useImportMachine`), which deliver each event as it is asked. */
  readonly actions: ImportActions
  /** The Review machine at the review on screen, whose plan's edits a choice change may remove. */
  readonly reviewing: ReviewMachine.State
  /** The review on screen, whose components read the actions with `useImportActions`. */
  readonly children: ReactNode
}

/**
 * Provides the import's actions to `children` (`ImportActionsContext`),
 * the choice actions among them asking first, and shows the confirm they
 * ask with after `children`. `ImporterScreen` provides it around the
 * review on screen.
 *
 * @remarks
 * An edit is made over where it starts, so a choice change that moves that
 * start removes it (`PlanEntry.withChoice`). `makeChoice`, `resetChoices`
 * and `pickExistingRecord` each build their Review machine event
 * (`choiceActionsOf`) and hand it to `changeChoices`, which asks the
 * Review machine which edits that event removes
 * (`ReviewMachine.editsRemovedBy`) and delivers that same event. One that
 * removes none is delivered at once. One that removes some opens the
 * confirm, worded for one record or several by how many records the event
 * names (`choiceChangeConfirmWording`), and is delivered only on the
 * reviewer's yes: the confirm closes first, so the page is no longer inert
 * and the caller can move focus once the action resolves `Changed`.
 * Cancel changes nothing, and the action resolves `Cancelled`.
 *
 * The actions are one object while the screen's are: each reads the
 * Review machine as it is when called, so a memoised row or card is not
 * rendered again by a new plan, nor by the confirm opening or closing.
 * Every other action is `actions`' own.
 */
const ImportActionsProvider = ({
  actions,
  reviewing,
  children,
}: ImportActionsProviderProps): JSX.Element => {
  const [asked, setAsked] = useState<Option.Option<AskedChoiceChange>>(Option.none())
  const reviewingRef = useRef(reviewing)
  useLayoutEffect(() => {
    reviewingRef.current = reviewing
  }, [reviewing])
  const confirmingActions = useMemo((): ImportActions => {
    /** Deliver `change` (`actions.changeChoices`), at once when it removes no edit, else on the reviewer's yes. */
    const changeChoices = (change: ChoiceChange): Promise<ChoiceChangeOutcome> => {
      const editsRemoved = ReviewMachine.editsRemovedBy({
        state: reviewingRef.current,
        event: change,
      })
      if (editsRemoved.length === 0) return actions.changeChoices(change)
      return new Promise((resolve) => {
        setAsked(
          Option.some({
            wording: choiceChangeConfirmWording(
              recordCountOf(change) === 1 ? 'Record' : 'Records',
              editsRemoved.length
            ),
            confirm: () => {
              void actions.changeChoices(change).then(resolve)
            },
            cancel: () => {
              resolve('Cancelled')
            },
          })
        )
      })
    }
    // Each choice action builds its event when called (`choiceActionsOf`), not
    // during render, as `changeChoices` reads the latest review from a ref.
    return {
      ...actions,
      makeChoice: (keys, choice) => choiceActionsOf(changeChoices).makeChoice(keys, choice),
      pickExistingRecord: (key, existing) =>
        choiceActionsOf(changeChoices).pickExistingRecord(key, existing),
      resetChoices: (keys) => choiceActionsOf(changeChoices).resetChoices(keys),
      changeChoices,
    }
  }, [actions])
  return (
    <ImportActionsContext value={confirmingActions}>
      {children}
      <ChoiceChangeConfirmDialog
        wording={Option.map(asked, ({ wording }) => wording)}
        onConfirm={() => {
          // Close the confirm first, so the page is no longer inert and the
          // change can move focus.
          flushSync(() => {
            setAsked(Option.none())
          })
          if (Option.isSome(asked)) asked.value.confirm()
        }}
        onCancel={() => {
          setAsked(Option.none())
          if (Option.isSome(asked)) asked.value.cancel()
        }}
      />
    </ImportActionsContext>
  )
}

export { ImportActionsProvider }
