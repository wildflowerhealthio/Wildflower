import type { FhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { formatCount } from '@wildflowerhealthio/kitchen-sink'
import type { JSX } from 'react'

import type { ReadPlanReading } from '../../-stale-region.tsx'
import type { ShownRule } from '../../../../../rules.tsx'
import { observationOfValue, type PlanValue } from './-plan-days.ts'
import { ValueSection } from './-value-section.tsx'
import { YearsShown } from './-years-shown.ts'
import styles from './-undated-values.module.css'

/**
 * The values on the server that say no start time, so are on no day: how many,
 * then each in the same block a day's page shows a value in, with what it
 * was worked out from and how it was saved. No heading dates them, so
 * their times say their year.
 */
const UndatedValues = ({
  rule,
  patientId,
  fhirBaseUrl,
  read,
  undated,
}: {
  readonly rule: ShownRule
  readonly patientId: string
  readonly fhirBaseUrl: FhirBaseUrl
  readonly read: ReadPlanReading
  readonly undated: ReadonlyArray<PlanValue>
}): JSX.Element => (
  <section aria-label="Values on no day" className={styles['undated-values']}>
    <h3 className="text-heading-1">Values on no day</h3>
    <p className="text-body-3">
      {formatCount(undated.length, 'value')} on the server {undated.length === 1 ? 'says' : 'say'}{' '}
      no start time, so {undated.length === 1 ? 'it is' : 'they are'} on no day.
    </p>
    <YearsShown value>
      {undated.map((value) => (
        <ValueSection
          key={observationOfValue(value).id}
          rule={rule}
          patientId={patientId}
          fhirBaseUrl={fhirBaseUrl}
          read={read}
          value={value}
        />
      ))}
    </YearsShown>
  </section>
)

export { UndatedValues }
