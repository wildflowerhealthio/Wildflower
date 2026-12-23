import type { BatchAsRead, RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import { mergeFillingGaps, type PossibleMerge } from '@wildflowerhealthio/importer-core/review'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import { type DateTime, Option } from 'effect'
import { type JSX, useId } from 'react'

import { UpdateWithImportCheckbox } from '../../differences-tray.tsx'
import * as MergeDifferences from '../../merge-differences.ts'
import {
  CHANGE_EXISTING_LABEL,
  editDecidesMergeLine,
  existingRecordConsequence,
  existingRecordLabel,
  importedRecordLabel,
  MERGE_INTO_IMPORTED_LABEL,
  mergeIntoImportedConsequence,
  mergedIntoThisLine,
  USE_EXISTING_LABEL,
} from '../../wording/plan-text.ts'
import * as RecordText from '../../wording/record-text.ts'
import { rowTitleOf, titleOfRecordToMergeInto } from '../../wording/row-text.ts'
import { ChoiceOption } from './choice-option.tsx'
import styles from './merge-into-this-record-option.module.css'

/**
 * "Use this existing record", or "Merge into this imported record" for one
 * this import saves as new, naming the record it uses, which
 * describes its radio after its consequence. Selecting it merges into that
 * record, taking the fields that fill a gap
 * (`mergeFillingGaps`). Once chosen it links to the
 * existing-record picker to change it, for a type an existing-record query
 * can be made for, and, when the import differs from it, offers to update it
 * with the import's details.
 */
const MergeIntoThisRecordOption = ({
  name,
  now,
  fileSets,
  possibleMerge,
  fileTitle,
  choice,
  referrers,
  isUnneeded,
  suggestionReason,
  isQueriable,
  onChoose,
  onOpenExistingRecordPicker,
}: {
  /** The radio group's name, which its radios share. */
  readonly name: string
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.Zoned
  /** The file sets of the batch, whose titles say which files a record of the import is from. */
  readonly fileSets: BatchAsRead['fileSets']
  /** The record it uses, with what merging into it would change. */
  readonly possibleMerge: PossibleMerge
  /** The title of the file the incoming record is from (`RecordText.fileTitleOf`). */
  readonly fileTitle: string
  /** The record's choice as it stands (`RecordReviewed.effectiveChoiceOf`). */
  readonly choice: Option.Option<RecordChoice.Type>
  /** How many records of the import reference the record. */
  readonly referrers: number
  /** Whether the record is not needed: no record written references it, so nothing is written for it. */
  readonly isUnneeded: boolean
  /** Why the suggestion chose this existing record; `None` when it chose another, or none. */
  readonly suggestionReason: Option.Option<string>
  /** Whether an existing-record query can be made for the record's type (`ExistingRecordQuery.queriableResourceTypeOf`). */
  readonly isQueriable: boolean
  readonly onChoose: (choice: RecordChoice.Type) => void
  readonly onOpenExistingRecordPicker: () => void
}): JSX.Element => {
  const existingLabelDomId = useId()
  const { knownBy, differences, insteadOf } = possibleMerge
  const isIntoImported = MergeDifferences.isIntoImported(possibleMerge)
  const title = titleOfRecordToMergeInto(now, possibleMerge)
  const fieldsTaken = MergeDifferences.fieldsTakenInto(choice, possibleMerge)
  const isChosen = Option.isSome(fieldsTaken)
  return (
    <ChoiceOption
      name={name}
      value={isIntoImported ? 'MergeIntoIncomingRecord' : 'MergeIntoExistingRecord'}
      label={isIntoImported ? MERGE_INTO_IMPORTED_LABEL : USE_EXISTING_LABEL}
      consequence={
        isIntoImported
          ? mergeIntoImportedConsequence({ referrers, isUnneeded })
          : existingRecordConsequence({ hasExisting: true, referrers, isUnneeded })
      }
      checked={isChosen}
      suggestionReason={suggestionReason}
      describingChildDomId={existingLabelDomId}
      onSelect={() => {
        onChoose(mergeFillingGaps(possibleMerge))
      }}
    >
      <span className={styles['merge-into-this-record-option__existing']}>
        <span
          id={existingLabelDomId}
          className={styles['merge-into-this-record-option__existing-label']}
        >
          {knownBy._tag === 'SavedAsNewByThisImport'
            ? importedRecordLabel(
                title,
                RecordText.fileTitlesOf({ fileSets }, [
                  knownBy.savedAsNew,
                  ...knownBy.alsoMergedInto,
                ])
              )
            : existingRecordLabel(title)}
        </span>
        {isQueriable && isChosen ? (
          <LinkButton onClick={onOpenExistingRecordPicker}>{CHANGE_EXISTING_LABEL}</LinkButton>
        ) : null}
      </span>
      {insteadOf.pipe(
        Option.map((chosenInto) => (
          <p key="instead-of" className={styles['merge-into-this-record-option__note']}>
            {mergedIntoThisLine({
              title: rowTitleOf(now, chosenInto),
              fileTitle: RecordText.fileTitleOf({ fileSets }, chosenInto),
            })}
          </p>
        )),
        Option.getOrNull
      )}
      {(isChosen ? MergeDifferences.editedRecordMergedInto(possibleMerge) : Option.none()).pipe(
        Option.map((edited) => (
          <p key="edited" className={styles['merge-into-this-record-option__note']}>
            {editDecidesMergeLine(rowTitleOf(now, edited))}
          </p>
        )),
        Option.getOrNull
      )}
      {(differences.length > 0 ? fieldsTaken : Option.none()).pipe(
        Option.map((fieldsTakenNow) => (
          <UpdateWithImportCheckbox
            key="update"
            possibleMerge={possibleMerge}
            fileTitle={fileTitle}
            fieldsTaken={fieldsTakenNow}
            onChoose={onChoose}
          />
        )),
        Option.getOrNull
      )}
    </ChoiceOption>
  )
}

export { MergeIntoThisRecordOption }
