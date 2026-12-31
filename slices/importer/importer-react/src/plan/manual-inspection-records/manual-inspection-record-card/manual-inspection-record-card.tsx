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
import { ReferenceTarget } from '@wildflowerhealthio/importer-core/review'
import {
  cn,
  propsAreEffectTsEqual,
  useFallbackFocusOnUnmount,
} from '@wildflowerhealthio/react-kitchen-sink'
import { Chip, LinkButton, RadioCardGroup } from '@wildflowerhealthio/react-tundraish'
import { type DateTime, Option } from 'effect'
import { type JSX, memo, type RefObject, useId, useRef } from 'react'

import { Code } from '../../code.tsx'
import { CombinedRecordsList } from '../../combined-records-list.tsx'
import * as ExistingRecordQuery from '../../existing-picker/existing-record-query.ts'
import { useImportActions } from '../../import-actions-context.ts'
import * as MergeDifferences from '../../merge-differences.ts'
import { useOpenRecordAction } from '../../open-record-action-context.ts'
import { OpenRecordChevron } from '../../open-record-chevron.tsx'
import {
  CHOOSE_ANOTHER_EXISTING_LABEL,
  decisionMetaLine,
  editChipOf,
  COMBINED_INTO_THIS_HEADING,
  selectRecordLead,
  selectRecordTitle,
} from '../../wording/plan-text.ts'
import * as ReasonTag from '../../wording/reason-tag.ts'
import * as RowText from '../../wording/row-text.ts'
import { useWriteInFlight } from '../../write-in-flight-context.ts'
import { CombinedIntoKeptOptionCard } from './combined-into-kept-option-card.tsx'
import { DontAddOptionRow } from './dont-add-option-row.tsx'
import { MergeIntoThisExistingOptionCard } from './merge-into-this-existing-option-card.tsx'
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
  /** Where the record goes with its kept record, as a sentence that names that record (`CombinedRecordText.combinedIntoTextWithWayOutOf`); `None` for a record combined into no imported record. */
  readonly combinedInto: Option.Option<string>
  /** The card's DOM id, which the write bar scrolls to. */
  readonly domId: string
  /** Called with the card's own record's key: opens the existing-record picker its list shows. */
  readonly openExistingRecordPicker: (key: RecordKey.Type) => void
  /** Where focus goes when the card is taken away while it holds focus: the title of the same-person question that then says where its record goes, else the list's heading. */
  readonly fallbackFocus: RefObject<HTMLElement | null>
}

/**
 * One record that needs a decision: its title, with an Edited chip once the
 * record is edited (Combined for one with records combined into it,
 * `editChipOf`), which together are a button that opens the
 * record's sheet, with a chevron at its end; what is known of it; then
 * one option per way to import it, side by side: save it as a new record,
 * use one of the existing records it could merge into, or, on a line of its
 * own, don't add it; then, for a Patient or a Practitioner, a link
 * that opens the record picker, whose record, once picked, is one
 * of the options, selected. Its edge is the warning colour while nothing is
 * chosen. Its list holds which record the picker is open for and shows the
 * picker.
 *
 * A record combined into another imported record says, under its meta line,
 * where it goes with its kept record (`combinedInto`); that kept record is
 * its first option, selected (`CombinedIntoKeptOptionCard`). Any other option
 * takes it out of the combination. A kept record lists the records combined into
 * it under its options (`CombinedRecordsList`). A card taken away while it
 * holds focus, as a same-person question's answer takes a record's card
 * away, hands focus to `fallbackFocus`.
 *
 * @remarks
 * Each option shows the fields the options differ on, an existing record's
 * value bold where the field is one of its differences, and as JSON where
 * it would read alike with the incoming record's though it differs; `name`
 * is the option's title and never a row. While the write is in flight every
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
  combinedInto,
  domId,
  openExistingRecordPicker,
  fallbackFocus,
}: ManualInspectionRecordCardProps): JSX.Element => {
  const { entry, referrers, possibleMerges, otherConstituents, terminalEntryIfCombined } =
    recordReview
  const writeInFlight = useWriteInFlight()
  const { makeChoice } = useImportActions()
  const openRecord = useOpenRecordAction()
  const radioName = useId()
  const titleDomId = useId()
  const cardRef = useRef<HTMLElement>(null)
  useFallbackFocusOnUnmount({ element: cardRef, fallbackFocus })
  const choice = RecordReviewed.effectiveChoiceOf(recordReview)
  const isOpen = Option.isNone(choice)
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
      ref={cardRef}
      id={domId}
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
              {RecordReviewed.isEdited(recordReview) ? (
                <Chip>{editChipOf(otherConstituents.length)}</Chip>
              ) : null}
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
            reason: ReasonTag.decisionReasonOf(
              entry,
              possibleMerges,
              ReasonTag.combinedMayBeOnServerOf(now, { fileSets }, recordReview)
            ),
            referrers,
          })}
        </p>
        {combinedInto.pipe(
          Option.map((whereItGoes) => (
            <p
              key="combined-into"
              className={styles['manual-inspection-record-card__combined-into']}
            >
              {whereItGoes}
            </p>
          )),
          Option.getOrNull
        )}
      </div>
      <fieldset
        disabled={writeInFlight}
        className={styles['manual-inspection-record-card__options']}
      >
        <RadioCardGroup aria-label={selectRecordTitle({ resourceType, title, fileTitle })}>
          {terminalEntryIfCombined.pipe(
            Option.map((kept) => (
              <CombinedIntoKeptOptionCard
                key="combined-into-kept"
                name={radioName}
                now={now}
                fileSets={fileSets}
                kept={kept}
              />
            )),
            Option.getOrNull
          )}
          <SaveAsNewOptionCard
            name={radioName}
            now={now}
            incoming={PlanEntry.reviewedResourceIfChosen(entry, SAVE_AS_NEW)}
            title={title}
            fileTitle={fileTitle}
            fields={fields}
            possibleMerges={possibleMerges}
            referrers={referrers}
            checked={Option.exists(choice, RecordChoice.is('SaveAsNewRecord'))}
            onChoose={handleChoose}
          />
          {possibleMerges.map((possibleMerge) => (
            <MergeIntoThisExistingOptionCard
              key={literalReferenceOf(possibleMerge.existing)}
              name={radioName}
              now={now}
              incoming={PlanEntry.reviewedResourceIfChosen(
                entry,
                RecordChoice.mergeTakingNoField(possibleMerge.existing)
              )}
              possibleMerge={possibleMerge}
              fields={fields}
              fieldsTaken={MergeDifferences.fieldsTakenInto(choice, possibleMerge.existing)}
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
              {CHOOSE_ANOTHER_EXISTING_LABEL}
            </LinkButton>
          )),
          Option.getOrNull
        )}
        {otherConstituents.length === 0 ? null : (
          <div className={styles['manual-inspection-record-card__combined-records']}>
            <h4
              className={cn(
                'text-label-2',
                styles['manual-inspection-record-card__combined-title']
              )}
            >
              {COMBINED_INTO_THIS_HEADING}
            </h4>
            <CombinedRecordsList now={now} fileSets={fileSets} entries={otherConstituents} />
          </div>
        )}
      </fieldset>
    </section>
  )
}

/** {@link UnmemoisedManualInspectionRecordCard}, memoised over props compared by value (`propsAreEffectTsEqual`). */
const ManualInspectionRecordCard = memo(UnmemoisedManualInspectionRecordCard, propsAreEffectTsEqual)

export { ManualInspectionRecordCard }
export type { ManualInspectionRecordCardProps }
