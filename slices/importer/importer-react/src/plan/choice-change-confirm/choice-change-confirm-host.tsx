/**
 * Choice change confirm host: the import's choice actions for every
 * control under it, each asking the reviewer first when its change removes
 * edits, and the one confirm they ask with.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { ImportPlan } from '@wildflowerhealthio/importer-core/domain'
import { chooseExisting } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Option } from 'effect'
import { type JSX, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import type { ChoiceChangeOutcome, ImportActions } from '../../use-import-machine.ts'
import { ImportActionsContext, useImportActions } from '../import-actions-context.ts'
import {
  type ChoiceChangeConfirmWording,
  choiceChangeConfirmWording,
} from '../wording/plan-text.ts'
import { ChoiceChangeConfirmDialog } from './choice-change-confirm-dialog.tsx'

/** A choice change waiting on the reviewer's answer: what the confirm says, and what each answer does. */
interface AskedChoiceChange {
  readonly wording: ChoiceChangeConfirmWording
  /** Make the change; the action resolves as it does. */
  readonly confirm: () => void
  /** Make nothing; the action resolves `Cancelled`. */
  readonly cancel: () => void
}

/** What {@link ChoiceChangeConfirmHost} asks about, and for whom. */
interface ChoiceChangeConfirmHostProps {
  /** The plan under review, whose edits a change may remove. */
  readonly plan: ImportPlan.Type
  /** The controls that change choices, which read the actions with `useImportActions`. */
  readonly children: ReactNode
}

/**
 * Provides the import's actions to `children` (`ImportActionsContext`),
 * the choice actions among them asking first, and shows the confirm they
 * ask with after `children`.
 *
 * @remarks
 * An edit is made over where it starts, so a choice change that moves that
 * start removes it (`PlanEntry.withChoice`). `makeChoice`, `resetChoices`
 * and `pickExistingRecord` each work out the plan their change gives and
 * the edits it removes (`ImportPlan.keysWithEditRemoved`). One that removes
 * none is made at once. One that removes some opens the confirm, worded
 * for one record or several by how many records the change names
 * (`choiceChangeConfirmWording`), and is made only on the reviewer's yes: the
 * confirm closes first, so the page is no longer inert and the caller can
 * move focus once the action resolves `Changed`. Cancel changes nothing,
 * and the action resolves `Cancelled`. Every other action is the screen's
 * own.
 *
 * The actions are one object while the screen's are: each reads the plan
 * as it is when called, so a memoised row or card is not rendered again by
 * a new plan, nor by the confirm opening or closing.
 */
const ChoiceChangeConfirmHost = ({ plan, children }: ChoiceChangeConfirmHostProps): JSX.Element => {
  const actions = useImportActions()
  const [asked, setAsked] = useState<Option.Option<AskedChoiceChange>>(Option.none())
  const planRef = useRef(plan)
  useLayoutEffect(() => {
    planRef.current = plan
  }, [plan])
  const confirmingActions = useMemo((): ImportActions => {
    /** Make `change` of `recordCount` records, at once when the plan it gives (`changed`) keeps every edit, else on the reviewer's yes. */
    const changeConfirmingEditRemoval = ({
      recordCount,
      changed,
      change,
    }: {
      readonly recordCount: number
      readonly changed: (plan: ImportPlan.Type) => ImportPlan.Type
      readonly change: () => Promise<ChoiceChangeOutcome>
    }): Promise<ChoiceChangeOutcome> => {
      const before = planRef.current
      const editsRemoved = ImportPlan.keysWithEditRemoved({ before, after: changed(before) })
      if (editsRemoved.length === 0) return change()
      return new Promise((resolve) => {
        setAsked(
          Option.some({
            wording: choiceChangeConfirmWording(
              recordCount === 1 ? 'Record' : 'Records',
              editsRemoved.length
            ),
            confirm: () => {
              void change().then(resolve)
            },
            cancel: () => {
              resolve('Cancelled')
            },
          })
        )
      })
    }
    return {
      ...actions,
      makeChoice: (keys, choice) => {
        const recordKeys = Arr.fromIterable(keys)
        return changeConfirmingEditRemoval({
          recordCount: recordKeys.length,
          changed: (before) => ImportPlan.choose(before, recordKeys, choice),
          change: () => actions.makeChoice(recordKeys, choice),
        })
      },
      resetChoices: (keys) => {
        const recordKeys = Arr.fromIterable(keys)
        return changeConfirmingEditRemoval({
          recordCount: recordKeys.length,
          changed: (before) => ImportPlan.reset(before, recordKeys),
          change: () => actions.resetChoices(recordKeys),
        })
      },
      pickExistingRecord: (key, existing: FhirResourceWithId) =>
        changeConfirmingEditRemoval({
          recordCount: 1,
          changed: (before) =>
            Option.getOrElse(chooseExisting(before, key, existing), () => before),
          change: () => actions.pickExistingRecord(key, existing),
        }),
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

export { ChoiceChangeConfirmHost }
