import type { DerivationProvenance, DerivedObservation } from '@wildflowerhealthio/derivation-core'
import type { SavedBy } from '@wildflowerhealthio/derivation-react'
import type { FhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { Array as Arr, Option, pipe } from 'effect'
import type { JSX } from 'react'

import {
  ACTIVITY_RESULTS,
  assemblerTextOf,
  isAgentAs,
  valueNamesSentenceOf,
} from './-provenance-words.ts'
import { sourceRowsOf } from './-source-rows.ts'
import type { SourcesNow } from './-sources-now-table.tsx'
import { SourcesTable } from './-sources-table.tsx'
import { timeWithYearTextOf } from './-value-text.ts'

/**
 * When the value was saved, as what, by what, asked for by whom; when the
 * server last updated it; and its sources now beside those it was saved
 * from.
 */
const ProvenanceDetails = ({
  fhirBaseUrl,
  stored,
  saved,
  savedBy,
  sourcesNow,
}: {
  readonly fhirBaseUrl: FhirBaseUrl
  readonly stored: DerivedObservation.Stored
  readonly saved: DerivationProvenance.Type
  readonly savedBy: Option.Option<SavedBy>
  readonly sourcesNow: SourcesNow
}): JSX.Element => {
  const assembler = assemblerTextOf(fhirBaseUrl, saved, stored, savedBy)
  const askedBy = Arr.filterMap(saved.agent.filter(isAgentAs('RESP')), ({ who }) =>
    Option.fromNullable(who.display ?? who.reference)
  )
  const savedSources = Arr.filterMap(saved.entity, ({ what }) =>
    Option.fromNullable(what.reference)
  )
  const activityCode = saved.activity?.coding[0]?.code ?? null
  return (
    <>
      <p className="text-body-3">
        Saved as{' '}
        {activityCode === null ? 'a value' : (ACTIVITY_RESULTS.get(activityCode) ?? activityCode)}{' '}
        on {timeWithYearTextOf(saved.recorded)}, worked out by{' '}
        {pipe(
          assembler,
          Option.map(({ text }) => text),
          Option.getOrElse(() => 'nothing it names')
        )}
        .{' '}
        {pipe(
          savedBy,
          Option.filter(
            () => !Option.exists(assembler, ({ isWhatTheValueNames }) => isWhatTheValueNames)
          ),
          Option.map((named) => `${valueNamesSentenceOf(named)} `),
          Option.getOrElse(() => '')
        )}
        {askedBy.length === 0
          ? 'No person is named as asking for it.'
          : `Asked for by ${askedBy.join(', ')}.`}
      </p>
      <p className="text-body-3">
        {pipe(
          Option.fromNullable(stored.meta?.lastUpdated),
          Option.map(
            (lastUpdated) => `The server last updated it ${timeWithYearTextOf(lastUpdated)}.`
          ),
          Option.getOrElse(() => 'The server gives no time it last updated it.')
        )}
      </p>
      <SourcesTable
        valueName={sourcesNow.valueName}
        rows={sourceRowsOf(fhirBaseUrl)(
          sourcesNow.sources,
          Option.some(savedSources),
          sourcesNow.namedBySavedValue,
          sourcesNow.sourcesFound
        )}
        comparesWithSaved
      />
      <p className="text-body-3">
        Provenance <code>{`Provenance/${saved.id}`}</code>
      </p>
    </>
  )
}

export { ProvenanceDetails }
