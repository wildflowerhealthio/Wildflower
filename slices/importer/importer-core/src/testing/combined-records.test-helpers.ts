import type { FhirResource, FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Either, Option } from 'effect'

import * as ImportPlan from '../domain/plan/import-plan.ts'
import type * as PlanEntry from '../domain/plan/plan-entry.ts'
import type * as FileSetRecord from '../domain/records/file-set-record.ts'
import * as RecordKeyed from '../domain/records/record-keyed.ts'
import { combineIncomingRecords } from '../review/combine-incoming-records.ts'
import * as ImportWrite from '../review/resolve/import-write.ts'
import * as PlanResolution from '../review/resolve/plan-resolution.ts'
import {
  detached,
  fileSetRecordOf,
  observationWire,
  OTHER_SOURCE,
  SOURCE,
  stored,
  tyraWire,
} from './import-plan.test-helpers.ts'
import { planOf, resolutionOf, resolvedOf } from './resolve-plan.test-helpers.ts'

/**
 * Builders for the tests of one incoming record combined with another: three
 * files' Patients of one Tyra, each under its own identifier, a result of
 * hers named by each of two of them, and a plan with one combined with
 * another, beside what a plan writes and labels.
 */

/** The phone number the pharmacy's Tyra states. */
const PHONE = [{ system: 'phone', value: '555-0100' }]

/** Tyra from the lab, keyed by `lab-tyra`, who states her gender. */
const fromLab: FileSetRecord.Type = fileSetRecordOf(
  detached(tyraWire('lab-tyra', { gender: 'female' })),
  'tyra',
  'lifelabs.pdf'
)

/** Tyra from the pharmacy, keyed by `rx-tyra` in another system, with a phone number and no gender. */
const fromPharmacy: FileSetRecord.Type = fileSetRecordOf(
  detached(tyraWire('rx-tyra', { telecom: PHONE }, OTHER_SOURCE)),
  'tyra',
  'rexall.har'
)

/** Tyra from a clinic, keyed by `clinic-tyra`, who states her marital status. */
const fromClinic: FileSetRecord.Type = fileSetRecordOf(
  detached(tyraWire('clinic-tyra', { maritalStatus: { text: 'Married' } })),
  'tyra',
  'clinic.har'
)

/** An Observation keyed by `name`, of the Patient keyed by `value` in `system`. */
const resultOf = (name: string, system: string, value: string): FileSetRecord.Type =>
  fileSetRecordOf(
    detached({
      ...observationWire,
      identifier: [{ system: SOURCE, value: name }],
      subject: { type: 'Patient', identifier: { system, value } },
    }),
    name,
    `${name}.har`
  )

/** A result of the lab's Tyra, naming her by her identifier. */
const labResult: FileSetRecord.Type = resultOf('lab-result', SOURCE, 'lab-tyra')

/** A result of the pharmacy's Tyra, naming her by her identifier. */
const pharmacyResult: FileSetRecord.Type = resultOf('pharmacy-result', OTHER_SOURCE, 'rx-tyra')

/** Tyra as the server stores her, keyed by `stored-tyra`, under `p-1`. */
const storedTyra = stored({ ...tyraWire('stored-tyra'), id: 'p-1' })

/** The entry of `fileSetRecord`'s record in `plan`. */
const entryIn = (plan: ImportPlan.Type, fileSetRecord: FileSetRecord.Type): PlanEntry.Type =>
  Option.getOrThrow(ImportPlan.get(plan, RecordKeyed.keyOf(fileSetRecord)))

/**
 * `plan` with the record of `otherConstituent` combined with that of `terminal`, which
 * the test expects it can be (`combineIncomingRecords`), that one edited to
 * `editOfTerminal` when given.
 */
const withCombination = (
  plan: ImportPlan.Type,
  otherConstituent: FileSetRecord.Type,
  terminal: FileSetRecord.Type,
  editOfTerminal: Option.Option<FhirResource> = Option.none()
): ImportPlan.Type =>
  Either.getOrThrow(
    combineIncomingRecords(plan, {
      otherConstituents: [RecordKeyed.keyOf(otherConstituent)],
      terminal: RecordKeyed.keyOf(terminal),
      editOfTerminal,
    })
  )

/** The pharmacy's Tyra combined with the lab's, each with a result of hers, on an empty server. */
const pharmacyIntoLab = (): ImportPlan.Type =>
  withCombination(planOf([fromLab, fromPharmacy, labResult, pharmacyResult]), fromPharmacy, fromLab)

/** The label of each of `fileSetRecords`' records in `plan` once resolved. */
const labelsOf = (
  plan: ImportPlan.Type,
  fileSetRecords: readonly FileSetRecord.Type[]
): readonly PlanResolution.Label[] => {
  const resolution = resolutionOf(plan)
  return fileSetRecords.map((fileSetRecord) =>
    PlanResolution.labelOf(resolvedOf(resolution, fileSetRecord))
  )
}

/** The resources `plan` writes; none while it is blocked. */
const writtenBy = (plan: ImportPlan.Type): readonly FhirResourceWithId[] =>
  ImportWrite.match(ImportWrite.of(resolutionOf(plan)), {
    Ready: ({ resources }) => resources,
    Blocked: () => [],
  })

/** A Patient as written. */
type WrittenPatient = Extract<FhirResourceWithId, { readonly resourceType: 'Patient' }>

/** The Patients `plan` writes; none while it is blocked. */
const patientsWrittenBy = (plan: ImportPlan.Type): readonly WrittenPatient[] =>
  writtenBy(plan).flatMap((resource) => (resource.resourceType === 'Patient' ? [resource] : []))

export {
  entryIn,
  fromClinic,
  fromLab,
  fromPharmacy,
  labelsOf,
  labResult,
  patientsWrittenBy,
  pharmacyIntoLab,
  pharmacyResult,
  PHONE,
  resultOf,
  storedTyra,
  withCombination,
  writtenBy,
}
