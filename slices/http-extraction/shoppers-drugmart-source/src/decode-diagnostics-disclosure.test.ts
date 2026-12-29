import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import { Extraction } from '@wildflowerhealthio/http-extraction-fundamentals'
import { makeExtractionInput } from '@wildflowerhealthio/http-extraction-fundamentals/test-helpers'
import { Array as Arr, Effect, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { customerUrlOf, prescriptionHistoryUrlOf, prescriptionStatusUrlOf } from './portal-url.ts'
import { shoppersDrugMartSource } from './source.ts'

/**
 * What the Shoppers source's answers may show: words written in code, the
 * status words the source knows, and the keys of fields its schemas read
 * as structs. Every value below is a one-word made-up name, in every field,
 * the copied ones too, so a word copied from any of them would be seen.
 */

const PERSONAL_VALUES = [
  'Okafor',
  'Quinnell',
  'Marchetti',
  'Bellweather',
  'Zorvanta',
  'Thistlewood',
  'Pemberton',
  'Ashgrove',
  'Zylofen',
  'Kestrel',
  'Harrowgate',
  'Wendeline',
  'Corvina',
  'Elmstead',
  'Fernhill',
  'Tuesday',
  'Brackwater',
] as const

const [
  familyName,
  givenName,
  statusType,
  fillStatus,
  drugName,
  prescriberName,
  storeName,
  storeId,
  din,
  dispenseId,
  prescriptionId,
  patientId,
  phone,
  addressLine,
  unreadValue,
  date,
  label,
] = PERSONAL_VALUES

const ACCOUNT_ID = 'Brackwater-account'

const prescriptionStatusBody = {
  id: prescriptionId,
  patientId,
  prescriptionNumber: 4242424,
  brandName: drugName,
  chemicalName: drugName,
  prescriberName,
  status: { type: statusType, label, portalLabel: label, labelDescription: label },
  din,
  direction: label,
  refillQuantity: 30,
  storeId,
  expiryDate: date,
  lastFillDate: '2026-03-01T00:00:00Z',
  nextFillDate: '2026-03-31T00:00:00Z',
  previousPrescription: 4242423,
  writtenBy: unreadValue,
  dispenses: [
    {
      dispenseId,
      status: fillStatus,
      quantityDispensed: 30,
      dispenseDate: date,
      note: unreadValue,
    },
    { dispenseId: 'second', status: 'COMPLETE', dispenseDate: '2026-03-01' },
  ],
}

const historyBody = {
  dispenses: [
    {
      prescriptionId,
      dispenseId,
      dispenseDate: date,
      brandName: drugName,
      chemicalName: drugName,
      quantityDispensed: 60,
      din: 'Zylofen-2',
      prescriberName,
      store: { id: storeId, storeName, phoneNumber: phone },
    },
    { prescriptionId, dispenseId: 'first', dispenseDate: '2026-01-31', din, quantityDispensed: 30 },
  ],
}

const customerBody = {
  customer: {
    email: `${familyName}@example.com`,
    phoneNumber: phone,
    firstName: givenName,
    patients: [
      {
        id: patientId,
        firstName: givenName,
        lastName: familyName,
        displayName: familyName,
        phoneNumber: phone,
        address: { line1: addressLine, city: addressLine, country: addressLine },
        nickname: givenName,
      },
    ],
  },
}

/** Every answer the source gives about the three responses: each body's, then the source's. */
const answersOfTheCapture = (): readonly DecodeDiagnosticQuestion.Answered[] => {
  const served = [
    [prescriptionStatusUrlOf(prescriptionId), prescriptionStatusBody],
    [prescriptionHistoryUrlOf(ACCOUNT_ID), historyBody],
    [customerUrlOf(ACCOUNT_ID), customerBody],
  ] as const
  const claimed = served.map(([url, body]) => {
    const request = makeExtractionInput({ url, body: JSON.stringify(body) })
    const { kind } = Option.getOrThrow(
      Extraction.routeTo(shoppersDrugMartSource.responseKinds, url, request.method)
    )
    const outcome = Effect.runSync(Extraction.parseWith(kind, request))
    return {
      bodyAnswers: Extraction.answerDecodeDiagnosticQuestions(kind, request),
      response: {
        url,
        method: request.method,
        resources: outcome._tag === 'resources' ? outcome.resources : [],
      },
    }
  })
  const responses = claimed.map(({ response }) => response)
  return [
    ...claimed.flatMap(({ bodyAnswers }) => bodyAnswers),
    ...shoppersDrugMartSource.questions.map((question) =>
      DecodeDiagnosticQuestion.ask(question, responses)
    ),
  ]
}

describe('the Shoppers source’s answers', () => {
  it('show no value from a body or a record, a copied word only from the words the source knows', () => {
    const answered = answersOfTheCapture()
    const words = answered.flatMap(({ answer }) => [...answer.keys()])

    // Anchored to presences: every response was read, the copied words counted as other.
    expect(Arr.dedupe(answered.map(({ id }) => id)).length).toBe(18)
    expect(words).toEqual(
      expect.arrayContaining([
        'other',
        'COMPLETE',
        'other beside neither',
        'yes',
        'no',
        'prescription-status.writtenBy',
        'prescription-status.dispenses[].note',
        'prescription-history.dispenses[].store.phoneNumber',
        'customers.customer.patients[].address.country',
      ])
    )
    expect(PERSONAL_VALUES.filter((value) => words.some((word) => word.includes(value)))).toEqual(
      []
    )
  })
})
