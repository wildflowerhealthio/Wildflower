import { type FhirResource, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import type { PossibleMerge } from '@wildflowerhealthio/importer-core/review'
import { RadioCard } from '@wildflowerhealthio/react-tundraish'
import { type DateTime, type HashSet, Option } from 'effect'
import type { JSX } from 'react'

import { DifferencesTray } from '../../differences-tray.tsx'
import * as MergeDifferences from '../../merge-differences.ts'
import * as FieldValueText from '../../wording/field-value-text.ts'
import {
  ADDS_IDENTIFIER_LEAD,
  existingKicker,
  existingRecordOutcome,
  USE_EXISTING_LABEL,
} from '../../wording/plan-text.ts'
import * as RecordText from '../../wording/record-text.ts'
import * as RowText from '../../wording/row-text.ts'
import { Code } from './code.tsx'
import { type FieldRow, OptionBody } from './option-body.tsx'
import styles from './merge-into-this-existing-option-card.module.css'

/**
 * An existing record's row for each of `fields`: its value with what has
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
    const { existingWithContributionsApplied } = possibleMerge
    const differs = MergeDifferences.differsOn(possibleMerge, field)
    return {
      field,
      shown: differs
        ? FieldValueText.differenceValuesOf(now, field, existingWithContributionsApplied, incoming)
            .existing
        : FieldValueText.shownValueOf(now, existingWithContributionsApplied, field),
      differs,
    }
  })

/** The option card of one existing record: merge into it, its differences in its tray. */
const MergeIntoThisExistingOptionCard = ({
  name,
  now,
  incoming,
  possibleMerge,
  fields,
  fieldsTaken,
  referrers,
  onChoose,
}: {
  readonly name: string
  readonly now: DateTime.Zoned
  /** The incoming record's resource as reviewed once this choice is made (`PlanEntry.reviewedResourceIfChosen`). */
  readonly incoming: FhirResource
  readonly possibleMerge: PossibleMerge
  readonly fields: readonly string[]
  /** The fields the chosen merge into it takes, while it is selected; `None` while it is not. */
  readonly fieldsTaken: Option.Option<HashSet.HashSet<string>>
  readonly referrers: number
  readonly onChoose: (choice: RecordChoice.Type) => void
}): JSX.Element => {
  const { existing, knownBy, isOfAnotherPatient, existingWithContributionsApplied, differences } =
    possibleMerge
  const taken = Option.map(fieldsTaken, (fieldsTakenNow) =>
    MergeDifferences.takenAmong(differences, fieldsTakenNow)
  )
  const handleSelect = (): void => {
    onChoose(RecordChoice.mergeFillingGaps(existing, differences))
  }
  return (
    <RadioCard
      name={name}
      value={literalReferenceOf(existing)}
      checked={Option.isSome(fieldsTaken)}
      onSelect={handleSelect}
      label={USE_EXISTING_LABEL}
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
            fieldsTaken={fieldsTaken}
            onChoose={onChoose}
          />
        )
      }
      trayTone={Option.exists(taken, (count) => count > 0) ? 'success' : 'neutral'}
    >
      <OptionBody
        kicker={existingKicker({
          updatedOn: RecordText.updatedOnOf(existing),
          knownBy,
          isOfAnotherPatient,
        })}
        title={RowText.existingRecordTitleOf(now, existingWithContributionsApplied)}
        rows={existingRowsFromPossibleMerge(now, fields, incoming, possibleMerge)}
        notes={MergeDifferences.identifiersAddedBy(incoming, possibleMerge).map(
          ({ system, value }) => (
            <p
              key={`${system}|${value}`}
              className={styles['merge-into-this-existing-option-card__note']}
            >
              {ADDS_IDENTIFIER_LEAD} <Code>{value}</Code>
            </p>
          )
        )}
      />
    </RadioCard>
  )
}

export { MergeIntoThisExistingOptionCard }
