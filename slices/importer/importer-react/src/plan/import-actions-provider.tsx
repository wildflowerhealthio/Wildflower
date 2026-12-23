/**
 * Import actions provider: the import's actions for the review on screen,
 * its choice actions asking the reviewer first when a change removes
 * edits, and the one confirm they ask with.
 *
 * @packageDocumentation
 */
import { RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import { ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { useLatestAsRef } from '@wildflowerhealthio/react-kitchen-sink'
import { Option } from 'effect'
import { type JSX, type ReactNode, useMemo, useState } from 'react'
import { flushSync } from 'react-dom'

import {
  type ChoiceChangeEvent,
  type ChoiceChangeOutcome,
  choiceActionsOf,
  type ImportActions,
} from '../use-import-machine.ts'
import { ApplyingChoiceStatusOverlay } from './applying-choice-status-overlay.tsx'
import { ChoiceChangeConfirmDialog } from './choice-change-confirm-dialog.tsx'
import { makeConfirmScope } from './choice-change-confirm-scope.ts'
import { ImportActionsContext } from './import-actions-context.ts'
import { useApplyingChoiceStatus } from './use-applying-choice-status.ts'
import {
  type ChoiceChangeConfirmWording,
  choiceChangeConfirmWording,
  editRemovesEditsConfirmWording,
} from './wording/plan-text.ts'

/** A choice change, or an edit, waiting on the reviewer's answer: what the confirm says, and what each answer does. */
interface ChangeAwaitingConfirm {
  readonly wording: ChoiceChangeConfirmWording
  /** Make the change; the action resolves as it does. */
  readonly confirm: () => void
  /** Make nothing; the action resolves `Cancelled`. */
  readonly cancel: () => void
}

/** What {@link ImportActionsProvider} provides, and over which review. */
interface ImportActionsProviderProps {
  /** The screen's actions (`useImportMachine`), which deliver each event as it is asked. */
  readonly actions: ImportActions
  /** The Review machine's state at the review on screen, whose plan's edits a choice change may remove. */
  readonly reviewMachineState: ReviewMachine.State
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
 * start removes it: the record's own (`PlanEntry.withChoice`), a later
 * record's into the same record, or that of one merged into it (`ImportPlan.choose`). `makeChoice`, `resetChoices`
 * `pickExistingRecord` and `pickIncomingRecord` each build their Review machine event
 * (`choiceActionsOf`) and hand it to `changeChoices`, which asks the
 * Review machine which edits that event removes
 * (`ReviewMachine.editsRemovedBy`) and delivers that same event. One that
 * removes none is delivered at once. One that removes some opens the
 * confirm, worded for one record or several by how many records the event
 * names, and for whether it removes edits of records merged with them too (`makeConfirmScope`, `choiceChangeConfirmWording`), and is delivered only on the
 * reviewer's yes: the confirm closes first, so the page is no longer inert
 * and the caller can move focus once the action resolves `Changed`.
 * Cancel changes nothing, and the action resolves `Cancelled`.
 *
 * An edit of a record moves where the edits of the records merged with it
 * start too, so `setRecordEdit` asks the same way when it removes the edit
 * of another record (`editRemovesEditsConfirmWording`): whoever asked for
 * it keeps what was typed until the action resolves `Changed`. The edit it
 * replaces, or takes away, is the record's own, which it does not ask
 * about.
 *
 * A change that is slow to apply is delivered behind its status
 * (`useApplyingChoiceStatus`, `ApplyingChoiceStatusOverlay`), once the reviewer
 * has said yes, if asked. Every other change is delivered without a status.
 *
 * The actions are one object while the screen's are: each reads the
 * Review machine as it is when called, so a memoised row or card is not
 * rendered again by a new plan, nor by the confirm opening or closing.
 * Every other action is `actions`' own.
 */
const ImportActionsProvider = ({
  actions,
  reviewMachineState,
  children,
}: ImportActionsProviderProps): JSX.Element => {
  const [changeAwaitingConfirm, setChangeAwaitingConfirm] = useState<
    Option.Option<ChangeAwaitingConfirm>
  >(Option.none())
  const latestReviewMachineState = useLatestAsRef(reviewMachineState)
  const { retargetedReferrerCount, deliverBehindStatusIfSlow } = useApplyingChoiceStatus({
    deliverChange: actions.changeChoices,
    reviewMachineState,
    latestReviewMachineState,
  })
  const askingActions = useMemo((): ImportActions => {
    /** Show the confirm that says `wording`, and `make` the change on the reviewer's yes. */
    const askFirst = (
      wording: ChoiceChangeConfirmWording,
      make: () => Promise<ChoiceChangeOutcome>
    ): Promise<ChoiceChangeOutcome> =>
      new Promise((resolve) => {
        setChangeAwaitingConfirm(
          Option.some({
            wording,
            confirm: () => {
              void make().then(resolve)
            },
            cancel: () => {
              resolve('Cancelled')
            },
          })
        )
      })
    /**
     * Deliver `change` (`deliverBehindStatusIfSlow`), at once when it
     * removes no edit, else on the reviewer's yes.
     */
    const changeChoices = (change: ChoiceChangeEvent): Promise<ChoiceChangeOutcome> => {
      const editsRemoved = ReviewMachine.editsRemovedBy({
        state: latestReviewMachineState.current,
        event: change,
      })
      if (editsRemoved.length === 0) return deliverBehindStatusIfSlow(change)
      return askFirst(
        choiceChangeConfirmWording(makeConfirmScope({ change, editsRemoved }), editsRemoved.length),
        () => deliverBehindStatusIfSlow(change)
      )
    }
    /** Set the edit, at once when it removes the edit of no other record, else on the reviewer's yes. */
    const setRecordEdit: ImportActions['setRecordEdit'] = (key, edit) => {
      const editsOfOthersRemoved = ReviewMachine.editsRemovedBy({
        state: latestReviewMachineState.current,
        event: ReviewMachine.Event.RecordEditSet({ key, edit }),
      }).filter((removed) => !RecordKeyed.sameKey(removed, key))
      return editsOfOthersRemoved.length === 0
        ? actions.setRecordEdit(key, edit)
        : askFirst(editRemovesEditsConfirmWording(editsOfOthersRemoved.length), () =>
            actions.setRecordEdit(key, edit)
          )
    }
    return { ...actions, ...choiceActionsOf(changeChoices), changeChoices, setRecordEdit }
  }, [actions, latestReviewMachineState, deliverBehindStatusIfSlow])
  return (
    <ImportActionsContext value={askingActions}>
      {children}
      {retargetedReferrerCount.pipe(
        Option.map((count) => (
          <ApplyingChoiceStatusOverlay
            key="applying-choice-status-overlay"
            retargetedReferrerCount={count}
          />
        )),
        Option.getOrNull
      )}
      <ChoiceChangeConfirmDialog
        wording={Option.map(changeAwaitingConfirm, ({ wording }) => wording)}
        onConfirm={() => {
          // Close the confirm first, so the page is no longer inert and the
          // change can move focus.
          flushSync(() => {
            setChangeAwaitingConfirm(Option.none())
          })
          if (Option.isSome(changeAwaitingConfirm)) changeAwaitingConfirm.value.confirm()
        }}
        onCancel={() => {
          setChangeAwaitingConfirm(Option.none())
          if (Option.isSome(changeAwaitingConfirm)) changeAwaitingConfirm.value.cancel()
        }}
      />
    </ImportActionsContext>
  )
}

export { ImportActionsProvider }
