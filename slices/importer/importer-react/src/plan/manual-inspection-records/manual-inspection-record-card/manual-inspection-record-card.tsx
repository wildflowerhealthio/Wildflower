// oxlint-disable import/max-dependencies -- the card shows a record's choice over the plan's values and the review's possible merges, each importer-core sub-path its own module, and each of its options is its own part
import { literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import {
  type BatchAsRead,
  PlanEntry,
  RecordChoice,
  RecordReviewed,
  type RecordKey,
  RecordKeyed,
  IncomingResource,
} from '@wildflowerhealthio/importer-core/domain'
import { mergeTakingNoField, ReferenceTarget } from '@wildflowerhealthio/importer-core/review'
import { cn, propsAreEffectTsEqual } from '@wildflowerhealthio/react-kitchen-sink'
import { Chip, LinkButton, RadioCardGroup } from '@wildflowerhealthio/react-tundraish'
import { type DateTime, Option } from 'effect'
import { type JSX, memo, useId } from 'react'

import { Code } from '../../code.tsx'
import * as ExistingRecordQuery from '../../existing-picker/existing-record-query.ts'
import { goToRecord } from '../../go-to-record.ts'
import { useImportActions } from '../../import-actions-context.ts'
import * as MergeDifferences from '../../merge-differences.ts'
import { MergingRecordsList } from '../../merging-records-list.tsx'
import { useOpenRecordAction } from '../../open-record-action-context.ts'
import { OpenRecordChevron } from '../../open-record-chevron.tsx'
import { recordDomId } from '../../record-dom-id.ts'
import {
  CHOOSE_ANOTHER_RECORD_LABEL,
  decisionMetaLine,
  EDITED_CHIP,
  mergingRecordsHeading,
  selectRecordLead,
  selectRecordTitle,
} from '../../wording/plan-text.ts'
import * as ReasonTag from '../../wording/reason-tag.ts'
import * as RowText from '../../wording/row-text.ts'
import { useWriteInFlight } from '../../write-in-flight-context.ts'
import { DontAddOptionRow } from './dont-add-option-row.tsx'
import { MergeIntoThisRecordOptionCard } from './merge-into-this-record-option-card.tsx'
import { SaveAsNewOptionCard } from './save-as-new-option-card.tsx'
import styles from './manual-inspection-record-card.module.css'

/** The Save as new choice, whose resource as reviewed the Save as new card shows. */
const SAVE_AS_NEW = RecordChoice.SaveAsNewRecord()

/** What {@link ManualInspectionRecordCard} shows and does. */
interface ManualInspectionRecordCardProps {
  /** What the review says of the record that needs a decision (`recordReviewOf`, narrowed by `ReasonTag.isAskedRecordReview`). */
  readonly recordReview: ReasonTag.AskedRecordReview
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.Zoned
  /** The title of the file the record is listed under (`RecordText.fileTitleOf`). */
  readonly fileTitle: string
  /** The file sets of the batch, whose titles say which file each other record the card names is from: the same object for as long as the plan is up. */
  readonly fileSets: BatchAsRead['fileSets']
  /** Called with the card's own record's key: opens the existing-record picker its list shows. */
  readonly openExistingRecordPicker: (key: RecordKey.Type) => void
}

/**
 * One record that needs a decision: its title, with an Edited chip once the
 * reviewer edited the record, which together are a button that opens the
 * record's sheet, with a chevron at its end; what is known of it; then
 * one option per way to import it, side by side: save it as a new record,
 * use one of the existing records it could merge into, or, on a line of its
 * own, don't add it; then, for a Patient or a Practitioner, a link
 * that opens the existing-record picker, whose record, once picked, is one
 * of the options, selected. Its edge is the warning colour while nothing is
 * chosen. Its list holds which record the picker is open for and shows the
 * picker.
 *
 * @remarks
 * Each option shows the fields the options differ on, an existing record's
 * value bold where the field is one of its differences, and as JSON where
 * it would read alike with the incoming record's though it differs; `name`
 * is the option's title and never a row. Under them it lists the records
 * merged into this one, each a link to its own card or row. While the write is in flight every
 * control is disabled: the title's button, and the rest by one `<fieldset disabled>`. Using an existing record takes the fields that fill a gap
 * in it and none that overwrite one.
 *
 * Exported memoised ({@link ManualInspectionRecordCard}): it renders again only when
 * one of its props changes in value (`propsAreEffectTsEqual`). Its record
 * review is a `Data` value, equal while its parts are, and its list's
 * `openExistingRecordPicker` is the same function on every render. It reads the import's
 * actions (`useImportActions`) and the page's `openRecord`
 * (`useOpenRecordAction`) from context, each the same on every render, and
 * calls them, as `openExistingRecordPicker`, with its record's key. It
 * reads whether the write is in flight from context too
 * (`useWriteInFlight`), which changes only with the phase.
 */
const UnmemoisedManualInspectionRecordCard = ({
  recordReview,
  now,
  fileTitle,
  fileSets,
  openExistingRecordPicker,
}: ManualInspectionRecordCardProps): JSX.Element => {
  const {
    entry,
    label,
    referrers,
    possibleMerges,
    entriesMergingIntoIt,
    mergedIntoIfNotSavedAsNew,
  } = recordReview
  const writeInFlight = useWriteInFlight()
  const { makeChoice } = useImportActions()
  const openRecord = useOpenRecordAction()
  const radioName = useId()
  const titleDomId = useId()
  const choice = RecordReviewed.effectiveChoiceOf(recordReview)
  const isOpen = label === 'Open'
  const title = RowText.rowTitleOf(now, recordReview)
  const resourceType = IncomingResource.resourceTypeOf(recordReview)
  const fields = MergeDifferences.differingFieldsOf(possibleMerges).filter(
    (field) => field !== 'name'
  )
  const handleOpen = (): void => {
    openRecord(RecordKeyed.keyOf(recordReview))
  }
  const handleChoose = (chosen: RecordChoice.Type): void => {
    void makeChoice([RecordKeyed.keyOf(recordReview)], chosen)
  }
  const handlePickExisting = (): void => {
    openExistingRecordPicker(RecordKeyed.keyOf(recordReview))
  }
  const queriableType = ExistingRecordQuery.queriableResourceTypeOf(recordReview)
  return (
    <section
      id={recordDomId(RecordKeyed.keyOf(recordReview))}
      aria-labelledby={titleDomId}
      className={cn(
        styles['manual-inspection-record-card'],
        isOpen && styles['manual-inspection-record-card--open']
      )}
    >
      <div className={styles['manual-inspection-record-card__heading']}>
        <h3 className={styles['manual-inspection-record-card__title']}>
          <button
            type="button"
            className={styles['manual-inspection-record-card__open']}
            disabled={writeInFlight}
            onClick={handleOpen}
          >
            <span className={styles['manual-inspection-record-card__title-text']}>
              <span id={titleDomId}>
                {selectRecordLead({ resourceType, title })} <Code>{fileTitle}</Code>
              </span>
              {RecordReviewed.isEdited(recordReview) ? <Chip>{EDITED_CHIP}</Chip> : null}
            </span>
            <OpenRecordChevron className={styles['manual-inspection-record-card__chevron']} />
          </button>
        </h3>
        <p
          className={cn(
            styles['manual-inspection-record-card__meta'],
            isOpen && styles['manual-inspection-record-card__meta--open']
          )}
        >
          {decisionMetaLine({
            isOpen,
            mergedInto: Option.map(mergedIntoIfNotSavedAsNew, (mergedInto) =>
              RowText.rowTitleOf(now, mergedInto)
            ),
            reason: ReasonTag.decisionReasonOf(entry, possibleMerges),
            referrers,
          })}
        </p>
      </div>
      <fieldset
        disabled={writeInFlight}
        className={styles['manual-inspection-record-card__options']}
      >
        <RadioCardGroup aria-label={selectRecordTitle({ resourceType, title, fileTitle })}>
          <SaveAsNewOptionCard
            name={radioName}
            now={now}
            // An edit of a record nothing is decided for starts from the record itself, so it is kept
            incoming={
              isOpen
                ? RecordReviewed.reviewedResourceOf(entry)
                : PlanEntry.reviewedResourceIfChosen(entry, SAVE_AS_NEW)
            }
            title={title}
            fileTitle={fileTitle}
            fields={fields}
            possibleMerges={possibleMerges}
            referrers={referrers}
            checked={Option.exists(choice, RecordChoice.is('SaveAsNewRecord'))}
            onChoose={handleChoose}
          />
          {possibleMerges.map((possibleMerge) => (
            <MergeIntoThisRecordOptionCard
              key={literalReferenceOf(possibleMerge.into)}
              name={radioName}
              now={now}
              fileSets={fileSets}
              incoming={PlanEntry.reviewedResourceIfChosen(
                entry,
                mergeTakingNoField(possibleMerge)
              )}
              possibleMerge={possibleMerge}
              fileTitle={fileTitle}
              fields={fields}
              fieldsTaken={MergeDifferences.fieldsTakenInto(choice, possibleMerge)}
              referrers={referrers}
              onChoose={handleChoose}
            />
          ))}
          <DontAddOptionRow
            name={radioName}
            stub={ReferenceTarget.stubOf(now, recordReview)}
            referrers={referrers}
            checked={Option.exists(choice, RecordChoice.is('DontAdd'))}
            onChoose={handleChoose}
          />
        </RadioCardGroup>
        {queriableType.pipe(
          Option.map(() => (
            <LinkButton
              key="pick-existing"
              className={styles['manual-inspection-record-card__pick-existing']}
              onClick={handlePickExisting}
            >
              {CHOOSE_ANOTHER_RECORD_LABEL}
            </LinkButton>
          )),
          Option.getOrNull
        )}
      </fieldset>
      {entriesMergingIntoIt.length === 0 ? null : (
        <div className={styles['manual-inspection-record-card__merging-records']}>
          <h4
            className={cn('text-label-2', styles['manual-inspection-record-card__merging-title'])}
          >
            {mergingRecordsHeading({
              isInForce: RecordReviewed.isSavedAsNew(recordReview),
              records: entriesMergingIntoIt.length,
            })}
          </h4>
          <MergingRecordsList
            now={now}
            fileSets={fileSets}
            entries={entriesMergingIntoIt}
            onFollow={goToRecord}
          />
        </div>
      )}
    </section>
  )
}

/** {@link UnmemoisedManualInspectionRecordCard}, memoised over props compared by value (`propsAreEffectTsEqual`). */
const ManualInspectionRecordCard = memo(UnmemoisedManualInspectionRecordCard, propsAreEffectTsEqual)

export { ManualInspectionRecordCard }
export type { ManualInspectionRecordCardProps }
