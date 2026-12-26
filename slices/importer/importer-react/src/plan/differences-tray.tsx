import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import type { Difference, RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import {
  mergeTakingEveryField,
  mergeTakingNoField,
  type PossibleMerge,
} from '@wildflowerhealthio/importer-core/review'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Checkbox } from '@wildflowerhealthio/react-tundraish'
import { type DateTime, type HashSet, Match, Option } from 'effect'
import type { JSX } from 'react'

import { Code } from './code.tsx'
import { FieldValue } from './field-value.tsx'
import * as MergeDifferences from './merge-differences.ts'
import * as FieldValueText from './wording/field-value-text.ts'
import {
  DIFFERENCES_HEADING,
  GAINS_WORD,
  takenCountText,
  UPDATE_WITH_DETAILS_FROM_LEAD,
  UPDATE_WITH_IMPORT_LABEL,
} from './wording/plan-text.ts'
import styles from './differences-tray.module.css'

/** What {@link DifferencesTray} shows and does. */
interface DifferencesTrayProps {
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.DateTime
  /** The incoming record's resource as reviewed once this choice is made (`PlanEntry.reviewedResourceIfChosen`). */
  readonly incoming: FhirResource
  /** The existing record, with what merging into it would change: at least one difference. */
  readonly possibleMerge: PossibleMerge
  /** The title of the file the incoming record is from (`RecordText.fileTitleOf`). */
  readonly fileTitle: string
  /** The fields the chosen merge into it takes, while its option is selected; `None` while it is not. */
  readonly fieldsTaken: Option.Option<HashSet.HashSet<string>>
  readonly onChoose: (choice: RecordChoice.Type) => void
}

/**
 * One difference: `field gains value` for a gap it fills, and
 * `field existing → incoming` for a value it overwrites. Each value is shown
 * as JSON where the two would read alike (`FieldValueText.differenceValuesOf`).
 */
const DifferenceLine = ({
  now,
  incoming,
  possibleMerge,
  difference,
}: {
  readonly now: DateTime.DateTime
  readonly incoming: FhirResource
  readonly possibleMerge: PossibleMerge
  readonly difference: Difference.Type
}): JSX.Element => {
  const { field } = difference
  const shownValues = FieldValueText.differenceValuesOf(
    now,
    field,
    possibleMerge.intoWithContributionsApplied,
    incoming
  )
  const valueClassName = FieldValueText.isMonospaced(field)
    ? styles['differences-tray__value--mono']
    : null
  return (
    <li className={styles['differences-tray__difference']}>
      <span className={styles['differences-tray__field']}>{field}</span>{' '}
      {Match.value(difference).pipe(
        Match.tag('FillsGap', () => (
          <>
            {GAINS_WORD}{' '}
            <span className={cn(styles['differences-tray__gain'], valueClassName)}>
              <FieldValue shown={shownValues.incoming} />
            </span>
          </>
        )),
        Match.tag('Overwrites', () => (
          <>
            <span className={cn(valueClassName)}>
              <FieldValue shown={shownValues.existing} />
            </span>{' '}
            →{' '}
            <span className={cn(styles['differences-tray__overwrite'], valueClassName)}>
              <FieldValue shown={shownValues.incoming} />
            </span>
          </>
        )),
        Match.exhaustive
      )}
    </li>
  )
}

/**
 * The checkbox that takes the import's differing fields into the record
 * merged into: checked when every one is taken, empty when none is, partly
 * checked otherwise. A click takes none when every one is taken (a link),
 * else every one. Into another record of the import, it names the file the
 * fields are from. A card's tray shows it over the differences, and a
 * record's sheet under the existing record its choice uses.
 *
 * @remarks
 * A card's tray lists the differences to read, and this checkbox takes them
 * together; a record's sheet also takes them one by one, in its Changed
 * fields.
 */
const UpdateWithImportCheckbox = ({
  possibleMerge,
  fileTitle,
  fieldsTaken,
  onChoose,
}: {
  readonly possibleMerge: PossibleMerge
  /** The title of the file the incoming record is from (`RecordText.fileTitleOf`). */
  readonly fileTitle: string
  readonly fieldsTaken: HashSet.HashSet<string>
  readonly onChoose: (choice: RecordChoice.Type) => void
}): JSX.Element => {
  const takenShare = MergeDifferences.takenShareOf(possibleMerge.differences, fieldsTaken)
  const handleChange = (): void => {
    onChoose(
      takenShare.share === 'Every'
        ? mergeTakingNoField(possibleMerge)
        : mergeTakingEveryField(possibleMerge)
    )
  }
  return (
    <Checkbox
      className={styles['differences-tray__update']}
      checked={takenShare.share === 'Every'}
      indeterminate={takenShare.share === 'Some'}
      label={
        <>
          {MergeDifferences.isIntoImported(possibleMerge) ? (
            <>
              {UPDATE_WITH_DETAILS_FROM_LEAD} <Code>{fileTitle}</Code>
            </>
          ) : (
            UPDATE_WITH_IMPORT_LABEL
          )}
          {takenCountText(takenShare)}
        </>
      }
      onChange={handleChange}
    />
  )
}

/**
 * What the import would change in an existing record, one line per
 * difference of `possibleMerge`: in a card's tray, and in the
 * existing-record picker for the record selected.
 */
const DifferenceList = ({
  now,
  incoming,
  possibleMerge,
  className,
}: {
  readonly now: DateTime.DateTime
  /** The incoming record's resource as reviewed once this choice is made (`PlanEntry.reviewedResourceIfChosen`). */
  readonly incoming: FhirResource
  readonly possibleMerge: PossibleMerge
  /** Joins the list's own class: the tray's indent under its checkbox. */
  readonly className?: string
}): JSX.Element => (
  <ul className={cn(styles['differences-tray__list'], className)}>
    {possibleMerge.differences.map((difference) => (
      <DifferenceLine
        key={difference.field}
        now={now}
        incoming={incoming}
        possibleMerge={possibleMerge}
        difference={difference}
      />
    ))}
  </ul>
)

/**
 * The tray of an existing record's option that the import differs from:
 * while the option is not selected, the heading "Differences" over what the
 * import would change; once it is, the checkbox that takes those changes,
 * over the same list.
 */
const DifferencesTray = ({
  now,
  incoming,
  possibleMerge,
  fileTitle,
  fieldsTaken,
  onChoose,
}: DifferencesTrayProps): JSX.Element =>
  fieldsTaken.pipe(
    Option.map((fields) => (
      <>
        <UpdateWithImportCheckbox
          possibleMerge={possibleMerge}
          fileTitle={fileTitle}
          fieldsTaken={fields}
          onChoose={onChoose}
        />
        <DifferenceList
          now={now}
          incoming={incoming}
          possibleMerge={possibleMerge}
          className={styles['differences-tray__list--under-update']}
        />
      </>
    )),
    Option.getOrElse(() => (
      <>
        <p className={cn('text-label-2', styles['differences-tray__heading'])}>
          {DIFFERENCES_HEADING}
        </p>
        <DifferenceList now={now} incoming={incoming} possibleMerge={possibleMerge} />
      </>
    ))
  )

export { DifferenceList, DifferencesTray, UpdateWithImportCheckbox }
