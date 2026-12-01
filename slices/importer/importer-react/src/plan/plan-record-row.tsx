import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import type { ImportPlan, RecordChoice } from '@wildflowerhealthio/importer-core'
import { Chip, RecordRow } from '@wildflowerhealthio/react-tundraish'
import { type DateTime, Option } from 'effect'
import { type JSX, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import { ExistingPicker } from './existing-picker.tsx'
import * as ExistingRecordQuery from './existing-record-query.ts'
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
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.DateTime
  /** The plan under review, which the existing-record picker shows a merge's differences in. */
  readonly plan: ImportPlan.Type
  /** The row's last line: its reason tag, and what its section adds to it. */
  readonly reasonLine: string
  readonly onChoose: (choice: RecordChoice.Type) => void
  /** Merge the record into `existing`, an existing record the reviewer picked. */
  readonly onChooseExisting: (existing: FhirResourceWithId) => void
  /** Clear the reviewer's choice, back to the suggestion. */
  readonly onReset: () => void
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
 */
const PlanRecordRow = ({
  row,
  now,
  plan,
  reasonLine,
  onChoose,
  onChooseExisting,
  onReset,
}: PlanRecordRowProps): JSX.Element => {
  const options = rowOptionsOf(row)
  const isChanged = PlanSections.isChanged(row)
  const rowRef = useRef<HTMLDivElement>(null)
  const [isPicking, setIsPicking] = useState(false)
  const { planned } = row.resolved
  const personType = ExistingRecordQuery.personTypeOf(planned.record)
  const handleReset = (): void => {
    // The Reset link takes itself away: commit the reset now, then focus the
    // row's choice, so focus is not left on nothing.
    flushSync(onReset)
    rowRef.current?.querySelector('select')?.focus()
  }
  const handleChoose = (value: RowOptionValue): void => {
    const picked = options.find((option) => option.value === value)
    if (picked !== undefined) onChoose(picked.choice)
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
          <ExistingPicker
            key="existing-picker"
            now={now}
            plan={plan}
            planned={planned}
            resourceType={resourceType}
            onPick={onChooseExisting}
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

export { PlanRecordRow }
export type { PlanRecordRowProps }
