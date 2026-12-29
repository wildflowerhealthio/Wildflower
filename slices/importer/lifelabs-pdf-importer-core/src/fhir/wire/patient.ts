import { HealthCardIdentifier, type HealthCardProvince } from '@wildflowerhealthio/fhir-ca-infoway'
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { Effect, Option, type ParseResult, Schema } from 'effect'

import type * as Report from '../../models/report.ts'
import { LifeLabsIdentifierSystem } from '../../source-system.ts'
import { parsePrintedDate } from '../dates.ts'
import type { Wire } from './shared.ts'

/**
 * The identifier the report gives its patient, which keys it: the health card
 * number, decoded by `healthCardProvince`'s rule (Ontario's version code
 * apart, so a reissued card keys the same Patient), else the name and date of
 * birth as printed, `<name>, <date of birth>`, whitespace collapsed; fails with a `ParseError` when
 * the `HC #` is not that province's shape.
 *
 * @remarks
 * The printed `Patient ID` is no part of it. It is the `Lab No` without its
 * hyphen, a new one on every report, so keying by it makes one person a
 * Patient per report.
 */
const patientIdentifierOf = (
  patient: Report.Type['patient'],
  healthCardProvince: HealthCardProvince.Type
): Effect.Effect<HealthCardIdentifier.Type, ParseResult.ParseError> =>
  patient.healthCardNumber === ''
    ? Effect.succeed({
        system: LifeLabsIdentifierSystem.PatientNameBirthDate,
        value: `${patient.name.trim().replaceAll(/\s+/g, ' ')}, ${patient.dateOfBirth}`,
      })
    : Schema.decode(HealthCardIdentifier.FromPrinted(healthCardProvince))(patient.healthCardNumber)

/** The key of the report's patient: {@link patientIdentifierOf}'s system and value. */
const patientKeyOf = (
  patient: Report.Type['patient'],
  healthCardProvince: HealthCardProvince.Type
): Effect.Effect<IdentifierAndReference.QualifiedIdentifierEncoded, ParseResult.ParseError> =>
  Effect.map(patientIdentifierOf(patient, healthCardProvince), ({ system, value }) => ({
    system,
    value,
  }))

/** `FAMILY, GIVEN GIVEN` → a HumanName; any other shape becomes `text`. */
const humanNameWire = (printed: string): Wire => {
  const [family, given] = printed.split(',', 2).map((part) => part.trim())
  if (family !== undefined && given !== undefined && family.length > 0) {
    return { family, given: given.split(/\s+/).filter((part) => part.length > 0), text: printed }
  }
  return { text: printed }
}

const genderOf = (sex: string): string | undefined => {
  switch (sex.trim().toUpperCase()) {
    case 'F':
      return 'female'
    case 'M':
      return 'male'
    default:
      return undefined
  }
}

/**
 * The Patient `report`'s patient block describes; fails with a `ParseError`
 * when its `HC #` is not `healthCardProvince`'s shape.
 */
const patientWire = (
  report: Report.Type,
  healthCardProvince: HealthCardProvince.Type
): Effect.Effect<Wire, ParseResult.ParseError> =>
  Effect.gen(function* () {
    const { patient } = report
    const wire: Wire = {
      resourceType: 'Patient',
      identifier: [yield* patientIdentifierOf(patient, healthCardProvince)],
    }
    if (patient.name !== '') wire['name'] = [humanNameWire(patient.name)]
    const gender = genderOf(patient.sex)
    if (gender !== undefined) wire['gender'] = gender
    const birthDate = parsePrintedDate(patient.dateOfBirth)
    if (Option.isSome(birthDate)) wire['birthDate'] = birthDate.value
    if (patient.phone !== '') wire['telecom'] = [{ system: 'phone', value: patient.phone }]
    return wire
  })

export { patientKeyOf, patientWire }
