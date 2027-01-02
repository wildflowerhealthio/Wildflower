import type { ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { afterNextPaint, useValueChangeEffect } from '@wildflowerhealthio/react-kitchen-sink'
import { HashSet, Option } from 'effect'
import { type RefObject, useCallback, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import type {
  ChoiceChangeEvent,
  ChoiceChangeOutcome,
  ImportActions,
} from '../use-import-machine.ts'
import { referrersRetargetedIfMany } from './many-referrers-retargeted.ts'

/** A choice change being applied behind its status. */
interface ChoiceChangeBeingApplied {
  /** The Review machine's state the change is applied to: the review on screen until it is applied. */
  readonly appliedTo: ReviewMachine.State
  /** How many records' references it lands elsewhere, which the status says. */
  readonly retargetedReferrerCount: number
}

/** What {@link useApplyingChoiceStatus} gives. */
interface ApplyingChoiceStatusDelivery {
  /**
   * How many records' references the choice change being applied lands
   * elsewhere, which `ApplyingChoiceStatusOverlay` says; `None` while none is
   * applied behind a status.
   */
  readonly retargetedReferrerCount: Option.Option<number>
  /**
   * Deliver a choice change: at once, or, when it is slow to apply, once
   * its status is painted. Then it resolves once the change is applied,
   * the status gone. One function while `deliverChange` is.
   */
  readonly deliverBehindStatusIfSlow: (change: ChoiceChangeEvent) => Promise<ChoiceChangeOutcome>
}

/**
 * Delivers a choice change that is slow to apply behind a status, and says
 * when that status shows.
 *
 * @remarks
 * A change that lands many records' references elsewhere
 * (`referrersRetargetedIfMany`, over the Review machine's state as it is
 * when the change is delivered) resolves each of them again, which holds
 * the page for seconds at 10,000 records. So its status is committed and
 * painted (`afterNextPaint`) before `deliverChange` is called.
 *
 * `deliverChange` returns before the change is applied
 * (`useImportMachine`), so the status shows until the review on screen is
 * another than the one the change was delivered to, and the action
 * resolves only after that commit: the status is a modal dialog, and a
 * caller that moves focus on `Changed` can only once it has closed. Every
 * other change is delivered at once.
 */
const useApplyingChoiceStatus = ({
  deliverChange,
  reviewMachineState,
  latestReviewMachineState,
}: {
  readonly deliverChange: ImportActions['changeChoices']
  /** The Review machine's state at the review on screen. */
  readonly reviewMachineState: ReviewMachine.State
  /** The same, as of the latest commit, for when a change is delivered. */
  readonly latestReviewMachineState: RefObject<ReviewMachine.State>
}): ApplyingChoiceStatusDelivery => {
  const [beingApplied, setBeingApplied] = useState<Option.Option<ChoiceChangeBeingApplied>>(
    Option.none()
  )
  const tellApplied = useRef<Option.Option<() => void>>(Option.none())
  useValueChangeEffect(reviewMachineState, () => {
    if (Option.isSome(tellApplied.current)) tellApplied.current.value()
    tellApplied.current = Option.none()
  })
  const deliverBehindStatusIfSlow = useCallback(
    (change: ChoiceChangeEvent): Promise<ChoiceChangeOutcome> => {
      const appliedTo = latestReviewMachineState.current
      const manyReferrersRetargeted = referrersRetargetedIfMany({ state: appliedTo, change })
      if (Option.isNone(manyReferrersRetargeted)) return deliverChange(change)
      flushSync(() => {
        setBeingApplied(
          Option.some({
            appliedTo,
            retargetedReferrerCount: HashSet.size(manyReferrersRetargeted.value),
          })
        )
      })
      return afterNextPaint().then(() => {
        const applied = new Promise<void>((resolve) => {
          tellApplied.current = Option.some(resolve)
        })
        return deliverChange(change).then((outcome) => applied.then(() => outcome))
      })
    },
    [deliverChange, latestReviewMachineState]
  )
  return {
    retargetedReferrerCount: beingApplied.pipe(
      Option.filter(({ appliedTo }) => appliedTo === reviewMachineState),
      Option.map(({ retargetedReferrerCount }) => retargetedReferrerCount)
    ),
    deliverBehindStatusIfSlow,
  }
}

export { useApplyingChoiceStatus }
