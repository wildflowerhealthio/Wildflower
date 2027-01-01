import { normalizedFieldsOf } from '@wildflowerhealthio/fhir-r4/clients'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResource, identifiersOf } from '@wildflowerhealthio/fhir-r4/resources'
import { type PlanEntry, RecordReviewed } from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, type DateTime, Option, Record, Schema } from 'effect'
import type { JSX, ReactNode } from 'react'

import { FileTitles } from '../file-titles.tsx'
import * as FieldValueText from '../wording/field-value-text.ts'
import {
  FROM_FILES_PREFIX,
  KICKER_SEPARATOR,
  otherFieldsText,
  SUMMARY_FIELD_LABELS,
  SUMMARY_IDENTIFIERS_LABEL,
  SUMMARY_OTHER_FIELDS_LABEL,
  YOUR_EDIT_SOURCE,
} from '../wording/plan-text.ts'
import * as RecordText from '../wording/record-text.ts'
import { nameIfAny } from '../wording/row-text.ts'
import styles from './combined-person-summary.module.css'

/** A record ticked to combine, with the records combined into it before, whose files it speaks for. */
interface TickedRecord {
  readonly entry: PlanEntry.Type
  readonly recordsCombinedIntoIt: readonly PlanEntry.Type[]
}

/** The person fields the summary shows, in the order a reader names them, each only when the record has it. */
const PERSON_FIELDS = ['name', 'birthDate', 'gender'] as const

/** The fields the summary never counts among the other fields: what says which record it is, its narrative, and what it shows on lines of their own. */
const FIELDS_NOT_COUNTED: readonly string[] = [
  'resourceType',
  'id',
  'meta',
  'text',
  'identifier',
  ...PERSON_FIELDS,
]

/** `resource`'s value of the person field `field` as a reader sees it: a name as the record goes by it, else the field's value as shown. */
const personValueOf = (
  now: DateTime.Zoned,
  resource: FhirResource,
  field: (typeof PERSON_FIELDS)[number]
): Option.Option<string> =>
  FieldValueText.valueOf(resource, field).pipe(
    Option.flatMap(() =>
      field === 'name'
        ? nameIfAny(now, resource)
        : Option.map(FieldValueText.shownValueOf(now, resource, field), ({ text }) => text)
    )
  )

const isSameIdentifier = Schema.equivalence(IdentifierAndReference.IdentifierSchema)

/**
 * Where a value of the summary comes from: the files of the ticked records
 * that state it, else the reviewer's edit when they changed the JSON, else
 * nothing said.
 */
const ValueSource = ({
  fileTitles,
  isEdited,
}: {
  readonly fileTitles: readonly string[]
  readonly isEdited: boolean
}): JSX.Element | null => {
  if (Arr.isNonEmptyReadonlyArray(fileTitles)) {
    return (
      <span className={styles['combined-person-summary__source']}>
        {KICKER_SEPARATOR}
        {FROM_FILES_PREFIX}
        <FileTitles fileTitles={fileTitles} />
      </span>
    )
  }
  if (!isEdited) return null
  return (
    <span className={styles['combined-person-summary__source']}>
      {KICKER_SEPARATOR}
      {YOUR_EDIT_SOURCE}
    </span>
  )
}

/** One line of the summary: its label over its value. */
const SummaryLine = ({
  label,
  children,
}: {
  readonly label: string
  readonly children: ReactNode
}): JSX.Element => (
  <div className={styles['combined-person-summary__line']}>
    <dt className={styles['combined-person-summary__label']}>{label}</dt>
    <dd className={styles['combined-person-summary__value']}>{children}</dd>
  </div>
)

/**
 * The combined record in plain words, over its JSON: its name, birth date
 * and gender, each with the files of the ticked records that state it as
 * it stands (a name as the record goes by it, so one in capitals is not
 * the name in mixed case), how many identifiers it carries and from which
 * files, and its other fields by name. An identifier's value is not shown.
 */
const CombinedPersonSummary = ({
  review,
  resource,
  tickedRecords,
  isEdited,
}: {
  readonly review: Pick<Review, 'readAt' | 'fileSets'>
  /** The combined record as its JSON now reads. */
  readonly resource: FhirResource
  readonly tickedRecords: readonly TickedRecord[]
  /** Whether the reviewer changed the JSON: a value no ticked record states is then theirs. */
  readonly isEdited: boolean
}): JSX.Element => {
  const { readAt } = review
  const filesOf = (isStatedBy: (record: TickedRecord) => boolean): readonly string[] =>
    Arr.dedupe(
      tickedRecords
        .filter(isStatedBy)
        .flatMap(({ entry, recordsCombinedIntoIt }) =>
          RecordText.fileTitlesOf(review, [entry, ...recordsCombinedIntoIt])
        )
    )
  const identifiers = identifiersOf(resource)
  const otherFields = normalizedFieldsOf(resource).pipe(
    Option.map((fields) =>
      Record.keys(fields).filter(
        (field) =>
          !FIELDS_NOT_COUNTED.includes(field) &&
          Option.isSome(FieldValueText.valueOf(resource, field))
      )
    ),
    Option.getOrElse((): readonly string[] => [])
  )
  return (
    <dl className={styles['combined-person-summary']}>
      {PERSON_FIELDS.flatMap((field) =>
        personValueOf(readAt, resource, field).pipe(
          Option.map((value) => (
            <SummaryLine key={field} label={SUMMARY_FIELD_LABELS[field]}>
              {value}
              <ValueSource
                fileTitles={filesOf(({ entry }) =>
                  Option.contains(
                    personValueOf(readAt, RecordReviewed.reviewedResourceOf(entry), field),
                    value
                  )
                )}
                isEdited={isEdited}
              />
            </SummaryLine>
          )),
          Option.toArray
        )
      )}
      {identifiers.length === 0 ? null : (
        <SummaryLine label={SUMMARY_IDENTIFIERS_LABEL}>
          {identifiers.length}
          <ValueSource
            fileTitles={filesOf(({ entry, recordsCombinedIntoIt }) =>
              [entry, ...recordsCombinedIntoIt].some((record) =>
                identifiersOf(RecordReviewed.reviewedResourceOf(record)).some((own) =>
                  identifiers.some((carried) => isSameIdentifier(own, carried))
                )
              )
            )}
            isEdited={false}
          />
        </SummaryLine>
      )}
      {otherFields.length === 0 ? null : (
        <SummaryLine label={SUMMARY_OTHER_FIELDS_LABEL}>{otherFieldsText(otherFields)}</SummaryLine>
      )}
    </dl>
  )
}

export { CombinedPersonSummary }
export type { TickedRecord }
