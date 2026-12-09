import { PlanEntry, RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import { Menu } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import { ChoiceChangeConfirm, useChoiceChangeConfirm } from '../../choice-change-confirm/index.ts'
import { useImportActions } from '../../import-actions-context.ts'
import {
  createAllLabel,
  DONT_ADD_ANY_LABEL,
  RESET_TO_SUGGESTED_LABEL,
  setEveryLabel,
} from '../../wording/plan-text.ts'
import * as ResourceTypeRows from '../resource-type-group/resource-type-rows.ts'

/** What {@link SetEveryRecordMenu} sets. */
interface SetEveryRecordMenuProps {
  /** The rows of one resource type in a file set's section, folded ones included. */
  readonly rows: ResourceTypeRows.Type
}

/**
 * A file set's resource type group's menu, "Set every Observation": create
 * them all, reset them all to their suggestions, or add none of them. Each
 * item sets every record of the group, those not shown and those folded
 * included. An item that changes the choice of edited records asks first,
 * saying how many edits it removes (`ChoiceChangeConfirm`).
 */
const SetEveryRecordMenu = ({ rows }: SetEveryRecordMenuProps): JSX.Element => {
  const { makeChoice, resetChoices } = useImportActions()
  const { changeAskingIfEditsRemoved, choiceChangeConfirm } = useChoiceChangeConfirm('Records')
  const keys = ResourceTypeRows.keysOf(rows)
  const entries = ResourceTypeRows.entriesOf(rows)
  /** Give every record `choice`, asking first when that removes edits. */
  const chooseForEvery = (choice: RecordChoice.Type): void => {
    changeAskingIfEditsRemoved(
      PlanEntry.editsRemovedBy(entries, (entry) => PlanEntry.withChoice(entry, choice)),
      () => {
        makeChoice(keys, choice)
      }
    )
  }
  return (
    <>
      <Menu
        label={setEveryLabel(rows.resourceType)}
        items={[
          {
            id: 'create-all',
            label: createAllLabel(keys.length),
            onSelect: () => {
              chooseForEvery(RecordChoice.SaveAsNewRecord())
            },
          },
          {
            id: 'reset',
            label: RESET_TO_SUGGESTED_LABEL,
            onSelect: () => {
              changeAskingIfEditsRemoved(
                PlanEntry.editsRemovedBy(entries, PlanEntry.withChoiceCleared),
                () => {
                  resetChoices(keys)
                }
              )
            },
          },
          {
            id: 'dont-add-any',
            label: DONT_ADD_ANY_LABEL,
            destructive: true,
            onSelect: () => {
              chooseForEvery(RecordChoice.DontAdd())
            },
          },
        ]}
      />
      <ChoiceChangeConfirm {...choiceChangeConfirm} />
    </>
  )
}

export { SetEveryRecordMenu }
export type { SetEveryRecordMenuProps }
