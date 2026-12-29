/**
 * Captures of the Rexall portal the import tests pick: the prescriptions
 * page's searchset, each prescription a request and its dispense.
 *
 * @packageDocumentation
 */
import { emitHar, HarFromJson } from '@wildflowerhealthio/http-archive'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import {
  CarebookIdentifierSystem,
  type MedicationBundle,
  medicationListUrlOf,
} from '@wildflowerhealthio/rexall-be-well-source'
import { jsonBody, traceExchange } from '@wildflowerhealthio/web-trace-core/test-helpers'
import { Option, Schema } from 'effect'

/** One prescription as carebook serves it, by the ids it gives it. */
interface Prescription {
  /** Carebook's own id, which its request and its dispense share. */
  readonly id: string
  readonly patientUid: string
  readonly drug: string
  readonly externalId: string
  readonly authorizingId: string
}

type SearchsetBody = typeof MedicationBundle.Encoded

/** The searchset holding the request and the dispense of each of `prescriptions`. */
const searchsetOf = (prescriptions: readonly Prescription[]): SearchsetBody => ({
  resourceType: 'Bundle',
  type: 'searchset',
  entry: prescriptions.flatMap(({ id, patientUid, drug, externalId, authorizingId }) => {
    const medication = {
      id,
      identifier: [
        { system: CarebookIdentifierSystem.MedicationRequestExternalId, value: externalId },
        {
          system: CarebookIdentifierSystem.MedicationRequestExternalAuthorizingId,
          value: authorizingId,
        },
      ],
      medicationCodeableConcept: { text: drug },
      subject: { reference: `Patient/${patientUid}` },
    }
    return [
      {
        resource: {
          resourceType: 'MedicationRequest' as const,
          status: 'active' as const,
          intent: 'order' as const,
          ...medication,
        },
      },
      {
        resource: {
          resourceType: 'MedicationDispense' as const,
          status: 'completed' as const,
          ...medication,
        },
      },
    ]
  }),
})

/** A capture of the prescriptions page serving `prescriptions`. */
const searchsetHar = (prescriptions: readonly Prescription[]): PickedFile.NamedBytes => {
  const body = searchsetOf(prescriptions)
  const exchange = traceExchange({
    url: medicationListUrlOf({ profileUid: 'account', pharmacyLocationId: 'pharmacy-4821' }),
    body: {
      _tag: 'StoredBody',
      contentType: 'application/fhir+json',
      data: jsonBody(body),
      size: JSON.stringify(body).length,
      hash: 'RBNvo1WzZ4oRRq0W9+hknpT7T8If536DEMBg9hyq/4o=',
    },
  })
  return {
    fileName: 'rexall.har',
    bytes: new TextEncoder().encode(
      Schema.encodeSync(HarFromJson)(emitHar([exchange], { sessionId: 'rexall' }))
    ),
    lastModified: Option.none(),
  }
}

export { searchsetHar }
export type { Prescription }
