/**
 * The FHIR synthesis on its own: the parsed `Report` model's types and the
 * `LabNumber` a report is built with, `toFhirResources`, and
 * {@link decodedReportsOf} — the reports as the
 * LifeLabs decode yields them, one section per report, each synthesized
 * resource detached and keyed by an identifier the report prints — without
 * the PDF extraction the main entry's decode requires.
 *
 * @remarks
 * For callers that build `Report` values themselves rather than reading them
 * off a PDF, such as `synthetic-data-lifelabs`, which generates them. Only the synthesis: the
 * importer's settings and source-system constants are the main entry's (and
 * the source-file ones also `/source-file`'s).
 *
 * @packageDocumentation
 */
import {
  type DecodedFileSet,
  Section,
  SectionedList,
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Effect, type ParseResult } from 'effect'

import { parsePrintedDateTime } from './fhir/dates.ts'
import { type SynthesisOptions, toFhirResources } from './fhir/to-fhir.ts'
import type * as Report from './models/report.ts'

/**
 * The section title one report's resources are reviewed under: the report's
 * own printed identity — its `Lab No`, and its date of service when it
 * prints one.
 */
const reportSectionTitle = (report: Report.Type): string => {
  const dateOfService = report.dateOfService.trim()
  return [`Lab No ${report.labNo}`, dateOfService].filter((part) => part !== '').join(' — ')
}

/**
 * The reports as the LifeLabs decode yields them: one section per report, its
 * records detached and keyed by the identifiers the report prints, each
 * record's file-set-scoped key `<Type>/<key value>`, no notes, as of
 * each report's "Reported on".
 *
 * @param reports - The parsed reports, in print order, one per `Lab No`
 * @param options - The zone the reports' printed clock is in, and the province
 *   that issued the health card they print
 * @returns The set's decode but its picked files, which the format's decode
 *   pairs it with for Place to place; fails with a
 *   `ParseError` when a report's `HC #` is not the chosen province's shape,
 *   or a synthesized resource does not satisfy its `fhir-r4` schema
 *
 * @remarks
 * The decode's own last leg, after the PDF's text is read into reports, one
 * per `Lab No` (`Report.tryFromDocument`), so every record of the set has its
 * own key.
 */
const decodedReportsOf = (
  reports: readonly Report.Type[],
  options: SynthesisOptions
): Effect.Effect<Omit<DecodedFileSet.Type, 'pickedFiles'>, ParseResult.ParseError> =>
  Effect.map(toFhirResources(reports, options), (groups) => ({
    sectionedList: SectionedList.make(
      groups.map((group) => Section.make(reportSectionTitle(group.report), group.records))
    ),
    notes: [],
    asOfTimes: Arr.filterMap(reports, ({ reportedOn }) =>
      parsePrintedDateTime(reportedOn, options.timeZone)
    ),
    answeredDecodeDiagnosticQuestions: [],
  }))

export { decodedReportsOf, reportSectionTitle }
export * as LabNumber from './models/lab-number.ts'
export type { Type as ReportGroup } from './models/group.ts'
export type { Type as ReportLab } from './models/lab.ts'
export type { Type as ReportPatient } from './models/patient.ts'
export type { Type as LifeLabsReport } from './models/report.ts'
export type { Type as ReportSection } from './models/section.ts'
export type { Type as ReportRow } from './models/test-table-row.ts'
export { toFhirResources, type ReportResources, type SynthesisOptions } from './fhir/to-fhir.ts'
