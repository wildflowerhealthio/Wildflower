/**
 * Who a grant's `patient/` scopes may reach: the `patientLimit` of a grant, and
 * of an approval, which only ever adds to its grant's. The scopes apply to
 * every patient in the limit alike. It bounds only `patient/` scopes; a
 * `user/` or `system/` scope is not confined to it.
 *
 * Mirrors `PatientLimit` in `authorization-server-rust`'s `domain/grant.rs`.
 *
 * Namespace module (`import { PatientLimit } from '@wildflowerhealthio/authorization-core/domain'`).
 */

import { Match, Schema } from 'effect'

/**
 * - `anyone`: every patient, those the server gains later included;
 * - `patients`: the patients with these FHIR `Patient` ids, and nobody else.
 *   With no ids it admits nobody.
 */
const PatientLimitSchema = Schema.Union(
  Schema.Struct({ kind: Schema.Literal('anyone') }),
  Schema.Struct({ kind: Schema.Literal('patients'), ids: Schema.Array(Schema.String) })
)

type PatientLimitType = typeof PatientLimitSchema.Type

/** The limit admitting every patient. */
const anyone: PatientLimitType = { kind: 'anyone' }

/** The limit admitting the patients `patientIds` and nobody else. */
const onlyPatients = (patientIds: readonly string[]): PatientLimitType => ({
  kind: 'patients',
  ids: patientIds,
})

/** The limit admitting nobody. */
const nobody: PatientLimitType = onlyPatients([])

/** The limit admitting `patientId` alone. */
const onlyPatient = (patientId: string): PatientLimitType => onlyPatients([patientId])

/** Whether `limit` admits the patient `patientId`. */
const admits = (limit: PatientLimitType, patientId: string): boolean =>
  Match.value(limit).pipe(
    Match.discriminatorsExhaustive('kind')({
      anyone: () => true,
      patients: ({ ids }) => ids.includes(patientId),
    })
  )

/** Whether `limit` admits somebody `other` does not. */
const admitsSomeoneOutside = (limit: PatientLimitType, other: PatientLimitType): boolean =>
  limit.kind === 'anyone'
    ? other.kind !== 'anyone'
    : limit.ids.some((patientId) => !admits(other, patientId))

/**
 * Whom `limit` admits that `other` does not, as a limit: the patients of
 * `limit` that `other` leaves out, or anyone when `limit` admits anyone and
 * `other` doesn't. It admits nobody exactly when
 * {@link admitsSomeoneOutside} is false.
 */
const admittedOutside = (limit: PatientLimitType, other: PatientLimitType): PatientLimitType => {
  if (limit.kind === 'anyone') return other.kind === 'anyone' ? nobody : anyone
  return onlyPatients(limit.ids.filter((patientId) => !admits(other, patientId)))
}

export {
  admits,
  admittedOutside,
  admitsSomeoneOutside,
  anyone,
  nobody,
  onlyPatient,
  onlyPatients,
  PatientLimitSchema as Schema,
  type PatientLimitType as Type,
}
