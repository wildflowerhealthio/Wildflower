// oxlint-disable import/max-dependencies -- the sheet lays out its heading, its six sections, its edit links, the picker and the editor, each a file of its own
import { type RecordKey, IncomingResource } from '@wildflowerhealthio/importer-core/domain'
import type { PlanResolution, Review } from '@wildflowerhealthio/importer-core/review'
import { Dialog } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, useState } from 'react'

import { ExistingPicker } from '../existing-picker/existing-picker.tsx'
import { goToCard } from '../go-to-card.ts'
import * as RecordText from '../wording/record-text.ts'
import type { ReferencedRecords } from '../wording/row-text.ts'
import { ChangedFieldsSection } from './changed-fields/changed-fields-section.tsx'
import { CombinedRecordsSection } from './combined-records/combined-records-section.tsx'
import { WrittenReferenceDetails } from './details/written-reference-details.tsx'
import { IncomingReferenceCountsSection } from './incoming-reference-counts/incoming-reference-counts-section.tsx'
import { OutgoingReferencesSection } from './outgoing-references/outgoing-references-section.tsx'
import { RecordChoiceSection } from './record-choice/record-choice-section.tsx'
import { RecordEditLinks } from './record-edit/record-edit-links.tsx'
import { RecordSheetHeading } from './record-sheet-heading.tsx'
import { ResourceEditor } from './resource-editor/resource-editor.tsx'
import { StubbedReferrersSection } from './stubbed-referrers/stubbed-referrers-section.tsx'
import { useRecordSheetModel } from './use-record-sheet-model.ts'
import styles from './record-sheet.module.css'

/** What {@link RecordSheet} shows and does. */
interface RecordSheetProps {
  /** The review the record is read off. */
  readonly review: Review
  /** Every record of the review's resolution, titled once (`useReferencedRecords`). */
  readonly referencedRecords: ReferencedRecords
  /** The record the sheet is open for, as `review` resolves it. */
  readonly resolved: PlanResolution.ResolvedRecord
  /** Whether the files are read again under changed settings: no edit can be started until that settles. */
  readonly isReadingAgain: boolean
  /** Make the record under `key` the sheet's active record, in place of this one. */
  readonly switchActiveRecord: (key: RecordKey.Type) => void
  /**
   * The sheet has closed, by Escape, its × or its backdrop, and focus is
   * back on what opened it when that is still on the page: the opener
   * unmounts the sheet.
   */
  readonly onClosed: () => void
}

/**
 * The record sheet: everything about one record of the plan and its
 * choice, in a `Dialog` titled by the record's FHIR resource type. Top to
 * bottom: its heading (`RecordSheetHeading`); **On import**, its choice
 * (`RecordChoiceSection`); **Combined into this record**, the records combined
 * into a kept record (`CombinedRecordsSection`); **Changed fields**,
 * **Referencing records**, **Referenced by** and **References**; the links
 * into its JSON editor
 * (`RecordEditLinks`); and its Details (`WrittenReferenceDetails`). Each
 * section reads what it shows, and whether it shows, in a hook of its own.
 *
 * @remarks
 * A record in a combination has no edit links: its question's card holds the
 * combined record's JSON. The link to that card closes the sheet first, so
 * the page is no longer inert when the card takes focus.
 *
 * The page titles every record once (`useReferencedRecords`); the sheet's
 * hook (`useRecordSheetModel`) works out the record's referrers, which the
 * sections read, the existing-record picker its choice opens, and the
 * editor of its JSON (`ResourceEditor`). The sheet shows the picker and the
 * editor after its own dialog, so each opens over the sheet.
 */
const RecordSheet = ({
  review,
  referencedRecords,
  resolved,
  isReadingAgain,
  switchActiveRecord,
  onClosed,
}: RecordSheetProps): JSX.Element => {
  const {
    titleRef: recordSheetTitleRef,
    title: recordSheetTitle,
    referrers: recordReferrers,
    literalReference: recordLiteralReference,
    openExistingRecordPicker,
    existingRecordPicker,
    openResourceEditor,
    resourceEditor,
    handleSwitchActiveRecord: handleFollowReference,
    isInCombination,
    otherConstituents,
  } = useRecordSheetModel(switchActiveRecord, review, referencedRecords, resolved)
  const [cardToGoTo, setCardToGoTo] = useState<Option.Option<string>>(Option.none())
  const handleClosed = (): void => {
    onClosed()
    if (Option.isSome(cardToGoTo)) goToCard(cardToGoTo.value)
  }
  return (
    <>
      <Dialog
        open={Option.isNone(cardToGoTo)}
        onClose={handleClosed}
        title={IncomingResource.resourceTypeOf(resolved)}
      >
        <div className={styles['record-sheet']}>
          <RecordSheetHeading
            ref={recordSheetTitleRef}
            title={recordSheetTitle}
            record={resolved}
            fileTitle={RecordText.fileTitleOf(review, resolved)}
            recordsCombinedIntoIt={otherConstituents.length}
          />
          <RecordChoiceSection
            review={review}
            resolved={resolved}
            openExistingRecordPicker={openExistingRecordPicker}
            onGoToCard={(domId) => {
              setCardToGoTo(Option.some(domId))
            }}
          />
          <CombinedRecordsSection
            now={review.readAt}
            batch={review}
            otherConstituents={otherConstituents}
          />
          <ChangedFieldsSection
            review={review}
            resolved={resolved}
            titleRef={recordSheetTitleRef}
          />
          <StubbedReferrersSection resolved={resolved} referrers={recordReferrers} />
          <IncomingReferenceCountsSection referrers={recordReferrers} />
          <OutgoingReferencesSection
            referencedRecords={referencedRecords}
            resolved={resolved}
            switchActiveRecord={handleFollowReference}
          />
          {isInCombination ? null : (
            <RecordEditLinks
              record={resolved}
              isReadingAgain={isReadingAgain}
              openResourceEditor={openResourceEditor}
              titleRef={recordSheetTitleRef}
            />
          )}
          <WrittenReferenceDetails literalReference={recordLiteralReference} />
        </div>
      </Dialog>
      {existingRecordPicker.pipe(
        Option.map((pickerProps) => <ExistingPicker key="existing-picker" {...pickerProps} />),
        Option.getOrNull
      )}
      {resourceEditor.pipe(
        Option.map((editorProps) => <ResourceEditor key="resource-editor" {...editorProps} />),
        Option.getOrNull
      )}
    </>
  )
}

export { RecordSheet }
