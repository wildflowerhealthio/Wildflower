import type { DerivedObservation } from '@wildflowerhealthio/derivation-core'
import type { FhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { Option } from 'effect'
import type { JSX } from 'react'

import type { SourcesFound } from '../../-left-out.ts'
import { sourceRowsOf } from './-source-rows.ts'
import { SourcesTable } from './-sources-table.tsx'

/** What a value's sources are compared with: what counts now, and what was found. */
interface SourcesNow {
  /** The value they are sources of, as its block names it. */
  readonly valueName: string
  /** The sources of the value the rule makes now; none when it makes none. */
  readonly sources: SourcesFound['read']
  /** What the rule's searches found, so a source that counts no longer is described, and why. */
  readonly sourcesFound: SourcesFound
  /** The sources the saved value itself names (`derivedFrom`); none when nothing is saved. */
  readonly namedBySavedValue: DerivedObservation.Stored['derivedFrom']
}

/**
 * The sources table of a value with no Provenance to compare them with:
 * those that count now and those only the saved value names; none when
 * there are neither.
 */
const SourcesNowTable = ({
  fhirBaseUrl,
  sourcesNow,
}: {
  readonly fhirBaseUrl: FhirBaseUrl
  readonly sourcesNow: SourcesNow
}): JSX.Element | null => {
  const rows = sourceRowsOf(fhirBaseUrl)(
    sourcesNow.sources,
    Option.none(),
    sourcesNow.namedBySavedValue,
    sourcesNow.sourcesFound
  )
  return rows.length === 0 ? null : (
    <SourcesTable valueName={sourcesNow.valueName} rows={rows} comparesWithSaved={false} />
  )
}

export { SourcesNowTable }
export type { SourcesNow }
