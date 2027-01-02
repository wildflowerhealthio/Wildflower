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
import { Array as Arr, DateTime, Effect, Option, Order, type ParseResult, Schema } from 'effect'

import type * as Report from '../models/report.ts'
import { parsePrintedDateTime } from './dates.ts'
import { diagnosticReportWire, reportKeyOf } from './wire/diagnostic-report.ts'
import { observationKeyOf, observationWire } from './wire/observation.ts'
import { patientKeyOf, patientWire } from './wire/patient.ts'
import type { Wire } from './wire/shared.ts'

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
 * the name and birth date it prints (`Patient/<value> (<name>, <birth date>)`).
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
 * (`patientKeyOf`) and the name and birth date they print, whitespace
 * collapsed, `<name>, <date of birth>`. Reports that print all three alike
 * are of one patient.
 */
interface DocumentPatient {
  readonly patientKey: IdentifierAndReference.QualifiedIdentifierEncoded
  readonly nameAndBirthDate: string
}

/** What tells two patients of the document apart: their identifier, name and birth date. */
const documentPatientText = ({ patientKey, nameAndBirthDate }: DocumentPatient): string =>
  `${keyText(patientKey)}|${nameAndBirthDate}`

/** The patient of the document `report` is of, keyed by `patientKey`. */
const documentPatientOf = (
  report: Report.Type,
  patientKey: IdentifierAndReference.QualifiedIdentifierEncoded
): DocumentPatient => ({
  patientKey,
  nameAndBirthDate: `${report.patient.name.trim().replaceAll(/\s+/g, ' ')}, ${report.patient.dateOfBirth}`,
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
  const naming = Arr.groupBy(reportsWithPatients, ([, patient]) => documentPatientText(patient))
  return Object.fromEntries(
    Object.entries(naming).map(([key, group]) => [key, Arr.max(group, byReportedOn)[0]])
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
        Arr.dedupeWith(
          patients,
          (left, right) => documentPatientText(left) === documentPatientText(right)
        ),
        ({ patientKey }) => keyText(patientKey)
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
 * identifier, its file-set-scoped key `Patient/<value>`; and when that
 * identifier is one of `identifiersOfSeveral`, printed for another patient
 * of the document too, under `Patient/<value> (<name>, <birth date>)`, by
 * that key as well (`DecodedRecord.literalTo`), so each report's records are
 * on the right one.
 */
const patientNamingOf = (
  patient: DocumentPatient,
  identifiersOfSeveral: ReadonlySet<string>
): PatientNaming => {
  const byIdentifier = LogicalReference.makeEncodedReference('Patient', patient.patientKey)
  if (!identifiersOfSeveral.has(keyText(patient.patientKey))) {
    return { fileSetScopedKey: `Patient/${patient.patientKey.value}`, reference: byIdentifier }
  }
  const fileSetScopedKey = `Patient/${patient.patientKey.value} (${patient.nameAndBirthDate})`
  return {
    fileSetScopedKey,
    reference: { ...byIdentifier, reference: DecodedRecord.literalTo(fileSetScopedKey) },
  }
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
 * A `Patient` has no source record id, whether keyed by a health card number
 * or by a printed name and birth date: those say who a person is, not which
 * record, so two documents' Patients are two records, and the import plan
 * asks whether they are one person. Within one document, reports that print
 * one identifier, name and birth date are of one `Patient`; one identifier
 * under another name or birth date is another `Patient`, and its reports and
 * results name their own by its file-set-scoped key ({@link patientNamingOf}).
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
    const reportsWithPatients = Arr.map(
      Arr.zip(reports, patientKeys),
      ([report, patientKey]) => [report, documentPatientOf(report, patientKey)] as const
    )
    const latestReportNaming = latestReportByPatient(reportsWithPatients, timeZone)
    const identifiersOfSeveral = identifiersOfSeveralPatients(
      reportsWithPatients.map(([, patient]) => patient)
    )
    const seenPatients = new Set<string>()
    const groups: ReportResources[] = []
    for (const [report, patient] of reportsWithPatients) {
      const records: DecodedRecord.Type[] = []
      const patientNaming = patientNamingOf(patient, identifiersOfSeveral)
      if (!seenPatients.has(documentPatientText(patient))) {
        seenPatients.add(documentPatientText(patient))
        const latest = latestReportNaming[documentPatientText(patient)] ?? report
        records.push({
          fileSetScopedKey: patientNaming.fileSetScopedKey,
          resource: yield* decodePatient(yield* patientWire(latest, healthCardProvince)),
          sourceUrl: Option.none(),
          sourceRecordId: Option.none(),
        })
      }

      const observations: Wire[] = []
      const observationKeys: IdentifierAndReference.QualifiedIdentifierEncoded[] = []
      let ordinal = 0
      for (const section of report.sections) {
        for (const group of section.groups) {
          for (const row of group.rows) {
            const key = observationKeyOf(report, section.name, row, ordinal)
            ordinal += 1
            observationKeys.push(key)
            observations.push(
              observationWire({
                report,
                row,
                section: section.name,
                group: group.name,
                key,
                patientReference: patientNaming.reference,
                timeZone,
              })
            )
          }
        }
      }
      for (const [key, wire] of Arr.zip(observationKeys, observations)) {
        records.push(yield* recordKeyedBy(key, yield* decodeObservation(wire)))
      }
      records.push(
        yield* recordKeyedBy(
          reportKeyOf(report),
          yield* decodeDiagnosticReport(
            diagnosticReportWire(report, patientNaming.reference, observationKeys, timeZone)
          )
        )
      )
      groups.push({ report, records })
    }
    return groups
  })

export { observationKeyOf, patientKeyOf, reportKeyOf, toFhirResources }
export type { ReportResources, SynthesisOptions }
