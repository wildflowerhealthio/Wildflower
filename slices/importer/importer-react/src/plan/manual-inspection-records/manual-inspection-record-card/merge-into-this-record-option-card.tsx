// oxlint-disable import/max-dependencies -- the card lays out its parts, each a file of its own, over the wording of a possible merge
import { type FhirResource, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import type { BatchAsRead, RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import { mergeFillingGaps, type PossibleMerge } from '@wildflowerhealthio/importer-core/review'
import { RadioCard } from '@wildflowerhealthio/react-tundraish'
import { type DateTime, type HashSet, Option } from 'effect'
import type { JSX } from 'react'

import { Code } from '../../code.tsx'
import { DifferencesTray } from '../../differences-tray.tsx'
import { FileTitles } from '../../file-titles.tsx'
import * as MergeDifferences from '../../merge-differences.ts'
import * as FieldValueText from '../../wording/field-value-text.ts'
import {
  ADDS_IDENTIFIER_LEAD,
  editDecidesMergeLine,
  existingKicker,
  existingRecordOutcome,
  gradeText,
  IMPORTED_KICKER,
  MERGE_INTO_IMPORTED_LABEL,
  mergedIntoThisLine,
  USE_EXISTING_LABEL,
} from '../../wording/plan-text.ts'
import * as RecordText from '../../wording/record-text.ts'
import * as RowText from '../../wording/row-text.ts'
import { type FieldRow, OptionBody } from './option-body.tsx'
import styles from './merge-into-this-record-option-card.module.css'

/**
 * The record merged into's row for each of `fields`: its value with what has
 * accumulated into it when the incoming record's turn comes applied. A field that is one
 * of its differences is marked, and its value is shown so it reads apart
 * from `incoming`'s (`FieldValueText.differenceValuesOf`).
 */
const existingRowsFromPossibleMerge = (
  now: DateTime.Zoned,
  fields: readonly string[],
  incoming: FhirResource,
  possibleMerge: PossibleMerge
): readonly FieldRow[] =>
  fields.map((field) => {
    const { intoWithContributionsApplied } = possibleMerge
    const differs = MergeDifferences.differsOn(possibleMerge, field)
    return {
      field,
      shown: differs
        ? FieldValueText.differenceValuesOf(now, field, intoWithContributionsApplied, incoming)
            .existing
        : FieldValueText.shownValueOf(now, intoWithContributionsApplied, field),
      differs,
    }
  })

/**
 * The option card of one record it could merge into, an existing one or one
 * this import saves as new: merge into it, its differences in its tray.
 */
const MergeIntoThisRecordOptionCard = ({
  name,
  now,
  fileSets,
  incoming,
  possibleMerge,
  fileTitle,
  fields,
  fieldsTaken,
  referrers,
  onChoose,
}: {
  readonly name: string
  readonly now: DateTime.Zoned
  /** The file sets of the batch, whose titles say which files a record of the import is from. */
  readonly fileSets: BatchAsRead['fileSets']
  /** The incoming record's resource as reviewed once this choice is made (`PlanEntry.reviewedResourceIfChosen`). */
  readonly incoming: FhirResource
  readonly possibleMerge: PossibleMerge
  /** The title of the file the incoming record is from (`RecordText.fileTitleOf`). */
  readonly fileTitle: string
  readonly fields: readonly string[]
  /** The fields the chosen merge into it takes, while it is selected; `None` while it is not. */
  readonly fieldsTaken: Option.Option<HashSet.HashSet<string>>
  readonly referrers: number
  readonly onChoose: (choice: RecordChoice.Type) => void
}): JSX.Element => {
  const { into, knownBy, intoWithContributionsApplied, differences, insteadOf } = possibleMerge
  const taken = Option.map(fieldsTaken, (fieldsTakenNow) =>
    MergeDifferences.takenAmong(differences, fieldsTakenNow)
  )
  const handleSelect = (): void => {
    onChoose(mergeFillingGaps(possibleMerge))
  }
  return (
    <RadioCard
      name={name}
      value={literalReferenceOf(into)}
      checked={Option.isSome(fieldsTaken)}
      onSelect={handleSelect}
      label={
        MergeDifferences.isIntoImported(possibleMerge)
          ? MERGE_INTO_IMPORTED_LABEL
          : USE_EXISTING_LABEL
      }
      outcome={Option.getOrUndefined(
        Option.flatMap(taken, (fieldsUpdated) =>
          existingRecordOutcome({ referrers, fieldsUpdated })
        )
      )}
      tray={
        differences.length === 0 ? undefined : (
          <DifferencesTray
            now={now}
            incoming={incoming}
            possibleMerge={possibleMerge}
            fileTitle={fileTitle}
            fieldsTaken={fieldsTaken}
            onChoose={onChoose}
          />
        )
      }
      trayTone={Option.exists(taken, (count) => count > 0) ? 'success' : 'neutral'}
    >
      <OptionBody
        kicker={
          knownBy._tag === 'SavedAsNewByThisImport'
            ? [
                IMPORTED_KICKER,
                <FileTitles
                  key="files"
                  fileTitles={RecordText.fileTitlesOf({ fileSets }, [
                    knownBy.savedAsNew,
                    ...knownBy.alsoMergedInto,
                  ])}
                />,
                ...Option.toArray(Option.map(knownBy.grade, gradeText)),
              ]
            : existingKicker({ updatedOn: RecordText.updatedOnOf(into), knownBy })
        }
        title={RowText.titleOfRecordToMergeInto(now, {
          into: intoWithContributionsApplied,
          knownBy,
          insteadOf,
        })}
        rows={existingRowsFromPossibleMerge(now, fields, incoming, possibleMerge)}
        notes={[
          ...Option.toArray(insteadOf).map((chosenInto) => (
            <p key="instead-of" className={styles['merge-into-this-record-option-card__note']}>
              {mergedIntoThisLine({
                title: RowText.rowTitleOf(now, chosenInto),
                fileTitle: RecordText.fileTitleOf({ fileSets }, chosenInto),
              })}
            </p>
          )),
          ...Option.toArray(MergeDifferences.editedRecordMergedInto(possibleMerge)).map(
            (edited) => (
              <p key="edited" className={styles['merge-into-this-record-option-card__note']}>
                {editDecidesMergeLine(RowText.rowTitleOf(now, edited))}
              </p>
            )
          ),
          ...MergeDifferences.identifiersAddedBy(incoming, possibleMerge).map(
            ({ system, value }) => (
              <p
                key={`${system}|${value}`}
                className={styles['merge-into-this-record-option-card__note']}
              >
                {ADDS_IDENTIFIER_LEAD} <Code>{value}</Code>
              </p>
            )
          ),
        ]}
      />
    </RadioCard>
  )
}

export { MergeIntoThisRecordOptionCard }
