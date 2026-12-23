import { Option, Record } from 'effect'

import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type { MedicationDispense, MedicationRequest } from '@wildflowerhealthio/fhir-r4/resources'

import { CarebookIdentifierSystem } from '../carebook.ts'

/**
 * What a reader is told each of carebook's external ids is, by the system
 * carebook writes it in.
 */
const EXTERNAL_ID_LABELS: Record.ReadonlyRecord<string, string> = {
  [CarebookIdentifierSystem.MedicationRequestExternalId]: 'External id',
  [CarebookIdentifierSystem.MedicationRequestExternalAuthorizingId]: 'External authorizing id',
}

/** `identifier` with no `system`, and a label in its place, when it is an external id; any other as it is. */
const labelledIfExternalId = (
  identifier: IdentifierAndReference.IdentifierType
): IdentifierAndReference.IdentifierType =>
  Option.fromNullable(identifier.system).pipe(
    Option.flatMap(({ href }) => Record.get(EXTERNAL_ID_LABELS, href)),
    Option.map((text) => ({
      ...identifier,
      system: null,
      type: identifier.type ?? { id: null, extension: [], coding: [], text },
    })),
    Option.getOrElse(() => identifier)
  )

/**
 * Carebook's external ids kept for a reader and never matched on: each is
 * labelled (`type.text`) and loses its `system`.
 *
 * @remarks
 * The import plan takes two records of a type that share a `system` and
 * `value` for one, with nobody asked. The external authorizing id is the
 * authorizing prescription's, so one person's original and its refill can
 * share it, and nothing says the external id is unique across people or stores. An
 * identifier with no `system` is never matched on
 * (`IdentifierAndReference.isQualifiedIdentifier`), which leaves carebook's
 * own id, the record's key, to decide.
 */
const labelExternalIds: <TMedication extends MedicationRequest.Type | MedicationDispense.Type>(
  medication: TMedication
) => TMedication = (medication) => ({
  ...medication,
  identifier: medication.identifier.map(labelledIfExternalId),
})

export { labelExternalIds }
