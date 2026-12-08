import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import type { PlanResolution, Review } from '@wildflowerhealthio/importer-core/review'
import type { JSX } from 'react'

import { RecordSheetSection } from '../../record-sheet-section.tsx'
import { ON_IMPORT_HEADING } from '../../wording/plan-text.ts'
import { OnImportChoice } from './on-import-choice.tsx'
import { useOnImport } from './use-on-import.ts'

/** What {@link OnImport} shows and does. */
interface OnImportProps {
  /** The review the record is read off. */
  readonly review: Review
  /** The record the sheet is open for, as `review` resolves it. */
  readonly resolved: PlanResolution.ResolvedRecord
  /** The record's title in a sentence, which its referrers show it by. */
  readonly title: string
  /** Whether the write is in flight: no choice can be made until it settles. */
  readonly importInFlight: boolean
  /** Called with the record's own key: opens the existing-record picker the sheet shows. */
  readonly openPicker: (key: RecordKey.Type) => void
}

/** The **On import** of a record's sheet: its choice (`OnImportChoice`), read off the review (`onImportOf`). */
const OnImport = ({
  review,
  resolved,
  title,
  importInFlight,
  openPicker,
}: OnImportProps): JSX.Element => {
  const onImport = useOnImport(review, resolved)
  return (
    <RecordSheetSection heading={ON_IMPORT_HEADING}>
      <OnImportChoice
        now={review.readAt}
        entry={resolved.entry}
        title={title}
        {...onImport}
        importInFlight={importInFlight}
        openPicker={openPicker}
      />
    </RecordSheetSection>
  )
}

export { OnImport }
export type { OnImportProps }
