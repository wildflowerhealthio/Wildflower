import type { HealthCardProvince } from '@wildflowerhealthio/fhir-ca-infoway'
import { withForbiddenId, IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  DiagnosticReport,
  LogicalReference,
  Observation,
  Patient,
  type FhirResourceWithoutId,
} from '@wildflowerhealthio/fhir-r4/resources'
import { DecodedRecord } from '@wildflowerhealthio/importer-fundamentals'
import {
  Array as Arr,
  DateTime,
  Effect,
  identity,
  Option,
  Order,
  type ParseResult,
  Schema,
} from 'effect'

import type * as Report from '../models/report.ts'
import { parsePrintedDateTime } from './dates.ts'
import { diagnosticReportWire, reportKeyOf } from './wire/diagnostic-report.ts'
import { observationKeyOf, observationWire } from './wire/observation.ts'
import { patientKeyOf, patientWire } from './wire/patient.ts'

/** The per-import inputs the synthesis needs beyond the reports themselves. */
interface SynthesisOptions {
  /** The IANA zone the report's printed clock is in (`America/Toronto`). */
  readonly timeZone: DateTime.TimeZone.Named
  /** The province that issued the health card the report prints as `HC #`. */
  readonly healthCardProvince: HealthCardProvince.Type
}

/**
 * One report's synthesized resources, still paired with the report that
 * minted them — the grouping the importer's per-report review sections are
 * built from.
 *
 * @remarks
 * Each resource is a record whose file-set-scoped key is its type and its
 * key's value, `<Type>/<value>`, which a settings re-decode keeps; a
 * `Patient` whose identifier names another patient of the document too adds
 * the name and birth date it prints (`Patient/<value> (<name>, <birth date>)`),
 * and one with no identifier is keyed by them alone
 * (`Patient/<name>, <birth date>`).
 * A `Patient` several reports share appears once, in the group of the first
 * report that names it. A provider is no record: each report names its
 * providers by printed name, and Place adds their implied Practitioners.
 */
interface ReportResources {
  readonly report: Report.Type
  readonly records: readonly DecodedRecord.Type[]
}

const decodePatient = Schema.decodeUnknown(withForbiddenId(Patient.Schema))
const decodeDiagnosticReport = Schema.decodeUnknown(withForbiddenId(DiagnosticReport.Schema))
const decodeObservation = Schema.decodeUnknown(withForbiddenId(Observation.Schema))

/** A key as one string, for telling keys apart: its system and value. */
const keyText = ({ system, value }: IdentifierAndReference.QualifiedIdentifierEncoded): string =>
  `${system}|${value}`

/**
 * `resource`, a report's or a result's, as its record: file-set-scoped key
 * `<Type>/<key value>`, and its key, the `Lab No` it is read under, its
 * source record id.
 */
const recordKeyedBy = (
  key: IdentifierAndReference.QualifiedIdentifierEncoded,
  resource: FhirResourceWithoutId
): Effect.Effect<DecodedRecord.Type, ParseResult.ParseError> =>
  Effect.map(
    Schema.decode(IdentifierAndReference.QualifiedIdentifierSchema)(key),
    (sourceRecordId): DecodedRecord.Type => ({
      fileSetScopedKey: `${resource.resourceType}/${key.value}`,
      resource,
      sourceUrl: Option.none(),
      sourceRecordId: Option.some(sourceRecordId),
    })
  )

/**
 * One patient of the document: the identifier the reports print for them
 * (`patientKeyOf`), `None` for a report that prints no health card number,
 * and what tells them from another patient printed under the same identifier,
 * or under none (`distinguishingText`: the name and birth date they print,
 * whitespace collapsed, `<name>, <date of birth>`). Reports that print all
 * three alike are of one patient.
 */
interface DocumentPatient {
  readonly patientKey: Option.Option<IdentifierAndReference.QualifiedIdentifierEncoded>
  readonly distinguishingText: string
}

/** What tells two patients of the document apart: their identifier, if any, then their distinguishing text. */
const documentPatientText = ({ patientKey, distinguishingText }: DocumentPatient): string =>
  [...Option.toArray(Option.map(patientKey, keyText)), distinguishingText].join('|')

/** The patient of the document `report` is of, keyed by `patientKey`. */
const documentPatientOf = (
  report: Report.Type,
  patientKey: DocumentPatient['patientKey']
): DocumentPatient => ({
  patientKey,
  distinguishingText: `${report.patient.name.trim().replaceAll(/\s+/g, ' ')}, ${report.patient.dateOfBirth}`,
})

/**
 * Each patient's latest report, by {@link documentPatientText}: the one whose
 * patient block the Patient is written from, so a card reissued between
 * reports carries its current version code. Reports are ordered by when they
 * were reported, one printing no readable time first, and of two reported at
 * once the earlier in the document wins.
 */
const latestReportByPatient = (
  reportsWithPatients: readonly (readonly [Report.Type, DocumentPatient])[],
  timeZone: DateTime.TimeZone.Named
): Readonly<Record<string, Report.Type>> => {
  const byReportedOn = Order.mapInput(
    Option.getOrder(DateTime.Order),
    ([report]: readonly [Report.Type, DocumentPatient]): Option.Option<DateTime.Utc> =>
      parsePrintedDateTime(report.reportedOn, timeZone)
  )
  const reportsByPatient = Arr.groupBy(reportsWithPatients, ([, patient]) =>
    documentPatientText(patient)
  )
  return Object.fromEntries(
    Object.entries(reportsByPatient).map(([patientText, reportsOfPatient]) => [
      patientText,
      Arr.max(reportsOfPatient, byReportedOn)[0],
    ])
  )
}

/**
 * The text of each identifier two or more patients of the document are
 * printed under (same health card, another name or birth date), by
 * {@link keyText}: a reference by it would name them all.
 */
const identifiersOfSeveralPatients = (patients: readonly DocumentPatient[]): ReadonlySet<string> =>
  new Set(
    Object.entries(
      Arr.groupBy(
        Arr.filterMap(
          Arr.dedupeWith(
            patients,
            (left, right) => documentPatientText(left) === documentPatientText(right)
          ),
          ({ patientKey }) => Option.map(patientKey, keyText)
        ),
        identity
      )
    )
      .filter(([, samePatientKey]) => samePatientKey.length > 1)
      .map(([text]) => text)
  )

/**
 * How the records of one patient's reports name their Patient: its
 * file-set-scoped key, and the reference its reports and results hold.
 */
interface PatientNaming {
  readonly fileSetScopedKey: string
  readonly reference: typeof IdentifierAndReference.ReferenceSchema.Encoded
}

/**
 * How the records of `patient`'s reports name their Patient: by its
 * identifier, its file-set-scoped key `Patient/<value>`; when that
 * identifier is one of `identifiersOfSeveral`, printed for another patient
 * of the document too, under `Patient/<value> (<name>, <birth date>)`, by
 * that key as well (`DecodedRecord.literalTo`), so each report's records are
 * on the right one; and with no identifier, under
 * `Patient/<name>, <birth date>`, by that key alone.
 */
const patientNamingOf = (
  { patientKey, distinguishingText }: DocumentPatient,
  identifiersOfSeveral: ReadonlySet<string>
): PatientNaming =>
  Option.match(patientKey, {
    onNone: () => {
      const fileSetScopedKey = `Patient/${distinguishingText}`
      return {
        fileSetScopedKey,
        reference: { type: 'Patient', reference: DecodedRecord.literalTo(fileSetScopedKey) },
      }
    },
    onSome: (identifier) => {
      const byIdentifier = LogicalReference.makeEncodedReference('Patient', identifier)
      if (!identifiersOfSeveral.has(keyText(identifier))) {
        return { fileSetScopedKey: `Patient/${identifier.value}`, reference: byIdentifier }
      }
      const fileSetScopedKey = `Patient/${identifier.value} (${distinguishingText})`
      return {
        fileSetScopedKey,
        reference: { ...byIdentifier, reference: DecodedRecord.literalTo(fileSetScopedKey) },
      }
    },
  })

/** One printed result of a report: the key its `Observation` is read under, and its record. */
interface ResultRecord {
  readonly key: IdentifierAndReference.QualifiedIdentifierEncoded
  readonly record: DecodedRecord.Type
}

/**
 * `report`'s results, in the order it prints them, each an `Observation`
 * keyed by its ordinal among the report's rows (`observationKeyOf`), naming
 * its Patient by `patientReference`.
 */
const resultRecordsOf = (
  report: Report.Type,
  patientReference: PatientNaming['reference'],
  timeZone: DateTime.TimeZone.Named
): Effect.Effect<readonly ResultRecord[], ParseResult.ParseError> => {
  const printedRows = report.sections.flatMap((section) =>
    section.groups.flatMap((group) =>
      group.rows.map((row) => ({ section: section.name, group: group.name, row }))
    )
  )
  return Effect.forEach(printedRows, ({ section, group, row }, ordinal) => {
    const key = observationKeyOf(report, section, row, ordinal)
    return decodeObservation(
      observationWire({ report, row, section, group, key, patientReference, timeZone })
    ).pipe(
      Effect.flatMap((observation) => recordKeyedBy(key, observation)),
      Effect.map((record): ResultRecord => ({ key, record }))
    )
  })
}

/**
 * Synthesize the FHIR resources for a set of parsed LifeLabs reports, grouped
 * per report.
 *
 * @param reports - The reports one positioned-text document parsed to
 * @param options - The time zone the reports' printed clocks are in, and the
 *   province that issued the health card they print
 * @returns One {@link ReportResources} per report, in report order: the
 *   `Patient` when this report is first to name it (the `Patient` written
 *   from the latest report naming it), then its `Observation`s and the
 *   `DiagnosticReport` that lists them; fails with a `ParseError` when a
 *   report's `HC #` is not the chosen province's shape, or a synthesized
 *   resource does not satisfy its `fhir-r4` schema
 *
 * @remarks
 * Every report is its own `DiagnosticReport`, keyed by the `Lab No` it
 * prints, and each of its rows an `Observation` keyed under that `Lab No`;
 * that key is each one's source record id.
 * The reports handed in print distinct `Lab No`s — the parse reads one report
 * per `Lab No` — so every record has its own key, and so its own file-set-scoped key.
 *
 * A `Patient` has no source record id: a health card number says who a
 * person is, not which record, so two documents' Patients are two records,
 * and the import plan asks whether they are one person. One printing no
 * health card number has no identifier at all (`patientKeyOf`). Within one
 * document, reports that print one identifier, or none, and one name and
 * birth date are of one `Patient`; one identifier under another name or
 * birth date is another `Patient`, and its reports and results name their
 * own by its file-set-scoped key ({@link patientNamingOf}), as do those of a
 * `Patient` with no identifier.
 */
const toFhirResources = (
  reports: readonly Report.Type[],
  options: SynthesisOptions
): Effect.Effect<readonly ReportResources[], ParseResult.ParseError> =>
  Effect.gen(function* () {
    const { timeZone, healthCardProvince } = options
    const patientKeys = yield* Effect.forEach(reports, (report) =>
      patientKeyOf(report.patient, healthCardProvince)
    )
    const patients = Arr.zipWith(reports, patientKeys, documentPatientOf)
    const reportsWithPatients = Arr.zip(reports, patients)
    const latestReports = latestReportByPatient(reportsWithPatients, timeZone)
    const identifiersOfSeveral = identifiersOfSeveralPatients(patients)
    const isFirstToName = (patient: DocumentPatient, index: number): boolean =>
      Arr.findFirstIndex(
        patients,
        (other) => documentPatientText(other) === documentPatientText(patient)
      ).pipe(Option.contains(index))
    return yield* Effect.forEach(reportsWithPatients, ([report, patient], index) =>
      Effect.gen(function* () {
        const { fileSetScopedKey, reference } = patientNamingOf(patient, identifiersOfSeveral)
        const patientRecords = isFirstToName(patient, index)
          ? [
              {
                fileSetScopedKey,
                resource: yield* decodePatient(
                  yield* patientWire(
                    latestReports[documentPatientText(patient)] ?? report,
                    healthCardProvince
                  )
                ),
                sourceUrl: Option.none(),
                sourceRecordId: Option.none(),
              },
            ]
          : []
        const results = yield* resultRecordsOf(report, reference, timeZone)
        const reportRecord = yield* recordKeyedBy(
          reportKeyOf(report),
          yield* decodeDiagnosticReport(
            diagnosticReportWire(
              report,
              reference,
              results.map(({ key }) => key),
              timeZone
            )
          )
        )
        return {
          report,
          records: [...patientRecords, ...results.map(({ record }) => record), reportRecord],
        }
      })
    )
  })

export { observationKeyOf, patientKeyOf, reportKeyOf, toFhirResources }
export type { ReportResources, SynthesisOptions }
