import type { DerivedObservation } from '@wildflowerhealthio/derivation-core'
import type { FhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Option, pipe } from 'effect'
import { type JSX, use } from 'react'

import { notSavedSentenceOf } from '../../-unread-saved.ts'
import type { RuleAbout } from '../../../../../rules.tsx'
import { type DifferenceRow, differenceRowsOf } from './-difference-rows.ts'
import {
  periodTextOf,
  periodWithYearTextOf,
  statusTextOf,
  unitTextOf,
  valueTextOf,
} from './-value-text.ts'
import { YearsShown } from './-years-shown.ts'
import styles from './-value-comparison.module.css'

/** One field of a value, as the comparison says it. */
interface ComparedField {
  /** The respect `DerivedObservation.differencesOf` names it by. */
  readonly respect: DerivedObservation.Difference
  /** Its words, `withYears` where no heading on the page dates the value. */
  readonly textOf: (observation: DerivedObservation.Stored, withYears: boolean) => string
  /** Whether the one-line form leaves it out: the value's own words already say it. */
  readonly saidByValue: (observation: DerivedObservation.Stored) => boolean
}

/** The fields a value's one line says, in order. */
const COMPARED_FIELDS: ReadonlyArray<ComparedField> = [
  { respect: 'value', textOf: valueTextOf, saidByValue: () => false },
  {
    respect: 'unit',
    textOf: unitTextOf,
    saidByValue: (observation) => observation.valueQuantity !== null,
  },
  { respect: 'status', textOf: statusTextOf, saidByValue: () => false },
  {
    respect: 'period',
    textOf: ({ effectivePeriod }, withYears) =>
      (withYears ? periodWithYearTextOf : periodTextOf)(effectivePeriod),
    saidByValue: () => false,
  },
]

/** `observation` in one line: "7 h 12 min (7.2 h), final, Fri 25 Dec 23:10 to Sat 26 Dec 06:42". */
const lineOf = (
  observation: DerivedObservation.Stored,
  withYears: boolean,
  fields: ReadonlyArray<ComparedField> = COMPARED_FIELDS
): string =>
  fields
    .filter(({ saidByValue }) => !saidByValue(observation))
    .map(({ textOf }) => textOf(observation, withYears))
    .join(', ')

/** One side of a compared row, a line each. */
const SideLines = ({ lines }: { readonly lines: ReadonlyArray<string> }): JSX.Element => (
  <>
    {lines.map((line) => (
      <span key={line} className={styles['value-comparison__line']}>
        {line}
      </span>
    ))}
  </>
)

/**
 * The respects a saved value differs in from what the rule makes now, side
 * by side, each with a header of its own. Its roles are set on each part, so
 * it stays a table to assistive technology when a narrow screen stacks it.
 */
const ComparedRows = ({
  valueName,
  rows,
}: {
  readonly valueName: string
  readonly rows: ReadonlyArray<DifferenceRow>
}): JSX.Element => (
  <table role="table" className={cn('text-body-3', styles['value-comparison__compared'])}>
    <caption className={styles['value-comparison__caption']}>
      How the saved {valueName.toLowerCase()} differs from what the rule makes now
    </caption>
    <thead role="rowgroup">
      <tr role="row">
        <td role="cell" />
        <th role="columnheader" scope="col">
          Saved on the server
        </th>
        <th role="columnheader" scope="col">
          Made now
        </th>
      </tr>
    </thead>
    <tbody role="rowgroup">
      {rows.map(({ respect, label, saved, madeNow }) => (
        <tr key={respect} role="row">
          <th role="rowheader" scope="row">
            {label}
          </th>
          <td role="cell" data-label="Saved on the server">
            <SideLines lines={saved} />
          </td>
          <td role="cell" data-label="Made now">
            <SideLines lines={madeNow} />
          </td>
        </tr>
      ))}
    </tbody>
  </table>
)

/**
 * What is saved beside what the rule makes now: one line when they say the
 * same thing; a row for every respect they differ in, and the rest in a
 * line, when they do not; and what there is when only one side has a value.
 * Its times say their year where {@link YearsShown} says no heading dates
 * them. A value made now with none saved is "Not saved" only while the saved
 * entries that could not be read include none that could be it, by its id
 * (`unreadSavedCount` is zero).
 */
const ValueComparison = ({
  stored,
  made,
  valueName,
  sourceNoun,
  fhirBaseUrl,
  unreadSavedCount,
}: {
  readonly stored: Option.Option<DerivedObservation.Stored>
  readonly made: Option.Option<DerivedObservation.Type>
  readonly valueName: string
  readonly sourceNoun: RuleAbout['sourceNoun']
  readonly fhirBaseUrl: FhirBaseUrl
  /** Entries on the server that could not be read and could be this value. */
  readonly unreadSavedCount: number
}): JSX.Element => {
  const withYears = use(YearsShown)
  return pipe(
    Option.all({ saved: stored, madeNow: made }),
    Option.map(({ saved, madeNow }) => {
      const rows = differenceRowsOf({ saved, madeNow, fhirBaseUrl })
      const differing = new Set(rows.map(({ respect }) => respect))
      const alike = COMPARED_FIELDS.filter(({ respect }) => !differing.has(respect))
      return rows.length === 0 ? (
        <p key="alike" className="text-body-3">
          {lineOf(saved, withYears)}
        </p>
      ) : (
        <div key="differing" className={styles['value-comparison']}>
          <ComparedRows valueName={valueName} rows={rows} />
          {alike.length > 0 && (
            <p className="text-body-3">Otherwise both: {lineOf(saved, withYears, alike)}.</p>
          )}
        </div>
      )
    }),
    Option.orElse(() =>
      Option.map(made, (madeNow) => (
        <p key="new" className="text-body-3">
          {notSavedSentenceOf(unreadSavedCount)} Made now: {lineOf(madeNow, withYears)}.
        </p>
      ))
    ),
    Option.orElse(() =>
      Option.map(stored, (saved) => (
        <p key="withdrawn" className="text-body-3">
          Saved: {lineOf(saved, withYears)}. The rule makes nothing here now: no{' '}
          {sourceNoun.singular} supports this value.
        </p>
      ))
    ),
    Option.getOrElse(() => <p className="text-body-3">No value.</p>)
  )
}

export { ValueComparison }
