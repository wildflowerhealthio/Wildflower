/**
 * Captures of the Shoppers portal the import tests pick: two people's, whose
 * prescriptions carry one number.
 *
 * @packageDocumentation
 */
import { emitHar, HarFromJson } from '@wildflowerhealthio/http-archive'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import {
  type CustomerPayload,
  customerUrlOf,
  type HistoryPayload,
  prescriptionHistoryUrlOf,
  prescriptionStatusUrlOf,
  type SourcePrescription,
} from '@wildflowerhealthio/shoppers-drugmart-source'
import { jsonBody, traceExchange } from '@wildflowerhealthio/web-trace-core/test-helpers'
import { Option, Schema } from 'effect'

/** The number Ada's and Grace's prescriptions both carry. */
const SHARED_NUMBER = 9_534_360

type StatusBody = typeof SourcePrescription.Encoded
type HistoryFill = NonNullable<(typeof HistoryPayload.Encoded)['dispenses']>[number]

/**
 * A person, and their one prescription, under {@link SHARED_NUMBER} and
 * filled once in each feed. A `null` prescription is one whose status
 * response was not captured.
 */
interface Household {
  readonly patientId: string
  readonly firstName: string
  readonly prescription: StatusBody | null
  readonly historyFills: readonly HistoryFill[]
  /** Whether the customers response has the people under `customer`, or at its top level: the portal sends either. */
  readonly listsPeopleUnderCustomer: boolean
}

const householdOf = (
  firstName: string,
  brandName: string,
  listsPeopleUnderCustomer: boolean
): Household => ({
  listsPeopleUnderCustomer,
  patientId: `${firstName}-patient`,
  firstName,
  prescription: {
    id: `${firstName}-rx`,
    patientId: `${firstName}-patient`,
    prescriptionNumber: SHARED_NUMBER,
    brandName,
    dispenses: [{ dispenseId: `${firstName}-latest-fill`, status: 'COMPLETE' }],
  },
  historyFills: [
    {
      dispenseId: `${firstName}-first-fill`,
      prescriptionId: `${firstName}-rx`,
      prescriptionNumber: SHARED_NUMBER,
      brandName,
    },
  ],
})

const ADA = householdOf('Ada', 'Amoxil', true)
const GRACE = householdOf('Grace', 'Lipitor', false)

/** A capture of `household`'s portal session: the customers, status (when it has one) and history bodies. */
const captureOf = ({
  patientId,
  firstName,
  prescription,
  historyFills,
  listsPeopleUnderCustomer,
}: Household): PickedFile.NamedBytes => {
  const patients = [{ id: patientId, firstName }]
  const customers: typeof CustomerPayload.Encoded = listsPeopleUnderCustomer
    ? { customer: { patients } }
    : { patients }
  const history: typeof HistoryPayload.Encoded = { dispenses: historyFills }
  const exchanges = [
    { url: customerUrlOf(`${firstName}-account`), body: customers },
    ...(prescription === null
      ? []
      : [{ url: prescriptionStatusUrlOf(prescription.id), body: prescription }]),
    { url: prescriptionHistoryUrlOf(`${firstName}-account`), body: history },
  ].map(({ url, body }, index) =>
    traceExchange({
      requestId: `req-${index}`,
      url,
      body: {
        _tag: 'StoredBody',
        contentType: 'application/json',
        data: jsonBody(body),
        size: JSON.stringify(body).length,
        hash: 'RBNvo1WzZ4oRRq0W9+hknpT7T8If536DEMBg9hyq/4o=',
      },
    })
  )
  return {
    fileName: `${firstName}.har`,
    bytes: new TextEncoder().encode(
      Schema.encodeSync(HarFromJson)(emitHar(exchanges, { sessionId: firstName }))
    ),
    lastModified: Option.none(),
  }
}

export { ADA, captureOf, GRACE, SHARED_NUMBER }
export type { Household }
