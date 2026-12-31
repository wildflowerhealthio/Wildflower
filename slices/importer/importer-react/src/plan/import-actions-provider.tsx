/**
 * Import actions provider: the import's actions for the review on screen,
 * its choice actions asking the reviewer first when a change removes
 * edits or takes records out of edited combinations, and the one confirm they
 * ask with.
 *
 * @packageDocumentation
 */
import { ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { useLatestAsRef } from '@wildflowerhealthio/react-kitchen-sink'
import { Array as Arr, Option } from 'effect'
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
import { ChoiceChangeConfirmScope, makeConfirmScope } from './choice-change-confirm-scope.ts'
import { ImportActionsContext } from './import-actions-context.ts'
import { useApplyingChoiceStatus } from './use-applying-choice-status.ts'
import { type ChoiceChangeConfirmWording, choiceChangeConfirmWording } from './wording/plan-text.ts'

/** A choice change waiting on the reviewer's answer: what the confirm says, and what each answer does. */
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
 * start removes it: the record's own (`PlanEntry.withChoice`), or a later
 * record's into the same existing record (`ImportPlan.choose`). `makeChoice`, `resetChoices`
 * and `pickExistingRecord` each build their Review machine event
 * (`choiceActionsOf`) and hand it to `changeChoices`, which asks the
 * Review machine which edits that event removes
 * (`ReviewMachine.editsRemovedBy`) and delivers that same event. One that
 * removes some opens the confirm, worded for one record or several by how
 * many records the event names, for a record with records combined into it,
 * whose edit is the combined record's JSON, and for whether it removes edits
 * of later records into the same existing record too. One that removes
 * none but takes records out of combinations whose kept records are edited opens
 * it too, naming those kept records, whose JSON still holds what the
 * records added (`makeConfirmScope`, `choiceChangeConfirmWording`). Any
 * other is delivered at once. One that asks is delivered only on the
 * reviewer's yes: the confirm closes first, so the page is no longer inert
 * and the caller can move focus once the action resolves `Changed`.
 * Cancel changes nothing, and the action resolves `Cancelled`.
 *
 * `combineIncomingRecords` does not ask: the combine dialog
 * (`CombineRecordsDialog`) says which edits the combination removes before it is
 * confirmed, so its event is delivered at once. Nor does
 * `answerSamePersonQuestion`: its combination goes through that dialog, and
 * keeping records separate removes no edit. `takeBackSamePersonAnswer` asks
 * when a combined record's JSON goes with the answer
 * (`ChoiceChangeConfirmScope.SamePersonAnswer`), else as `resetChoices` does.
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
    /** Make a change with `deliver` once the reviewer says yes to `scope`; `Cancelled` when they do not. */
    const deliverOnYes = (
      scope: ChoiceChangeConfirmScope,
      deliver: () => Promise<ChoiceChangeOutcome>
    ): Promise<ChoiceChangeOutcome> =>
      new Promise((resolve) => {
        setChangeAwaitingConfirm(
          Option.some({
            wording: choiceChangeConfirmWording(scope),
            confirm: () => {
              void deliver().then(resolve)
            },
            cancel: () => {
              resolve('Cancelled')
            },
          })
        )
      })
    /**
     * Deliver `change` (`deliverBehindStatusIfSlow`), at once when it
     * asks nothing (`makeConfirmScope`), else on the reviewer's yes.
     */
    const changeChoices = (change: ChoiceChangeEvent): Promise<ChoiceChangeOutcome> => {
      const state = latestReviewMachineState.current
      const editsRemoved = ReviewMachine.editsRemovedBy({ state, event: change })
      const scope = makeConfirmScope({ review: state.review, change, editsRemoved })
      return Option.match(scope, {
        onNone: () => deliverBehindStatusIfSlow(change),
        onSome: (asked) => deliverOnYes(asked, () => deliverBehindStatusIfSlow(change)),
      })
    }
    const takeBackSamePersonAnswer: ImportActions['takeBackSamePersonAnswer'] = ({
      decided,
      combinedJsons,
    }) => {
      const reset = ReviewMachine.Event.ChoicesReset({ keys: decided })
      if (combinedJsons.length === 0) return changeChoices(reset)
      const editsRemoved = Arr.dedupe([
        ...ReviewMachine.editsRemovedBy({
          state: latestReviewMachineState.current,
          event: reset,
        }),
        ...combinedJsons,
      ])
      return deliverOnYes(
        ChoiceChangeConfirmScope.SamePersonAnswer({
          editsRemoved: editsRemoved.length,
          combinedJsons: combinedJsons.length,
        }),
        async () => {
          const outcome = await deliverBehindStatusIfSlow(reset)
          for (const key of combinedJsons) actions.setRecordEdit(key, Option.none())
          return outcome
        }
      )
    }
    return {
      ...actions,
      ...choiceActionsOf(changeChoices),
      changeChoices,
      combineIncomingRecords: (combination) =>
        deliverBehindStatusIfSlow(ReviewMachine.Event.IncomingRecordsCombined(combination)),
      answerSamePersonQuestion: (answer) =>
        deliverBehindStatusIfSlow(ReviewMachine.Event.SamePersonAnswered(answer)),
      takeBackSamePersonAnswer,
    }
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
