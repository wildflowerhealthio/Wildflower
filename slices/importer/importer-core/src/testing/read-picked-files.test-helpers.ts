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

import type * as ImportPlan from '../domain/plan/import-plan.ts'
import { type BatchAsRead, fileSetRecordsOf } from '../domain/plan/planned-batch.ts'
import * as IncomingResource from '../domain/records/incoming-resource.ts'
import { formatRegistry } from '../formats/registry.ts'
import type { ReadRegistry } from '../planning/read-files/claim-picks.ts'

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
  har: { format: 'har', defaultSettings: null, ...claimsNothing },
  'lifelabs-pdf': {
    format: 'lifelabs-pdf',
    defaultSettings: formatRegistry['lifelabs-pdf'].defaultSettings,
    detect: (_bytes, name) => name.endsWith('.pdf'),
    decode: DecodeFunction.make({
      format: 'lifelabs-pdf',
      decodeFileSet: (pickedFiles, { timeZone }) =>
        Effect.as(beforeDecoding, {
          pickedFiles: Arr.map(pickedFiles, DecodedFileSet.unidentified),
          sectionedList: SectionedList.make([
            Section.make('records', [
              {
                fileSetScopedKey: 'patient',
                resource: patientKeyedBy(DateTime.zoneToString(timeZone)),
                sourceUrl: Option.none(),
              },
              {
                fileSetScopedKey: 'practitioner',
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
  dicom: {
    format: 'dicom',
    defaultSettings: formatRegistry.dicom.defaultSettings,
    ...claimsNothing,
  },
})

/** The fake registry, decoding at once. */
const registry = registryDecodingAfter(Effect.void)

/** The tests' one pick: a LifeLabs report. */
const REPORT_PICKS: readonly PickedFile.NamedBytes[] = [
  { fileName: 'report.pdf', bytes: new TextEncoder().encode('report') },
]

/** The identifier values of the Patients `batch`'s file sets hold. */
const patientsReadIn = (batch: Pick<BatchAsRead, 'fileSets'>): readonly string[] =>
  fileSetRecordsOf(batch).flatMap(({ resource }) =>
    resource.resourceType === 'Patient'
      ? (resource.identifier ?? []).map(({ value }) => value ?? '')
      : []
  )

/** The identifier values of the Patients `plan` holds. */
const patientsPlannedIn = (plan: ImportPlan.Type): readonly string[] =>
  plan.entries.flatMap(({ record }) => {
    const resource = IncomingResource.resourceOf(record)
    return resource.resourceType === 'Patient'
      ? (resource.identifier ?? []).map(({ value }) => value ?? '')
      : []
  })

export { patientsPlannedIn, patientsReadIn, registry, registryDecodingAfter, REPORT_PICKS }
