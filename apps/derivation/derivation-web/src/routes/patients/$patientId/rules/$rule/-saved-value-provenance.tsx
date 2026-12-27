import type { DerivationProvenance, DerivedObservation } from '@wildflowerhealthio/derivation-core'
import {
  RECORD_READING_AGAIN_LINE,
  relativeReferenceOf,
  SavedBy,
  SavedByReading,
  ValueProvenanceReading,
} from '@wildflowerhealthio/derivation-react'
import type { FhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { LoadingLine } from '@wildflowerhealthio/smart-app-react'
import { Array as Arr, Option, pipe } from 'effect'
import type { JSX } from 'react'

import { type ReadPlanReading, StaleBlock, staleLineOf } from '../../-stale-region.tsx'
import type { ShownRule } from '../../../../../rules.tsx'
import { type SourcesFound, sourceRowsOf } from './-source-rows.ts'
import { SourcesTable } from './-sources-table.tsx'
import type { ValueState } from './-value-state.ts'
import { timeWithYearTextOf } from './-value-text.ts'
import styles from './-saved-value-provenance.module.css'

/** What a Provenance's activity code did to its value, in result words. */
const ACTIVITY_RESULTS: ReadonlyMap<string, ValueState> = new Map([
  ['CREATE', 'new'],
  ['UPDATE', 'updated'],
  ['NULLIFY', 'withdrawn'],
])

/** What worked the saved value out, as a person reads it: "Sleep each day, version 1". */
const savedByTextOf: (savedBy: SavedBy) => string = SavedBy.$match({
  Rule: ({ ruleDevice }) =>
    `${ruleDevice.deviceName[0].name}, version ${ruleDevice.version[0].value}`,
  NotARule: ({ reference }) => `something that is not a rule: ${reference}`,
  NotOnServer: ({ reference }) => `a Device the server holds no record of (${reference})`,
  NoDeviceReference: ({ device }) =>
    `${
      device.reference ??
      device.display ??
      [device.identifier?.system?.href, device.identifier?.value].filter(Boolean).join(' ')
    }, which names no Device on this server`,
  Unnamed: () => 'something the value does not name',
})

/**
 * What the value itself names as what worked it out, beside a Provenance that
 * names something else: "The value itself names Sleep each day, version 1 as
 * what worked it out.", or, when it names nothing, that it names nothing.
 */
const valueNamesSentenceOf = (savedBy: SavedBy): string =>
  SavedBy.$is('Unnamed')(savedBy)
    ? 'The value itself names nothing that worked it out.'
    : `The value itself names ${savedByTextOf(savedBy)} as what worked it out.`

/** A Provenance agent, as far as telling its part goes. */
interface Agent {
  readonly type: { readonly coding: ReadonlyArray<{ readonly code: string | null }> } | null
}

/** Whether `agent` takes the part `code` names: `RESP` for who asked, `assembler` for what put it together. */
const isAgentAs =
  (code: string) =>
  (agent: Agent): boolean =>
    (agent.type?.coding ?? []).some((coding) => coding.code === code)

/** The id of the Device `reference` names on the server at `fhirBaseUrl`, at any version. */
const deviceIdOf =
  (fhirBaseUrl: FhirBaseUrl) =>
  (reference: string | null): Option.Option<string> =>
    pipe(
      Option.fromNullable(reference),
      Option.flatMap(relativeReferenceOf(fhirBaseUrl)),
      Option.filter(({ resourceType }) => resourceType === 'Device'),
      Option.map(({ id }) => id)
    )

/**
 * Whether two references name the same Device on the server at
 * `fhirBaseUrl`, at any version, relative or absolute, as the one reading of
 * references reads them.
 */
const isSameDevice =
  (fhirBaseUrl: FhirBaseUrl) =>
  (left: string | null, right: string | null): boolean =>
    pipe(
      Option.all([deviceIdOf(fhirBaseUrl)(left), deviceIdOf(fhirBaseUrl)(right)]),
      Option.exists(([leftId, rightId]) => leftId === rightId)
    )

/**
 * Who the Provenance says put the value together (its `assembler`): what the
 * value names, said as {@link savedByTextOf} says it, when they are the same
 * Device and it is read; otherwise as the Provenance names it. None when it
 * names no assembler.
 */
const assemblerTextOf = (
  fhirBaseUrl: FhirBaseUrl,
  saved: DerivationProvenance.Type,
  stored: DerivedObservation.Stored,
  savedBy: Option.Option<SavedBy>
): Option.Option<{ readonly text: string; readonly isWhatTheValueNames: boolean }> =>
  pipe(
    Arr.findFirst(saved.agent, isAgentAs('assembler')),
    Option.map(({ who }) => {
      const isWhatTheValueNames = isSameDevice(fhirBaseUrl)(
        who.reference,
        stored.device?.reference ?? null
      )
      return {
        isWhatTheValueNames,
        text: pipe(
          savedBy,
          Option.filter(() => isWhatTheValueNames),
          Option.map(savedByTextOf),
          Option.getOrElse(() =>
            [who.display, who.reference === null ? null : `(${who.reference})`]
              .filter((part) => part !== null)
              .join(' ')
          )
        ),
      }
    })
  )

/** What a value's sources are compared with: what counts now, and what was found. */
interface SourcesNow {
  /** The value they are sources of, as its block names it. */
  readonly valueName: string
  /** The sources of the value the rule makes now; none when it makes none. */
  readonly sources: ReadonlyArray<FhirResourceWithId>
  /** What the rule's searches found, so a source that counts no longer is described, and why. */
  readonly sourcesFound: SourcesFound
  /** The sources the saved value itself names (`derivedFrom`); none when nothing is saved. */
  readonly namedBySavedValue: DerivedObservation.Stored['derivedFrom']
}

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
        {Option.exists(assembler, ({ isWhatTheValueNames }) => isWhatTheValueNames) ||
        Option.isNone(savedBy)
          ? ''
          : `${pipe(
              savedBy,
              Option.map(valueNamesSentenceOf),
              Option.getOrElse(() => '')
            )} `}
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

export { SavedValueProvenance, SourcesNowTable }
export type { SourcesNow }
