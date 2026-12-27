import type { DerivedObservation } from '@wildflowerhealthio/derivation-core'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Option, pipe } from 'effect'
import type { JSX } from 'react'

import type { ShownRule } from '../../../../../rules.tsx'
import { madeOf, observationOfValue, type PlanValue, stateOf, storedOf } from './-plan-days.ts'
import { SavedValueProvenance, type SourcesNow } from './-saved-value-provenance.tsx'
import { sourceRowsOf } from './-source-rows.ts'
import { SourcesTable } from './-sources-table.tsx'
import { StateTag } from './-state-tag.tsx'
import { periodTextOf, statusTextOf, unitTextOf, valueNameOf, valueTextOf } from './-value-text.ts'
import styles from './-value-section.module.css'

/** One field of a value, as the comparison says it. */
interface ComparedField {
  readonly label: string
  readonly textOf: (observation: DerivedObservation.Stored) => string
  /** Whether the one-line form leaves it out: the value's own words already say it. */
  readonly saidByValue: (observation: DerivedObservation.Stored) => boolean
}

const COMPARED_FIELDS: ReadonlyArray<ComparedField> = [
  { label: 'Value', textOf: valueTextOf, saidByValue: () => false },
  {
    label: 'Unit',
    textOf: unitTextOf,
    saidByValue: (observation) => observation.valueQuantity !== null,
  },
  { label: 'Status', textOf: statusTextOf, saidByValue: () => false },
  {
    label: 'Effective period',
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

/**
 * What is saved beside what the rule makes now: one line when they agree,
 * the fields that differ side by side and the rest in a line when they do
 * not, and what there is when only one side has a value.
 */
const ValueComparison = ({
  stored,
  made,
  sourceNounSingular,
}: {
  readonly stored: Option.Option<DerivedObservation.Stored>
  readonly made: Option.Option<DerivedObservation.Stored>
  readonly sourceNounSingular: string
}): JSX.Element =>
  pipe(
    Option.all({ saved: stored, madeNow: made }),
    Option.map(({ saved, madeNow }) => {
      const differing = COMPARED_FIELDS.filter(({ textOf }) => textOf(saved) !== textOf(madeNow))
      const alike = COMPARED_FIELDS.filter(({ textOf }) => textOf(saved) === textOf(madeNow))
      return differing.length === 0 ? (
        <p key="alike" className="text-body-3">
          {lineOf(saved)}
        </p>
      ) : (
        <div key="differing">
          <table className={cn('text-body-3', styles['value-section__compared'])}>
            <thead>
              <tr>
                <td />
                <th scope="col">Saved on the server</th>
                <th scope="col">Made now</th>
              </tr>
            </thead>
            <tbody>
              {differing.map(({ label, textOf }) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td>{textOf(saved)}</td>
                  <td>{textOf(madeNow)}</td>
                </tr>
              ))}
            </tbody>
          </table>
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
          Saved: {lineOf(saved)}. The rule makes nothing here now: no {sourceNounSingular} supports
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
  value,
  found,
}: {
  readonly rule: ShownRule
  readonly patientId: string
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
        sourceNounSingular={derivation.sourceNoun.singular}
      />
      {stored.pipe(
        Option.map((savedValue) => (
          <SavedValueProvenance
            key="saved"
            rule={rule}
            patientId={patientId}
            stored={savedValue}
            sourcesNow={sourcesNow}
          />
        )),
        Option.getOrElse(() => (
          <SourcesTable
            key="sources"
            valueName={name}
            rows={sourceRowsOf(sourcesNow.sources, Option.none(), found)}
            comparesWithSaved={false}
          />
        ))
      )}
    </section>
  )
}

export { ValueSection }
