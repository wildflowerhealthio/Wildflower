import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import type { PossibleMerge } from '@wildflowerhealthio/importer-core/review'
import { RadioCard } from '@wildflowerhealthio/react-tundraish'
import { type DateTime, Option } from 'effect'
import type { JSX } from 'react'

import { Code } from '../../code.tsx'
import * as MergeDifferences from '../../merge-differences.ts'
import * as FieldValueText from '../../wording/field-value-text.ts'
import { IMPORTED_KICKER, SAVE_AS_NEW_LABEL, saveAsNewOutcome } from '../../wording/plan-text.ts'
import { type FieldRow, OptionBody } from './option-body.tsx'

/**
 * The incoming record's row for each of `fields`: its value as shown, or as
 * JSON where it reads alike with a possible merge's value it differs from.
 */
const importedRowsFromIncoming = (
  now: DateTime.DateTime,
  fields: readonly string[],
  incoming: FhirResource,
  possibleMerges: readonly PossibleMerge[]
): readonly FieldRow[] =>
  fields.map((field) => ({
    field,
    shown: possibleMerges.some(
      (possibleMerge) =>
        MergeDifferences.differsOn(possibleMerge, field) &&
        FieldValueText.readAlike(
          now,
          field,
          possibleMerge.existingWithContributionsApplied,
          incoming
        )
    )
      ? FieldValueText.shownAsJsonOf(incoming, field)
      : FieldValueText.shownValueOf(now, incoming, field),
    differs: false,
  }))

/**
 * The option card to save the record as a new record: the incoming record, read
 * from its file, and what saving it as new does once it is selected.
 */
const SaveAsNewOptionCard = ({
  name,
  now,
  incoming,
  title,
  fileTitle,
  fields,
  possibleMerges,
  referrers,
  checked,
  onChoose,
}: {
  readonly name: string
  readonly now: DateTime.DateTime
  /** The incoming record's resource as reviewed once this choice is made (`PlanEntry.reviewedResourceIfChosen`). */
  readonly incoming: FhirResource
  /** The record's title in a sentence. */
  readonly title: string
  /** The title of the file the record was read from. */
  readonly fileTitle: string
  readonly fields: readonly string[]
  readonly possibleMerges: readonly PossibleMerge[]
  readonly referrers: number
  readonly checked: boolean
  readonly onChoose: (choice: RecordChoice.Type) => void
}): JSX.Element => {
  const handleSelect = (): void => {
    onChoose(RecordChoice.SaveAsNewRecord())
  }
  return (
    <RadioCard
      name={name}
      value="save-as-new"
      checked={checked}
      onSelect={handleSelect}
      label={SAVE_AS_NEW_LABEL}
      variant="dashed"
      outcome={checked ? Option.getOrUndefined(saveAsNewOutcome(referrers)) : undefined}
    >
      <OptionBody
        kicker={[IMPORTED_KICKER, <Code key="file">{fileTitle}</Code>]}
        title={title}
        rows={importedRowsFromIncoming(now, fields, incoming, possibleMerges)}
        notes={null}
      />
    </RadioCard>
  )
}

export { SaveAsNewOptionCard }
