import type { DerivedObservation } from '@wildflowerhealthio/derivation-core'
import {
  RECORD_READING_AGAIN_LINE,
  type SavedBy,
  SavedByReading,
  ValueProvenanceReading,
} from '@wildflowerhealthio/derivation-react'
import type { FhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { LoadingLine } from '@wildflowerhealthio/smart-app-react'
import { Option } from 'effect'
import type { JSX } from 'react'

import { type ReadPlanReading, StaleBlock, staleLineOf } from '../../-stale-region.tsx'
import type { ShownRule } from '../../../../../rules.tsx'
import { ProvenanceDetails } from './-provenance-details.tsx'
import { savedByTextOf } from './-provenance-words.ts'
import { type SourcesNow, SourcesNowTable } from './-sources-now-table.tsx'
import styles from './-saved-value-provenance.module.css'

/** What the value names as what worked it out, once read; none before, or when it could not be. */
const savedByOf = (reading: SavedByReading): Option.Option<SavedBy> =>
  SavedByReading.$is('Read')(reading) ? Option.some(reading.savedBy) : Option.none()

/**
 * How the saved value was saved, as its two reads say: the Provenance, with
 * its sources now beside those it was saved from, and what the value names
 * as what worked it out. Each says on its own when it could not be read,
 * and Read again, which reads the record again, follows what failed.
 */
const SavedValueReadings = ({
  fhirBaseUrl,
  stored,
  provenanceReading,
  savedByReading,
  sourcesNow,
  readAgain,
}: {
  readonly fhirBaseUrl: FhirBaseUrl
  readonly stored: DerivedObservation.Stored
  readonly provenanceReading: ValueProvenanceReading
  readonly savedByReading: SavedByReading
  readonly sourcesNow: SourcesNow
  readonly readAgain: () => void
}): JSX.Element => {
  const savedBy = savedByOf(savedByReading)
  const savedByFailed = SavedByReading.$is('Unreadable')(savedByReading)
  const provenanceFailed = ValueProvenanceReading.$is('Unreadable')(provenanceReading)
  const savedByLines = savedByFailed ? (
    <>
      <p className="text-body-3">What the value names as what worked it out could not be read.</p>
      <ErrorBanner error={savedByReading.problem} />
    </>
  ) : null
  const readAgainButton =
    savedByFailed || provenanceFailed ? (
      <button type="button" className="button-2 outline" onClick={readAgain}>
        Read again
      </button>
    ) : null
  if (ValueProvenanceReading.$is('Reading')(provenanceReading)) {
    return <LoadingLine subject="how this value was saved" />
  }
  if (ValueProvenanceReading.$is('Unreadable')(provenanceReading)) {
    return (
      <>
        <p className="text-body-3">How this value was saved could not be read.</p>
        <ErrorBanner error={provenanceReading.problem} />
        {savedByLines}
        {readAgainButton}
        <SourcesNowTable fhirBaseUrl={fhirBaseUrl} sourcesNow={sourcesNow} />
      </>
    )
  }
  return (
    <>
      {provenanceReading.provenance.pipe(
        Option.map((saved) => (
          <ProvenanceDetails
            key="provenance"
            fhirBaseUrl={fhirBaseUrl}
            stored={stored}
            saved={saved}
            savedBy={savedBy}
            sourcesNow={sourcesNow}
          />
        )),
        Option.getOrElse(() => (
          <>
            <p className="text-body-3">
              The server holds no record of how this value was saved.
              {savedBy.pipe(
                Option.map((named) => ` It was worked out by ${savedByTextOf(named)}.`),
                Option.getOrElse(() => '')
              )}
            </p>
            <SourcesNowTable fhirBaseUrl={fhirBaseUrl} sourcesNow={sourcesNow} />
          </>
        ))
      )}
      {savedByLines}
      {readAgainButton}
    </>
  )
}

/** Whether either read is showing what it read before while it is read again. */
const isEitherReadAgain = (
  provenanceReading: ValueProvenanceReading,
  savedByReading: SavedByReading
): boolean =>
  (ValueProvenanceReading.$is('Read')(provenanceReading) && provenanceReading.isBeingReadAgain) ||
  (SavedByReading.$is('Read')(savedByReading) && savedByReading.isBeingReadAgain)

/**
 * How the saved value was saved, as the server holds it: by which rule at
 * which version, when, as what, asked for by whom, and its sources now
 * beside those it was saved from at the versions read. While either read is
 * read again it is dimmed; it says so only when the page, whose own line
 * says the record is read again, does not.
 */
function SavedValueProvenance({
  rule,
  patientId,
  fhirBaseUrl,
  read,
  stored,
  sourcesNow,
}: {
  readonly rule: ShownRule
  readonly patientId: string
  readonly fhirBaseUrl: FhirBaseUrl
  readonly read: ReadPlanReading
  readonly stored: DerivedObservation.Stored
  readonly sourcesNow: SourcesNow
}): JSX.Element {
  const { ValueProvenance, SavedBy: SavedByOfValue } = rule
  const pageSaysStale = Option.isSome(staleLineOf(read))
  return (
    <div className={styles['saved-value-provenance']}>
      <ValueProvenance patientId={patientId} stored={stored}>
        {(provenanceReading) => (
          <SavedByOfValue patientId={patientId} stored={stored}>
            {(savedByReading) => (
              <StaleBlock
                staleLine={
                  !pageSaysStale && isEitherReadAgain(provenanceReading, savedByReading)
                    ? Option.some(RECORD_READING_AGAIN_LINE)
                    : Option.none()
                }
                saysLine
              >
                <SavedValueReadings
                  fhirBaseUrl={fhirBaseUrl}
                  stored={stored}
                  provenanceReading={provenanceReading}
                  savedByReading={savedByReading}
                  sourcesNow={sourcesNow}
                  readAgain={read.readAgain}
                />
              </StaleBlock>
            )}
          </SavedByOfValue>
        )}
      </ValueProvenance>
    </div>
  )
}

export { SavedValueProvenance }
