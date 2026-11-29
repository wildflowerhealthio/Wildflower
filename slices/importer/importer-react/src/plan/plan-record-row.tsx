import type { RecordChoice, RecordKey } from '@wildflowerhealthio/importer-core'
import { Chip, RecordRow } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, memo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import * as ExistingRecordQuery from './existing-record-query.ts'
import { PlanExistingPicker } from './plan-existing-picker.tsx'
import * as PlanSections from './plan-sections.ts'
import {
  CHANGED_CHIP,
  CHOOSE_ANOTHER_EXISTING_LABEL,
  onImportLabel,
  SELECT_PLACEHOLDER,
  USE_EXISTING_LINK_LABEL,
} from './plan-text.ts'
import { RowDetailText } from './row-detail-text.tsx'
import { type RowOptionValue, rowOptionsOf, selectedValueOf } from './row-options.ts'

/** What {@link PlanRecordRow} shows and does. */
interface PlanRecordRowProps {
  readonly row: PlanSections.Row
  /** The row's last line: its reason tag, and what its section adds to it. */
  readonly reasonLine: string
  /** Make `choice` the reviewer's choice for every record under one of `keys`: the row's own key. */
  readonly onChoose: (keys: Iterable<RecordKey.Type>, choice: RecordChoice.Type) => void
  /** Clear the reviewer's choice for every record under one of `keys`, back to its suggestion: the row's own key. */
  readonly onReset: (keys: Iterable<RecordKey.Type>) => void
}

/**
 * One record decided automatically: its title, with a Changed chip once the
 * reviewer changed its choice, its detail, its reason line, and its choice:
 * use one of its existing records, save it as a new record, or don't add it.
 * Reset is offered only for a changed row; it takes itself away, so once the
 * row is back to its suggestion, focus moves to the row's choice. A Patient's
 * or a Practitioner's row also links to the existing-record picker: "Use
 * existing…" while it has no existing record, else "Choose another existing
 * record…"; the picker puts focus back on the link when it closes.
 *
 * @remarks
 * Memoised: it renders again only when a prop changes. Its row is the same
 * object while its resolved record, its text and its possible merges are
 * (`PlanSections.sectionsOf`), so after a choice only the rows whose record
 * the choice touches render again: the row of the record chosen for; of a
 * record naming it, whose detail shows its title and whether it is added;
 * of a record sharing a server record with it; of a placeholder it names;
 * and of a record whose possible merges the choice changes. It is handed the
 * import's own `choose` and `reset`, the same functions every render, and
 * calls them with its record's key.
 */
const PlanRecordRow = memo(
  ({ row, reasonLine, onChoose, onReset }: PlanRecordRowProps): JSX.Element => {
    const options = rowOptionsOf(row)
    const isChanged = PlanSections.isChanged(row)
    const rowRef = useRef<HTMLDivElement>(null)
    const [isPicking, setIsPicking] = useState(false)
    const { planned } = row.resolved
    const { key } = planned.record
    const personType = ExistingRecordQuery.personTypeOf(planned.record)
    const handleReset = (): void => {
      // The Reset link takes itself away: commit the reset now, then focus the
      // row's choice, so focus is not left on nothing.
      flushSync(() => {
        onReset([key])
      })
      rowRef.current?.querySelector('select')?.focus()
    }
    const handleChoose = (value: RowOptionValue): void => {
      const picked = options.find((option) => option.value === value)
      if (picked !== undefined) onChoose([key], picked.choice)
    }
    const handlePickExisting = (): void => {
      setIsPicking(true)
    }
    return (
      <>
        <RecordRow
          ref={rowRef}
          title={row.title}
          badge={isChanged ? <Chip>{CHANGED_CHIP}</Chip> : null}
          detail={<RowDetailText detail={row.detail} />}
          reason={reasonLine}
          choices={options}
          choice={Option.getOrNull(
            selectedValueOf(
              planned,
              row.possibleMerges.map(({ possibleMerge }) => possibleMerge)
            )
          )}
          placeholder={SELECT_PLACEHOLDER}
          onChoose={handleChoose}
          choiceLabel={onImportLabel(row.title)}
          onReset={isChanged ? handleReset : undefined}
          action={Option.getOrUndefined(
            Option.map(personType, () => ({
              label:
                row.possibleMerges.length === 0
                  ? USE_EXISTING_LINK_LABEL
                  : CHOOSE_ANOTHER_EXISTING_LABEL,
              onClick: handlePickExisting,
            }))
          )}
        />
        {personType.pipe(
          Option.filter(() => isPicking),
          Option.map((resourceType) => (
            <PlanExistingPicker
              key="existing-picker"
              planned={planned}
              resourceType={resourceType}
              onClosed={() => {
                setIsPicking(false)
              }}
            />
          )),
          Option.getOrNull
        )}
      </>
    )
  }
)

export { PlanRecordRow }
export type { PlanRecordRowProps }
