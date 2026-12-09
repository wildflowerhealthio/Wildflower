// oxlint-disable import/max-dependencies -- the card shows a record's choice over the plan's values and the review's possible merges, each importer-core sub-path its own module, and each of its options is its own part
import { literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import {
  IncomingRecord,
  PlanEntry,
  RecordChoice,
  type RecordKey,
} from '@wildflowerhealthio/importer-core/domain'
import { type PossibleMerge } from '@wildflowerhealthio/importer-core/review'
import { cn, propsAreEffectTsEqual } from '@wildflowerhealthio/react-kitchen-sink'
import { LinkButton, RadioCardGroup } from '@wildflowerhealthio/react-tundraish'
import { type DateTime, Option } from 'effect'
import { type JSX, memo, useId } from 'react'

import { ChoiceChangeConfirm, useChoiceChangeConfirm } from '../../choice-change-confirm/index.ts'
import * as ExistingRecordQuery from '../../existing-picker/existing-record-query.ts'
import { useImportActions } from '../../import-actions-context.ts'
import * as MergeDifferences from '../../merge-differences.ts'
import {
  CHOOSE_ANOTHER_EXISTING_LABEL,
  decisionMetaLine,
  selectRecordLead,
  selectRecordTitle,
} from '../../wording/plan-text.ts'
import * as ReasonTag from '../../wording/reason-tag.ts'
import * as RecordText from '../../wording/record-text.ts'
import { Code } from './code.tsx'
import { DontAddOptionRow } from './dont-add-option-row.tsx'
import { MergeIntoThisExistingOptionCard } from './merge-into-this-existing-option-card.tsx'
import { SaveAsNewOptionCard } from './save-as-new-option-card.tsx'
import styles from './manual-inspection-record-card.module.css'

/** The Save as new choice, whose resource as reviewed the Save as new card shows. */
const SAVE_AS_NEW = RecordChoice.SaveAsNewRecord()

/** What {@link ManualInspectionRecordCard} shows and does. */
interface ManualInspectionRecordCardProps {
  /** The entry of the record that needs a decision. */
  readonly entry: PlanEntry.Type
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.DateTime
  /** How many records of the import reference it. */
  readonly referrers: number
  /** The existing records it could merge into, with what merging into each would change. */
  readonly possibleMerges: readonly PossibleMerge[]
  /** The card's DOM id, which the write bar scrolls to. */
  readonly domId: string
  /** Whether the write is in flight: every control is disabled until it settles. */
  readonly writeInFlight: boolean
  /** Called with the card's own record's key: opens the existing-record picker its list shows. */
  readonly openExistingRecordPicker: (key: RecordKey.Type) => void
}

/**
 * One record that needs a decision: its title and what is known of it, then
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
 * is the option's title and never a row. While the write is in flight every
 * control is disabled (one `<fieldset disabled>`). Using an existing record takes the fields that fill a gap
 * in it and none that overwrite one.
 *
 * Exported memoised ({@link ManualInspectionRecordCard}): it renders again only when
 * one of its props changes in value (`propsAreEffectTsEqual`). Its possible
 * merges are a `Data` list, equal while each is, and its list's
 * `openExistingRecordPicker` is the same function on every render. It reads the import's
 * actions from context (`useImportActions`), the same on every render, and
 * calls them, as `openExistingRecordPicker`, with its record's key.
 *
 * A choice that moves where an edited record's edit starts asks first,
 * since it removes the edit (`PlanEntry.withChoice`, `ChoiceChangeConfirm`).
 */
const UnmemoisedManualInspectionRecordCard = ({
  entry,
  now,
  referrers,
  possibleMerges,
  domId,
  writeInFlight,
  openExistingRecordPicker,
}: ManualInspectionRecordCardProps): JSX.Element => {
  const { makeChoice } = useImportActions()
  const { changeAskingIfEditsRemoved, choiceChangeConfirm } = useChoiceChangeConfirm('Record')
  const radioName = useId()
  const titleDomId = useId()
  const { record } = entry
  const choice = PlanEntry.effectiveChoice(entry)
  const isOpen = Option.isNone(choice)
  const title = RecordText.titleOf(now, record)
  const fileTitle = RecordText.fileTitleOf(record)
  const resourceType = IncomingRecord.resourceTypeOf(record)
  const fields = MergeDifferences.differingFieldsOf(possibleMerges).filter(
    (field) => field !== 'name'
  )
  const handleChoose = (chosen: RecordChoice.Type): void => {
    changeAskingIfEditsRemoved(
      PlanEntry.editsRemovedBy([entry], (unchosen) => PlanEntry.withChoice(unchosen, chosen)),
      () => {
        makeChoice([record.key], chosen)
      }
    )
  }
  const handlePickExisting = (): void => {
    openExistingRecordPicker(record.key)
  }
  const queriableType = ExistingRecordQuery.queriableResourceTypeOf(record)
  return (
    <section
      id={domId}
      aria-labelledby={titleDomId}
      className={cn(
        styles['manual-inspection-record-card'],
        isOpen && styles['manual-inspection-record-card--open']
      )}
    >
      <div className={styles['manual-inspection-record-card__heading']}>
        <h3 id={titleDomId} className={styles['manual-inspection-record-card__title']}>
          {selectRecordLead({ resourceType, title })} <Code>{fileTitle}</Code>
        </h3>
        <p
          className={cn(
            styles['manual-inspection-record-card__meta'],
            isOpen && styles['manual-inspection-record-card__meta--open']
          )}
        >
          {decisionMetaLine({
            isOpen,
            matches: ReasonTag.decisionMatchesOf(entry, possibleMerges),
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
            title={title}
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
      </fieldset>
      <ChoiceChangeConfirm {...choiceChangeConfirm} />
    </section>
  )
}

/** {@link UnmemoisedManualInspectionRecordCard}, memoised over props compared by value (`propsAreEffectTsEqual`). */
const ManualInspectionRecordCard = memo(UnmemoisedManualInspectionRecordCard, propsAreEffectTsEqual)

export { ManualInspectionRecordCard }
export type { ManualInspectionRecordCardProps }
