import { HealthCardIdentifier, type HealthCardProvince } from '@wildflowerhealthio/fhir-ca-infoway'
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { Effect, Option, type ParseResult, Schema } from 'effect'

import type * as Report from '../../models/report.ts'
import { parsePrintedDate } from '../dates.ts'
import type { Wire } from './shared.ts'

/**
 * The identifier the report gives its patient, which keys it: the health card
 * number, decoded by `healthCardProvince`'s rule (Ontario's version code
 * apart, so a reissued card keys the same Patient); `None` when it prints
 * none. Fails with a `ParseError` when the `HC #` is not that province's
 * shape.
 *
 * @remarks
 * The printed `Patient ID` is no part of it. It is the `Lab No` without its
 * hyphen, a new one on every report, so keying by it makes one person a
 * Patient per report.
 *
 * A patient with no health card number has no identifier, whatever name and
 * birth date are printed: matching takes a shared identifier as certain, so
 * one minted from them would link a namesake born the same day with nobody
 * asked. Matched by name and birth date instead, the namesake is at most a
 * probable match, and the reviewer is asked.
 */
const patientIdentifierOf = (
  patient: Report.Type['patient'],
  healthCardProvince: HealthCardProvince.Type
): Effect.Effect<Option.Option<HealthCardIdentifier.Type>, ParseResult.ParseError> =>
  patient.healthCardNumber === ''
    ? Effect.succeedNone
    : Effect.asSome(
        Schema.decode(HealthCardIdentifier.FromPrinted(healthCardProvince))(
          patient.healthCardNumber
        )
      )

/** The key of the report's patient: {@link patientIdentifierOf}'s system and value; `None` when it has none. */
const patientKeyOf = (
  patient: Report.Type['patient'],
  healthCardProvince: HealthCardProvince.Type
): Effect.Effect<
  Option.Option<IdentifierAndReference.QualifiedIdentifierEncoded>,
  ParseResult.ParseError
> =>
  Effect.map(
    patientIdentifierOf(patient, healthCardProvince),
    Option.map(({ system, value }) => ({ system, value }))
  )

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
      identifier: Option.toArray(yield* patientIdentifierOf(patient, healthCardProvince)),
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
