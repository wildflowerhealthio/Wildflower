import type { DerivedObservation } from '@wildflowerhealthio/derivation-core'
import type { FhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Option, pipe } from 'effect'
import type { JSX } from 'react'

import type { RuleAbout, ShownRule } from '../../../../../rules.tsx'
import { type DifferenceRow, differenceRowsOf } from './-difference-rows.ts'
import { madeOf, observationOfValue, type PlanValue, stateOf, storedOf } from './-plan-days.ts'
import { SavedValueProvenance, type SourcesNow } from './-saved-value-provenance.tsx'
import { sourceRowsOf } from './-source-rows.ts'
import { SourcesTable } from './-sources-table.tsx'
import type { ReadPlanReading } from './-stale-region.tsx'
import { StateTag } from './-state-tag.tsx'
import { periodTextOf, statusTextOf, unitTextOf, valueNameOf, valueTextOf } from './-value-text.ts'
import styles from './-value-section.module.css'

/** One field of a value, as the comparison says it. */
interface ComparedField {
  /** The respect `DerivedObservation.differencesOf` names it by. */
  readonly respect: DerivedObservation.Difference
  readonly textOf: (observation: DerivedObservation.Stored) => string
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
    textOf: ({ effectivePeriod }) => periodTextOf(effectivePeriod),
    saidByValue: () => false,
  },
]

/** `observation` in one line: "7 h 12 min (7.2 h), final, Fri 25 Dec 23:10 to Sat 26 Dec 06:42". */
const lineOf = (
  observation: DerivedObservation.Stored,
  fields: ReadonlyArray<ComparedField> = COMPARED_FIELDS
): string =>
  fields
    .filter(({ saidByValue }) => !saidByValue(observation))
    .map(({ textOf }) => textOf(observation))
    .join(', ')

/** One side of a compared row, a line each. */
const SideLines = ({ lines }: { readonly lines: ReadonlyArray<string> }): JSX.Element => (
  <>
    {lines.map((line) => (
      <span key={line} className={styles['value-section__line']}>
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
  <table role="table" className={cn('text-body-3', styles['value-section__compared'])}>
    <caption className={styles['value-section__caption']}>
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
 */
const ValueComparison = ({
  stored,
  made,
  valueName,
  sourceNoun,
  fhirBaseUrl,
}: {
  readonly stored: Option.Option<DerivedObservation.Stored>
  readonly made: Option.Option<DerivedObservation.Type>
  readonly valueName: string
  readonly sourceNoun: RuleAbout['sourceNoun']
  readonly fhirBaseUrl: FhirBaseUrl
}): JSX.Element =>
  pipe(
    Option.all({ saved: stored, madeNow: made }),
    Option.map(({ saved, madeNow }) => {
      const rows = differenceRowsOf({ saved, madeNow, fhirBaseUrl })
      const differing = new Set(rows.map(({ respect }) => respect))
      const alike = COMPARED_FIELDS.filter(({ respect }) => !differing.has(respect))
      return rows.length === 0 ? (
        <p key="alike" className="text-body-3">
          {lineOf(saved)}
        </p>
      ) : (
        <div key="differing" className={styles['value-section__comparison']}>
          <ComparedRows valueName={valueName} rows={rows} />
          {alike.length > 0 && (
            <p className="text-body-3">Otherwise both: {lineOf(saved, alike)}.</p>
          )}
        </div>
      )
    }),
    Option.orElse(() =>
      Option.map(made, (madeNow) => (
        <p key="new" className="text-body-3">
          Not saved. Made now: {lineOf(madeNow)}.
        </p>
      ))
    ),
    Option.orElse(() =>
      Option.map(stored, (saved) => (
        <p key="withdrawn" className="text-body-3">
          Saved: {lineOf(saved)}. The rule makes nothing here now: no {sourceNoun.singular} supports
          this value.
        </p>
      ))
    ),
    Option.getOrElse(() => <p className="text-body-3">No value.</p>)
  )

/**
 * One value of a day: its name and state, what is saved beside what the rule
 * makes now, how the saved value was saved, and its sources now beside those
 * it was saved from.
 */
function ValueSection({
  rule,
  patientId,
  fhirBaseUrl,
  read,
  value,
  found,
}: {
  readonly rule: ShownRule
  readonly patientId: string
  readonly fhirBaseUrl: FhirBaseUrl
  /** The plan's reading the value is of: what reads it all again, and whether it is stale. */
  readonly read: ReadPlanReading
  readonly value: PlanValue
  readonly found: SourcesNow['found']
}): JSX.Element {
  const { derivation } = rule
  const stored = storedOf(value)
  const made = madeOf(value)
  const name = valueNameOf(observationOfValue(value))
  const sourcesNow: SourcesNow = {
    sources: pipe(
      made,
      Option.map(({ sources }) => sources),
      Option.getOrElse(() => [])
    ),
    found,
    valueName: name,
    namedBySavedValue: pipe(
      stored,
      Option.map(({ derivedFrom }) => derivedFrom),
      Option.getOrElse(() => [])
    ),
  }
  return (
    <section aria-label={name} className={styles['value-section']}>
      <div className={styles['value-section__heading']}>
        <h3 className="text-heading-1">{name}</h3>
        <StateTag state={stateOf(value)} />
      </div>
      <ValueComparison
        stored={stored}
        made={Option.map(made, ({ observation }) => observation)}
        valueName={name}
        sourceNoun={derivation.sourceNoun}
        fhirBaseUrl={fhirBaseUrl}
      />
      {stored.pipe(
        Option.map((savedValue) => (
          <SavedValueProvenance
            key="saved"
            rule={rule}
            patientId={patientId}
            fhirBaseUrl={fhirBaseUrl}
            read={read}
            stored={savedValue}
            sourcesNow={sourcesNow}
          />
        )),
        Option.getOrElse(() => (
          <SourcesTable
            key="sources"
            valueName={name}
            rows={sourceRowsOf(fhirBaseUrl)(sourcesNow.sources, Option.none(), [], found)}
            comparesWithSaved={false}
          />
        ))
      )}
    </section>
  )
}

export { ValueSection }
