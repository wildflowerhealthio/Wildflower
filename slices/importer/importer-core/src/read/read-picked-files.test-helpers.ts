import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  DecodeFunction,
  type PickedFile,
  Section,
  SectionedList,
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, DateTime, Effect, Either, Option } from 'effect'

import { type BatchCopies, copiesOf } from '../domain/batch/batch-copies.ts'
import type { ReadRegistry } from '../pipeline/1-batch/claim-picks.ts'
import * as IncomingRecord from '../pipeline/4-group/incoming-record.ts'
import type * as ImportPlan from '../pipeline/plan/import-plan.ts'

/**
 * A fake registry for the tests of reading and planning a batch: a LifeLabs
 * report reads one Patient, keyed by the report's time zone, so a setting
 * changes the record read, and one Practitioner no setting changes. Every
 * other format claims nothing.
 */

const SOURCE = 'https://source.example/id'

const sourceFileFormat: PickedFile.FormatValue = {
  coding: { system: 'https://example.test/fhir/CodeSystem/source-file', code: 'report' },
  contentType: 'application/pdf',
  descriptionPrefix: 'report: ',
}

/** A Patient keyed by `value`. */
const patientKeyedBy = (value: string): DetachedResource.Type =>
  Either.getOrThrow(
    DetachedResource.decodeUnknownEither(FhirResourceSchema)({
      resourceType: 'Patient',
      identifier: [{ system: SOURCE, value }],
    })
  )

/** A Practitioner keyed by `value`: a record no setting changes. */
const practitionerKeyedBy = (value: string): DetachedResource.Type =>
  Either.getOrThrow(
    DetachedResource.decodeUnknownEither(FhirResourceSchema)({
      resourceType: 'Practitioner',
      identifier: [{ system: SOURCE, value }],
    })
  )

/** Claims nothing: the formats the tests do not pick. */
const claimsNothing = {
  detect: () => false,
  decode: () => Effect.die('never claimed'),
  sourceFileFormat,
}

/**
 * The fake registry, whose LifeLabs decode first runs `beforeDecoding`: a
 * wait on the test clock, a failure or a defect.
 */
const registryDecodingAfter = (beforeDecoding: Effect.Effect<void>): ReadRegistry<never> => ({
  har: { format: 'har', ...claimsNothing },
  'lifelabs-pdf': {
    format: 'lifelabs-pdf',
    detect: (_bytes, name) => name.endsWith('.pdf'),
    decode: DecodeFunction.make({
      format: 'lifelabs-pdf',
      decodeFileSet: (pickedFiles, { timeZone }) =>
        Effect.as(beforeDecoding, {
          pickedFiles: Arr.map(pickedFiles, DecodedFileSet.unidentified),
          sectionedList: SectionedList.make([
            Section.make('records', [
              {
                localKey: 'patient',
                resource: patientKeyedBy(DateTime.zoneToString(timeZone)),
                sourceUrl: Option.none(),
              },
              {
                localKey: 'practitioner',
                resource: practitionerKeyedBy('dr-1'),
                sourceUrl: Option.none(),
              },
            ]),
          ]),
          notes: [],
        }),
    }),
    sourceFileFormat,
  },
  dicom: { format: 'dicom', ...claimsNothing },
})

/** The fake registry, decoding at once. */
const registry = registryDecodingAfter(Effect.void)

/** The tests' one pick: a LifeLabs report. */
const REPORT_PICKS: readonly PickedFile.NamedBytes[] = [
  { fileName: 'report.pdf', bytes: new TextEncoder().encode('report') },
]

/** The identifier values of the Patients `batchCopies` holds. */
const patientsReadIn = (batchCopies: BatchCopies): readonly string[] =>
  copiesOf(batchCopies).flatMap(({ resource }) =>
    resource.resourceType === 'Patient'
      ? (resource.identifier ?? []).map(({ value }) => value ?? '')
      : []
  )

/** The identifier values of the Patients `plan` holds. */
const patientsPlannedIn = (plan: ImportPlan.Type): readonly string[] =>
  plan.entries.flatMap(({ record }) => {
    const resource = IncomingRecord.resourceOf(record)
    return resource.resourceType === 'Patient'
      ? (resource.identifier ?? []).map(({ value }) => value ?? '')
      : []
  })

export { patientsPlannedIn, patientsReadIn, registry, registryDecodingAfter, REPORT_PICKS }
