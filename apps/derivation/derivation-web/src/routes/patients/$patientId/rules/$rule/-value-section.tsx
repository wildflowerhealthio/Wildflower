import { Derivation } from '@wildflowerhealthio/derivation-core'
import { unreadStoredCountOf } from '@wildflowerhealthio/derivation-react'
import type { FhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { Option, pipe } from 'effect'
import type { JSX } from 'react'

import { sourcesFoundOf } from '../../-left-out.ts'
import type { ReadPlanReading } from '../../-stale-region.tsx'
import type { ShownRule } from '../../../../../rules.tsx'
import { madeOf, observationOfValue, type PlanValue, stateOf, storedOf } from './-plan-days.ts'
import { SavedValueProvenance } from './-saved-value-provenance.tsx'
import { type SourcesNow, SourcesNowTable } from './-sources-now-table.tsx'
import { StateTag } from './-state-tag.tsx'
import { ValueComparison } from './-value-comparison.tsx'
import { valueNameOf } from './-value-text.ts'
import styles from './-value-section.module.css'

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
}: {
  readonly rule: ShownRule
  readonly patientId: string
  readonly fhirBaseUrl: FhirBaseUrl
  /** The plan's reading the value is of: what reads it all again, and whether it is stale. */
  readonly read: ReadPlanReading
  readonly value: PlanValue
}): JSX.Element {
  const { derivation } = rule
  const stored = storedOf(value)
  const made = madeOf(value)
  const name = valueNameOf(observationOfValue(value))
  const unreadSavedCount = unreadStoredCountOf(
    derivation,
    patientId,
    read.stored,
    Option.some(derivation.daysOf(Derivation.ASSUMED_ZONE)(observationOfValue(value)))
  )
  const sourcesNow: SourcesNow = {
    sources: pipe(
      made,
      Option.map(({ sources }) => sources),
      Option.getOrElse(() => [])
    ),
    sourcesFound: sourcesFoundOf(read, patientId),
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
        <StateTag state={stateOf(value)} mayBeSaved={unreadSavedCount > 0} />
      </div>
      <ValueComparison
        stored={stored}
        made={Option.map(made, ({ observation }) => observation)}
        valueName={name}
        sourceNoun={derivation.sourceNoun}
        fhirBaseUrl={fhirBaseUrl}
        unreadSavedCount={unreadSavedCount}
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
          <SourcesNowTable key="sources" fhirBaseUrl={fhirBaseUrl} sourcesNow={sourcesNow} />
        ))
      )}
    </section>
  )
}

export { ValueSection }
