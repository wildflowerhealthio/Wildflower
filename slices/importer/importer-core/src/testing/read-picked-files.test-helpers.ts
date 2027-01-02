import { IdentifierAndReference, withForbiddenId } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  FhirResourceSchema,
  type FhirResourceWithoutId,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  DecodeFunction,
  FileImporter,
  type PickedFile,
  Section,
  SectionedList,
  DecodedResource,
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, DateTime, Effect, Either, Option, Schema } from 'effect'

import type * as ImportPlan from '../domain/plan/import-plan.ts'
import { type BatchAsRead, fileSetRecordsOf } from '../domain/plan/planned-batch.ts'
import * as IncomingResource from '../domain/records/incoming-resource.ts'
import { formatRegistry, type FormatKind } from '../formats/registry.ts'
import type { ReadRegistry } from '../planning/read-files/claim-picks.ts'
import { SOURCE } from './import-plan.test-helpers.ts'

/**
 * Fake registries for the tests of reading and planning a batch: one built
 * from what each test says of the formats it picks, every other format
 * claiming nothing, and the one the planning tests share, in which a
 * LifeLabs report reads one Patient, keyed by the report's time zone, so a
 * setting changes the record read, and one Practitioner no setting changes.
 */

/** The source-file constants of the fake format `kind`: the registered format's own, so a planned source file is known for one (`isSourceFileOf`). */
const sourceFileFormatOf = (kind: FormatKind): PickedFile.FormatValue =>
  formatRegistry[kind].sourceFileFormat

/** Claims nothing: a format a test does not pick. */
const claimsNothingOf = (
  kind: FormatKind
): {
  readonly detect: () => boolean
  readonly decode: () => Effect.Effect<never>
  readonly sourceFileFormat: PickedFile.FormatValue
} => ({
  detect: () => false,
  decode: () => Effect.die('never claimed'),
  sourceFileFormat: sourceFileFormatOf(kind),
})

/** What a test says of the formats it picks: each one's fields over a format that claims nothing. */
type FakeFormats = { readonly [K in FormatKind]?: Partial<ReadRegistry<never>[K]> }

/**
 * A fake registry of `formats`: each format under its real default
 * settings and source-file constants ({@link sourceFileFormatOf}),
 * claiming nothing but where `formats` says otherwise.
 */
const fakeRegistryOf = (formats: FakeFormats): ReadRegistry<never> => ({
  har: { format: 'har', defaultSettings: null, ...claimsNothingOf('har'), ...formats.har },
  'lifelabs-pdf': {
    format: 'lifelabs-pdf',
    defaultSettings: formatRegistry['lifelabs-pdf'].defaultSettings,
    ...claimsNothingOf('lifelabs-pdf'),
    ...formats['lifelabs-pdf'],
  },
  dicom: {
    format: 'dicom',
    defaultSettings: formatRegistry.dicom.defaultSettings,
    ...claimsNothingOf('dicom'),
    ...formats.dicom,
  },
})

/**
 * A `linkToSourceFiles` that fails a set holding a file named `lost.har`,
 * as a record naming a file its set lacks, and links nothing otherwise.
 */
const linkFailingOnLostHar: ReadRegistry<never>['har']['linkToSourceFiles'] = (
  resource,
  sourceFiles
) =>
  sourceFiles.some(({ pickedFile }) => pickedFile.fileName === 'lost.har')
    ? Effect.fail(
        new FileImporter.SourceFileNotFound({
          identifier: Schema.decodeUnknownSync(IdentifierAndReference.IdentifierSchema)({
            system: SOURCE,
            value: 'missing-file',
          }),
        })
      )
    : Effect.succeed(resource)

/** A Patient keyed by `value`. */
const patientKeyedBy = (value: string): FhirResourceWithoutId =>
  Either.getOrThrow(
    Schema.decodeUnknownEither(withForbiddenId(FhirResourceSchema))({
      resourceType: 'Patient',
      identifier: [{ system: SOURCE, value }],
    })
  )

/** A Practitioner keyed by `value`: a record no setting changes. */
const practitionerKeyedBy = (value: string): FhirResourceWithoutId =>
  Either.getOrThrow(
    Schema.decodeUnknownEither(withForbiddenId(FhirResourceSchema))({
      resourceType: 'Practitioner',
      identifier: [{ system: SOURCE, value }],
    })
  )

/**
 * The planning tests' fake registry, whose LifeLabs decode first runs
 * `beforeDecoding`: a wait on the test clock, a failure or a defect.
 */
const registryDecodingAfter = (beforeDecoding: Effect.Effect<void>): ReadRegistry<never> =>
  fakeRegistryOf({
    'lifelabs-pdf': {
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
                  sourceRecordId: DecodedResource.firstIdentifierOf(
                    patientKeyedBy(DateTime.zoneToString(timeZone))
                  ),
                },
                {
                  fileSetScopedKey: 'practitioner',
                  resource: practitionerKeyedBy('dr-1'),
                  sourceUrl: Option.none(),
                  sourceRecordId: DecodedResource.firstIdentifierOf(practitionerKeyedBy('dr-1')),
                },
              ]),
            ]),
            notes: [],
            asOfTimes: [],
            answeredDecodeDiagnosticQuestions: [],
          }),
      }),
    },
  })

/** The planning tests' fake registry, decoding at once. */
const registry = registryDecodingAfter(Effect.void)

/**
 * A registry in which a LifeLabs report reads a Patient, keyed, and a
 * Binary, which has no identifier, so its provisional id is minted.
 */
const registryReadingABinary: ReadRegistry<never> = fakeRegistryOf({
  'lifelabs-pdf': {
    detect: (_bytes, name) => name.endsWith('.pdf'),
    decode: DecodeFunction.make({
      format: 'lifelabs-pdf',
      decodeFileSet: (pickedFiles) =>
        Effect.succeed({
          pickedFiles: Arr.map(pickedFiles, DecodedFileSet.unidentified),
          sectionedList: SectionedList.make([
            Section.make('records', [
              {
                fileSetScopedKey: 'patient',
                resource: patientKeyedBy('tyra'),
                sourceUrl: Option.none(),
                sourceRecordId: DecodedResource.firstIdentifierOf(patientKeyedBy('tyra')),
              },
              {
                fileSetScopedKey: 'binary',
                resource: Schema.decodeUnknownSync(withForbiddenId(FhirResourceSchema))({
                  resourceType: 'Binary',
                  contentType: 'text/plain',
                  data: 'aGk=',
                }),
                sourceUrl: Option.none(),
                sourceRecordId: Option.none(),
              },
            ]),
          ]),
          notes: [],
          asOfTimes: [],
          answeredDecodeDiagnosticQuestions: [],
        }),
    }),
  },
})

/** The tests' one pick: a LifeLabs report. */
const REPORT_PICKS: readonly PickedFile.NamedBytes[] = [
  {
    fileName: 'report.pdf',
    bytes: new TextEncoder().encode('report'),
    lastModified: Option.none(),
  },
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

export {
  fakeRegistryOf,
  linkFailingOnLostHar,
  patientKeyedBy,
  patientsPlannedIn,
  patientsReadIn,
  registry,
  registryDecodingAfter,
  registryReadingABinary,
  REPORT_PICKS,
  sourceFileFormatOf,
}
