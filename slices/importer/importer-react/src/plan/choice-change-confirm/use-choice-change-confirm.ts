/**
 * Use choice change confirm: a control's confirm before a choice change
 * that removes edits. An edit is made over where it starts, so it goes
 * when the record's choice moves that start (`PlanEntry.withChoice`,
 * `EditStart`): a control asks first, and makes the change only on the
 * reviewer's yes.
 *
 * @packageDocumentation
 */
import { Option } from 'effect'
import { useState } from 'react'
import { flushSync } from 'react-dom'

import { choiceChangeConfirmText } from '../wording/plan-text.ts'
import type { AskedChoiceChange, ChoiceChangeConfirmProps } from './choice-change-confirm.tsx'

/** What {@link useChoiceChangeConfirm} gives a control. */
interface ChoiceChangeConfirming {
  /**
   * Make `change`, which removes `editsRemoved` edits: at once when it
   * removes none, else once the reviewer confirms.
   */
  readonly changeAskingIfEditsRemoved: (editsRemoved: number, change: () => void) => void
  /** The confirm's props, which the control renders (`ChoiceChangeConfirm`). */
  readonly choiceChangeConfirm: ChoiceChangeConfirmProps
}

/**
 * A control's confirm before a choice change removes edits, worded for a
 * control over one record (`Record`) or several (`Records`)
 * (`choiceChangeConfirmText`). On the reviewer's yes the confirm closes,
 * then the change is made, so a change that moves focus can.
 */
const useChoiceChangeConfirm = (scope: 'Record' | 'Records'): ChoiceChangeConfirming => {
  const [asked, setAsked] = useState<Option.Option<AskedChoiceChange>>(Option.none())
  return {
    changeAskingIfEditsRemoved: (editsRemoved, change) => {
      if (editsRemoved === 0) change()
      else setAsked(Option.some({ text: choiceChangeConfirmText(scope, editsRemoved), change }))
    },
    choiceChangeConfirm: {
      asked,
      onConfirm: () => {
        // Close the confirm first, so the page is no longer inert and the
        // change can move focus.
        flushSync(() => {
          setAsked(Option.none())
        })
        if (Option.isSome(asked)) asked.value.change()
      },
      onCancel: () => {
        setAsked(Option.none())
      },
    },
  }
}

export { useChoiceChangeConfirm }
