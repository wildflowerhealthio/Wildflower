import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { type DateTime, Option, pipe } from 'effect'
import type { JSX } from 'react'

import type { SourceRow } from './-source-rows.ts'
import { kindOf, periodOf } from './-source-words.ts'
import { timeTextOf } from './-value-text.ts'
import styles from './-sources-table.module.css'

/** What kind of source `source` is, as it says itself: "Observation: Sleeping". */
const kindTextOf = (source: FhirResourceWithId): string =>
  pipe(
    kindOf(source),
    Option.map((kind) => `${source.resourceType}: ${kind}`),
    Option.getOrElse(() => source.resourceType)
  )

/** An instant a source says, or "none". */
const instantTextOf = (instant: Option.Option<DateTime.Utc>): string =>
  pipe(
    instant,
    Option.map(timeTextOf),
    Option.getOrElse(() => 'none')
  )

/** When `source` says it started and ended, in the assumed zone. */
const timesOf = (source: FhirResourceWithId): { readonly start: string; readonly end: string } => {
  const { start, end } = periodOf(source)
  return { start: instantTextOf(start), end: instantTextOf(end) }
}

/** The version a source is read at now, or why there is none. */
const versionNowTextOf = ({ found, countsNow }: SourceRow): string =>
  pipe(
    found,
    Option.map((resource) =>
      countsNow
        ? (resource.meta?.versionId ?? 'not given')
        : `${resource.meta?.versionId ?? 'not given'}, counts no more`
    ),
    Option.getOrElse(() => 'counted when saved, gone now')
  )

/** The version a source was saved at, or why there is none. */
const versionWhenSavedTextOf = ({ versionWhenSaved, countedWhenSaved }: SourceRow): string =>
  countedWhenSaved
    ? Option.getOrElse(versionWhenSaved, () => 'not given')
    : 'counts now, not when saved'

/**
 * Each source of a value, under a caption naming the value: its kind, as
 * the row's header, its times, its id, the version read now, and, where
 * there is a saved value's Provenance to compare with, the version it was
 * saved from. On a narrow screen each source is a block of its own: kind
 * and times on one line, the id beneath, then the versions, each labelled.
 */
const SourcesTable = ({
  valueName,
  rows,
  comparesWithSaved,
}: {
  /** The value the sources are of, which names the table: "Sources of Night's sleep". */
  readonly valueName: string
  readonly rows: ReadonlyArray<SourceRow>
  readonly comparesWithSaved: boolean
}): JSX.Element => (
  <table role="table" className={cn('text-body-3', styles['sources-table'])}>
    <caption className={styles['sources-table__caption']}>Sources of {valueName}</caption>
    <thead role="rowgroup">
      <tr role="row">
        {[
          'Kind',
          'Start',
          'End',
          'Id',
          'Version read now',
          ...(comparesWithSaved ? ['Version when saved'] : []),
        ].map((header) => (
          <th key={header} role="columnheader" scope="col">
            {header}
          </th>
        ))}
      </tr>
    </thead>
    <tbody role="rowgroup">
      {rows.map((row) => {
        const { start, end } = pipe(
          row.found,
          Option.map(timesOf),
          Option.getOrElse(() => ({ start: '', end: '' }))
        )
        return (
          <tr key={row.reference} role="row">
            <th role="rowheader" scope="row" className={styles['sources-table__kind']}>
              {pipe(
                row.found,
                Option.map(kindTextOf),
                Option.getOrElse(() => 'Not found')
              )}
            </th>
            <td role="cell" className={styles['sources-table__start']}>
              {start}
            </td>
            <td role="cell" className={styles['sources-table__end']}>
              {end}
            </td>
            <td role="cell" className={styles['sources-table__reference']}>
              <code className={styles['sources-table__id']} title={row.reference}>
                {row.reference}
              </code>
            </td>
            <td
              role="cell"
              className={styles['sources-table__version']}
              data-label="Version read now"
            >
              {versionNowTextOf(row)}
            </td>
            {comparesWithSaved && (
              <td
                role="cell"
                className={styles['sources-table__version']}
                data-label="Version when saved"
              >
                {versionWhenSavedTextOf(row)}
              </td>
            )}
          </tr>
        )
      })}
    </tbody>
  </table>
)

export { SourcesTable }
