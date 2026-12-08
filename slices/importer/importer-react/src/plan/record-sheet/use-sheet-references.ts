/**
 * Use sheet references: what a record's sheet reads once of the references
 * between its record and the others of the plan, for the sections that
 * show them.
 *
 * @packageDocumentation
 */
import type { PlanResolution, Review } from '@wildflowerhealthio/importer-core/review'
import { useMemo } from 'react'

import { type ReferencedRecords, referencedRecordsOf } from '../wording/row-text.ts'
import * as SheetReferences from './sheet-references.ts'

/** What {@link useSheetReferences} gives a record's sheet. */
interface SheetReferencesRead {
  /** Every record of the review's resolution, titled once (`referencedRecordsOf`). */
  readonly referencedRecords: ReferencedRecords
  /** The records that reference the sheet's record, with the fields they do so in (`SheetReferences.referrersOf`). */
  readonly referrers: readonly SheetReferences.Referrer[]
}

/**
 * The references a sheet's sections read, worked out once for the sheet:
 * every record titled once per resolution, and the referrers of
 * `resolved`'s record.
 */
const useSheetReferences = (
  review: Review,
  resolved: PlanResolution.ResolvedRecord
): SheetReferencesRead => {
  const { readAt, resolution } = review
  const { key } = resolved.entry.record
  const referencedRecords = useMemo(
    () => referencedRecordsOf(readAt, resolution),
    [readAt, resolution]
  )
  const referrers = useMemo(
    () => SheetReferences.referrersOf(referencedRecords, review, key),
    [referencedRecords, review, key]
  )
  return { referencedRecords, referrers }
}

export { useSheetReferences }
export type { SheetReferencesRead }
