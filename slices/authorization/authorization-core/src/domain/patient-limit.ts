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

/** The limit admitting nobody. */
const nobody: PatientLimitType = { kind: 'patients', ids: [] }

/** The limit admitting `patientId` alone. */
const onlyPatient = (patientId: string): PatientLimitType => ({
  kind: 'patients',
  ids: [patientId],
})

/** Whether `limit` admits the patient `patientId`. */
const admits = (limit: PatientLimitType, patientId: string): boolean =>
  Match.value(limit).pipe(
    Match.discriminatorsExhaustive('kind')({
      anyone: () => true,
      patients: ({ ids }) => ids.includes(patientId),
    })
  )

export { admits, nobody, onlyPatient, PatientLimitSchema as Schema, type PatientLimitType as Type }
