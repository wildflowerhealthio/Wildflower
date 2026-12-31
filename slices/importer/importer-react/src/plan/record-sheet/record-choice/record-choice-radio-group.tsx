import {
  type BatchAsRead,
  RecordChoice,
  RecordReviewed,
  type RecordKey,
  RecordKeyed,
} from '@wildflowerhealthio/importer-core/domain'
import { type RecordReview, ReferenceTarget } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, type DateTime, Option } from 'effect'
import { type JSX, useId } from 'react'

import * as ExistingRecordQuery from '../../existing-picker/existing-record-query.ts'
import { useImportActions } from '../../import-actions-context.ts'
import * as MergeDifferences from '../../merge-differences.ts'
import {
  DONT_ADD_LABEL,
  dontAddConsequence,
  ON_IMPORT_HEADING,
  SAVE_AS_NEW_LABEL,
  saveAsNewConsequence,
} from '../../wording/plan-text.ts'
import * as ReasonTag from '../../wording/reason-tag.ts'
import { useWriteInFlight } from '../../write-in-flight-context.ts'
import { ChoiceOption } from './choice-option.tsx'
import { ChooseExistingRecordOption } from './choose-existing-record-option.tsx'
import { CombinedIntoKeptOption } from './combined-into-kept-option.tsx'
import { MergeIntoThisExistingOption } from './merge-into-this-existing-option.tsx'
import styles from './record-choice-radio-group.module.css'

/** What {@link RecordChoiceRadioGroup} shows and does. */
interface RecordChoiceRadioGroupProps {
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.Zoned
  /** The file sets of the batch, whose titles say which file each other record the choice names is from. */
  readonly fileSets: BatchAsRead['fileSets']
  /** What the review says of the record chosen for (`recordReviewOf`). */
  readonly recordReview: RecordReview
  /** Called with the record's own key: opens the record picker the sheet shows. */
  readonly openExistingRecordPicker: (key: RecordKey.Type) => void
  /** Where the record goes with its kept record, as a sentence (`CombinedRecordText.combinedIntoTextWithWayOutOf`), for one combined into another imported record; `None` for every other record. */
  readonly combinedInto: Option.Option<string>
}

/** A record choice's tag: which of the options it is. */
type ChoiceTag = RecordChoice.Type['_tag']

/**
 * What the import does with one record, in its sheet: one radio group,
 * "On import", of use this existing record, save as a new record and don't
 * add, each with what choosing it does. The option the record's suggestion
 * chose carries a Suggested chip and why (`ReasonTag.suggestionReasonOf`).
 *
 * @remarks
 * "Use this existing record" is offered when the record has an existing
 * record (`MergeIntoThisExistingOption`), or is of a type an existing-record
 * query can be made for (`ExistingRecordQuery.queriableResourceTypeOf`),
 * which alone decides whether the choice links into the picker
 * (`ChooseExistingRecordOption` while it has none). The existing record it
 * uses is the one the record's choice merges into, else the one its
 * suggestion merges into, else the first of its possible merges. It
 * carries the Suggested chip only while that record is the suggestion's.
 *
 * For a type no existing-record query can be made for, the choice shows
 * the one existing record and cannot change it; the row's select can.
 *
 * A record combined into another imported record has that kept record as its
 * first option, "Combine into this imported record", selected
 * (`CombinedIntoKeptOption`): where it goes with the kept record. Any other
 * option takes it out of the combination.
 */
const RecordChoiceRadioGroup = ({
  now,
  fileSets,
  recordReview,
  openExistingRecordPicker,
  combinedInto,
}: RecordChoiceRadioGroupProps): JSX.Element => {
  const { referrers, possibleMerges } = recordReview
  const isUnneeded = recordReview.label === 'Unneeded'
  const suggestionReason = ReasonTag.suggestionReasonOf(now, { fileSets }, recordReview)
  const writeInFlight = useWriteInFlight()
  const { makeChoice } = useImportActions()
  const radioName = useId()
  const key = RecordKeyed.keyOf(recordReview)
  const choice = RecordReviewed.effectiveChoiceOf(recordReview)
  const isChosen = (tag: ChoiceTag): boolean => Option.exists(choice, RecordChoice.is(tag))
  const suggestionReasonIfSuggested = (tag: ChoiceTag): Option.Option<string> =>
    Option.exists(RecordReviewed.suggestedChoiceOf(recordReview), RecordChoice.is(tag))
      ? Option.some(suggestionReason)
      : Option.none()
  const isQueriable = Option.isSome(ExistingRecordQuery.queriableResourceTypeOf(recordReview))
  const suggestedMerge = MergeDifferences.possibleMergeChosenBy(
    possibleMerges,
    RecordReviewed.suggestedChoiceOf(recordReview)
  )
  const existingToUse = MergeDifferences.possibleMergeChosenBy(possibleMerges, choice).pipe(
    Option.orElse(() => suggestedMerge),
    Option.orElse(() => Arr.head(possibleMerges))
  )
  const handleChoose = (chosen: RecordChoice.Type): void => {
    void makeChoice([key], chosen)
  }
  const handleOpenExistingRecordPicker = (): void => {
    openExistingRecordPicker(key)
  }
  return (
    <fieldset disabled={writeInFlight} className={styles['record-choice-radio-group']}>
      <div
        role="radiogroup"
        aria-label={ON_IMPORT_HEADING}
        className={styles['record-choice-radio-group__options']}
      >
        {combinedInto.pipe(
          Option.map((whereItGoes) => (
            <CombinedIntoKeptOption
              key="combined-into-kept"
              name={radioName}
              whereItGoes={whereItGoes}
            />
          )),
          Option.getOrNull
        )}
        {existingToUse.pipe(
          Option.map((possibleMerge) => (
            <MergeIntoThisExistingOption
              key="use-existing"
              name={radioName}
              now={now}
              possibleMerge={possibleMerge}
              choice={choice}
              referrers={referrers}
              isUnneeded={isUnneeded}
              suggestionReason={
                Option.contains(suggestedMerge, possibleMerge)
                  ? Option.some(suggestionReason)
                  : Option.none()
              }
              isQueriable={isQueriable}
              onChoose={handleChoose}
              onOpenExistingRecordPicker={handleOpenExistingRecordPicker}
            />
          )),
          Option.orElse(() =>
            isQueriable
              ? Option.some(
                  <ChooseExistingRecordOption
                    key="use-existing"
                    name={radioName}
                    referrers={referrers}
                    isUnneeded={isUnneeded}
                    onOpenExistingRecordPicker={handleOpenExistingRecordPicker}
                  />
                )
              : Option.none()
          ),
          Option.getOrNull
        )}
        <ChoiceOption
          name={radioName}
          value="SaveAsNewRecord"
          label={SAVE_AS_NEW_LABEL}
          consequence={saveAsNewConsequence({ referrers, isUnneeded })}
          checked={isChosen('SaveAsNewRecord')}
          suggestionReason={suggestionReasonIfSuggested('SaveAsNewRecord')}
          onSelect={() => {
            handleChoose(RecordChoice.SaveAsNewRecord())
          }}
        />
        <ChoiceOption
          name={radioName}
          value="DontAdd"
          label={DONT_ADD_LABEL}
          consequence={dontAddConsequence({
            referrers,
            stub: ReferenceTarget.stubOf(now, recordReview),
            isUnneeded,
          })}
          checked={isChosen('DontAdd')}
          suggestionReason={suggestionReasonIfSuggested('DontAdd')}
          onSelect={() => {
            handleChoose(RecordChoice.DontAdd())
          }}
        />
      </div>
    </fieldset>
  )
}

export { RecordChoiceRadioGroup }
