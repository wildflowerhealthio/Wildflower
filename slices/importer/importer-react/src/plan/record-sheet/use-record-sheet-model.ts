/**
 * The record sheet's logic: its title, the records that reference its
 * record (`useReferrers`), which its sections read, the existing-record
 * picker its choice opens, the editor of its JSON, the
 * literal its Details show, and the handler that shows another record of
 * the import in its place. Each section reads what it shows in a hook of
 * its own.
 *
 * @packageDocumentation
 */
import {
  type PlanEntry,
  RecordChoice,
  RecordReviewed,
  type RecordKey,
  RecordKeyed,
  IncomingResource,
} from '@wildflowerhealthio/importer-core/domain'
import {
  PlanResolution,
  recordReviewOf,
  resourceEditStartsFrom,
  type Review,
} from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import { type RefObject, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import type { ExistingPickerProps } from '../existing-picker/existing-picker.tsx'
import { useExistingRecordPicking } from '../existing-picker/use-existing-record-picking.ts'
import { useImportActions } from '../import-actions-context.ts'
import { editConsequenceOf } from '../wording/plan-text.ts'
import { type ReferencedRecords, rowTitleOf } from '../wording/row-text.ts'
import type { ResourceEditorProps } from './resource-editor/resource-editor.tsx'
import { type Referrer, useReferrers } from './use-referrers.ts'

/** What {@link useRecordSheetModel} gives the sheet. */
interface RecordSheetModel {
  /** The records that reference this one, with the fields they do so in (`useReferrers`). */
  readonly referrers: readonly Referrer[]
  /** The sheet's title element, focusable from script (`tabIndex={-1}`). */
  readonly titleRef: RefObject<HTMLHeadingElement | null>
  /** The record's title (`rowTitleOf`), which its heading and sections name it by. */
  readonly title: string
  /** The literal the record is written under or links to, which its Details show; `None` when it is not added. */
  readonly literalReference: Option.Option<string>
  /** Open the existing-record picker for the record under `key` (`useExistingRecordPicking`). */
  readonly openExistingRecordPicker: (key: RecordKey.Type) => void
  /** What the picker shows and does while it is open; `None` while it is closed. */
  readonly existingRecordPicker: Option.Option<ExistingPickerProps>
  /** Open the editor of the record's JSON. */
  readonly openResourceEditor: () => void
  /** What the editor of the record's JSON shows and does while it is open; `None` while it is closed. */
  readonly resourceEditor: Option.Option<ResourceEditorProps>
  /** Show the record under `key` in the sheet, in place of this one, and focus its title. */
  readonly handleSwitchActiveRecord: (key: RecordKey.Type) => void
  /** Whether a same-person question's answer combines the record with others, which leaves it no edit of its own. */
  readonly isInCombination: boolean
  /** The entries of the records combined into the record (`RecordReview`'s `otherConstituents`). */
  readonly otherConstituents: readonly PlanEntry.Type[]
}

/**
 * The record sheet's logic for `resolved`'s record.
 *
 * @remarks
 * Following a reference makes the other record the sheet's active record
 * (`switchActiveRecord`). The row followed is gone once it is shown, so it is shown
 * at once and focus goes to its title (`titleRef`), not left on nothing.
 *
 * The picker is over this one record (`useExistingRecordPicking`). When it
 * closes and what opened it is gone, focus goes to the title too.
 *
 * The editor edits what an edit of the record starts from
 * (`resourceEditStartsFrom`): its edit, so an edit is changed from where it
 * stands; else, for a merge, what the merge writes; else the record's
 * resource. It says which of a merge's and a new record's it writes over. A
 * kept edit replaces the record's resource (the import's `setRecordEdit`,
 * `useImportActions`).
 *
 * @param switchActiveRecord - Make the record under a key the sheet's active record
 * @param review - The review the record is read off
 * @param referencedRecords - Every record of the review's resolution,
 *   titled once (`useReferencedRecords`)
 * @param resolved - The record the sheet is open for, as `review` resolves it
 */
const useRecordSheetModel = (
  switchActiveRecord: (key: RecordKey.Type) => void,
  review: Review,
  referencedRecords: ReferencedRecords,
  resolved: PlanResolution.ResolvedRecord
): RecordSheetModel => {
  const { setRecordEdit } = useImportActions()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const [isResourceEditorOpen, setResourceEditorOpen] = useState(false)
  const { entry } = resolved
  const { readAt, plan, possibleMerges } = review
  const { openExistingRecordPicker, existingRecordPicker } = useExistingRecordPicking(
    titleRef,
    readAt,
    review,
    plan,
    [entry]
  )
  const referrers = useReferrers(review, referencedRecords, resolved)
  const title = rowTitleOf(readAt, entry)
  const resourceEditor: Option.Option<ResourceEditorProps> = isResourceEditorOpen
    ? Option.some({
        title,
        consequence: editConsequenceOf(
          Option.filter(RecordReviewed.effectiveChoiceOf(entry), RecordChoice.isTerminal)
        ),
        resource: resourceEditStartsFrom(possibleMerges, entry),
        onEdit: (edit) => {
          setRecordEdit(RecordKeyed.keyOf(entry), Option.some(edit))
        },
        onClosed: () => {
          setResourceEditorOpen(false)
        },
      })
    : Option.none()
  const handleSwitchActiveRecord = (key: RecordKey.Type): void => {
    flushSync(() => {
      switchActiveRecord(key)
    })
    titleRef.current?.focus()
  }
  const { terminalEntryIfCombined, otherConstituents } = recordReviewOf(review, resolved)
  return {
    referrers,
    titleRef,
    title,
    literalReference: Option.map(PlanResolution.idIfWrittenOrLinked(resolved), (recordId) =>
      IncomingResource.literalReferenceUnder(entry, recordId)
    ),
    openExistingRecordPicker,
    existingRecordPicker,
    openResourceEditor: () => {
      setResourceEditorOpen(true)
    },
    resourceEditor,
    handleSwitchActiveRecord,
    isInCombination: Option.isSome(terminalEntryIfCombined) || otherConstituents.length > 0,
    otherConstituents,
  }
}

export { useRecordSheetModel }
