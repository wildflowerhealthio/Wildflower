/**
 * Import actions provider: the import's actions for the review on screen,
 * its choice actions asking the reviewer first when a change removes
 * edits, and the one confirm they ask with.
 *
 * @packageDocumentation
 */
import { type RecordKey, RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import { ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { afterNextPaint } from '@wildflowerhealthio/react-kitchen-sink'
import { Match, Option } from 'effect'
import {
  type JSX,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'

import {
  type ChoiceChangeEvent,
  type ChoiceChangeOutcome,
  choiceActionsOf,
  type ImportActions,
} from '../use-import-machine.ts'
import { ApplyingChoiceStatus } from './applying-choice-status.tsx'
import { ChoiceChangeConfirmDialog } from './choice-change-confirm-dialog.tsx'
import { ImportActionsContext } from './import-actions-context.ts'
import { referrersRetargetedIfMany } from './many-referrers-retargeted.ts'
import {
  type ChoiceChangeConfirmScope,
  type ChoiceChangeConfirmWording,
  choiceChangeConfirmWording,
} from './wording/plan-text.ts'

/** A choice change waiting on the reviewer's answer: what the confirm says, and what each answer does. */
interface AskedChoiceChange {
  readonly wording: ChoiceChangeConfirmWording
  /** Make the change; the action resolves as it does. */
  readonly confirm: () => void
  /** Make nothing; the action resolves `Cancelled`. */
  readonly cancel: () => void
}

/**
 * A choice change being applied with its status shown
 * (`ApplyingChoiceStatus`): the Review machine's state it is applied to,
 * how many records it lands the references of elsewhere, and the open
 * dialog the reviewer made it in.
 */
interface ApplyingChoiceChange {
  readonly appliedTo: ReviewMachine.State
  readonly referrersRetargeted: number
  readonly dialog: Option.Option<HTMLDialogElement>
}

/** The open dialog on top, the last in the document; `None` when none is open. */
const topmostOpenDialog = (): Option.Option<HTMLDialogElement> =>
  Option.fromNullable(
    Array.from(document.querySelectorAll<HTMLDialogElement>('dialog[open]')).at(-1)
  )

/** The keys of the records `change` names: its keys, or the one an existing record is picked for. */
const keysOf = (change: ChoiceChangeEvent): readonly RecordKey.Type[] =>
  Match.valueTags(change, {
    ChoiceMade: ({ keys }) => keys,
    ChoicesReset: ({ keys }) => keys,
    ExistingRecordPicked: ({ key }) => [key],
  })

/**
 * Which records `change` removes the edits of, `editsRemoved`: when every
 * edit removed is of a record it names, by how many it names; else some are
 * of records after them into the same existing record.
 */
const confirmScopeOf = (
  change: ChoiceChangeEvent,
  editsRemoved: readonly RecordKey.Type[]
): ChoiceChangeConfirmScope => {
  const changed = keysOf(change)
  const isOfChangedOnly = editsRemoved.every((removed) =>
    changed.some((key) => RecordKeyed.sameKey(key, removed))
  )
  if (!isOfChangedOnly) return 'RecordsAndLaterRecords'
  return changed.length === 1 ? 'Record' : 'Records'
}

/**
 * A ref that holds `value` as of the latest render, for a callback that is
 * made once and must read the value as it is when called.
 */
const useLatestAsRef = <Value,>(value: Value): RefObject<Value> => {
  const latest = useRef(value)
  useLayoutEffect(() => {
    latest.current = value
  }, [value])
  return latest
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
 * removes none is delivered at once. One that removes some opens the
 * confirm, worded for one record or several by how many records the event
 * names, and for whether it removes edits of later records into the same
 * existing record too (`confirmScopeOf`, `choiceChangeConfirmWording`), and is delivered only on the
 * reviewer's yes: the confirm closes first, so the page is no longer inert
 * and the caller can move focus once the action resolves `Changed`.
 * Cancel changes nothing, and the action resolves `Cancelled`.
 *
 * A change that lands many records' references elsewhere
 * (`referrersRetargetedIfMany`) resolves each of them again, which holds
 * the page for seconds at 10,000 records. Once the reviewer has said yes,
 * if asked, its status (`ApplyingChoiceStatus`) is committed and painted
 * (`afterNextPaint`) before the change is delivered, and shows until the
 * review on screen is another. Until then a choice change makes nothing
 * and resolves `Cancelled`. Every other change is delivered at once.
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
  const [asked, setAsked] = useState<Option.Option<AskedChoiceChange>>(Option.none())
  const [applying, setApplying] = useState<Option.Option<ApplyingChoiceChange>>(Option.none())
  const latestReviewMachineState = useLatestAsRef(reviewMachineState)
  const latestApplying = useLatestAsRef(applying)
  const confirmingActions = useMemo((): ImportActions => {
    /** Whether a choice change is being applied to the review on screen. */
    const isApplying = (): boolean =>
      Option.exists(
        latestApplying.current,
        ({ appliedTo }) => appliedTo === latestReviewMachineState.current
      )
    /**
     * Deliver `change` (`actions.changeChoices`): at once, or, when it lands
     * many records' references elsewhere (`referrersRetargetedIfMany`), once
     * its status is painted, since applying it holds the page.
     */
    const deliver = (change: ChoiceChangeEvent): Promise<ChoiceChangeOutcome> => {
      const appliedTo = latestReviewMachineState.current
      const referrersRetargeted = referrersRetargetedIfMany({ state: appliedTo, change })
      if (Option.isNone(referrersRetargeted)) return actions.changeChoices(change)
      flushSync(() => {
        setApplying(
          Option.some({
            appliedTo,
            referrersRetargeted: referrersRetargeted.value.length,
            dialog: topmostOpenDialog(),
          })
        )
      })
      return afterNextPaint().then(() => actions.changeChoices(change))
    }
    /**
     * Deliver `change` ({@link deliver}), at once when it removes no edit,
     * else on the reviewer's yes. While another is applied it makes
     * nothing.
     */
    const changeChoices = (change: ChoiceChangeEvent): Promise<ChoiceChangeOutcome> => {
      if (isApplying()) return Promise.resolve('Cancelled')
      const editsRemoved = ReviewMachine.editsRemovedBy({
        state: latestReviewMachineState.current,
        event: change,
      })
      if (editsRemoved.length === 0) return deliver(change)
      return new Promise((resolve) => {
        setAsked(
          Option.some({
            wording: choiceChangeConfirmWording(
              confirmScopeOf(change, editsRemoved),
              editsRemoved.length
            ),
            confirm: () => {
              void deliver(change).then(resolve)
            },
            cancel: () => {
              resolve('Cancelled')
            },
          })
        )
      })
    }
    return { ...actions, ...choiceActionsOf(changeChoices), changeChoices }
  }, [actions, latestReviewMachineState, latestApplying])
  const applyingOnScreen = Option.filter(
    applying,
    ({ appliedTo }) => appliedTo === reviewMachineState
  )
  return (
    <ImportActionsContext value={confirmingActions}>
      {children}
      {applyingOnScreen.pipe(
        Option.map(({ referrersRetargeted, dialog }) => (
          <ApplyingChoiceStatus
            key="applying-choice-status"
            referrersRetargeted={referrersRetargeted}
            dialog={dialog}
          />
        )),
        Option.getOrNull
      )}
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
