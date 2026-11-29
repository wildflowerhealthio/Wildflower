import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import type { PlannedRecord } from '@wildflowerhealthio/importer-core'
import type { JSX } from 'react'

import { useFilesRead } from '../import-state/use-files-read.ts'
import { useImportChoices } from '../import-state/use-import-choices.ts'
import { useResolvedPlan } from '../import-state/use-resolved-plan.ts'
import { ExistingPicker } from './existing-picker.tsx'
import type * as ExistingRecordQuery from './existing-record-query.ts'

/** What {@link PlanExistingPicker} picks for. */
interface PlanExistingPickerProps {
  /** The record of the plan under review an existing record is picked for. */
  readonly planned: PlannedRecord.Type
  /** Its type: the picker searches people only. */
  readonly resourceType: ExistingRecordQuery.PersonResourceType
  /** The dialog has closed, and focus is back on what opened it: the opener unmounts the picker. */
  readonly onClosed: () => void
}

/**
 * The existing-record picker for one record of the plan under review: the
 * plan a merge's differences are worked out in, the instant names are
 * judged at, and the pick merging the record into the record picked.
 */
const PlanExistingPicker = ({
  planned,
  resourceType,
  onClosed,
}: PlanExistingPickerProps): JSX.Element => {
  const { plan } = useResolvedPlan()
  const { readAt } = useFilesRead()
  const { chooseExisting } = useImportChoices()
  const handlePick = (existing: FhirResourceWithId): void => {
    chooseExisting(planned.record.key, existing)
  }
  return (
    <ExistingPicker
      now={readAt}
      plan={plan}
      planned={planned}
      resourceType={resourceType}
      onPick={handlePick}
      onClosed={onClosed}
    />
  )
}

export { PlanExistingPicker }
export type { PlanExistingPickerProps }
