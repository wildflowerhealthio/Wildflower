import { MedicationRequest } from '@wildflowerhealthio/fhir-r4/resources'
import { Effect, Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import { fetchMedicationRequestPage } from './medication-requests.ts'
import { BundleDecodeError } from './resource-page.ts'
import { smartRuntimeAnswering, STUB_FHIR_BASE } from './test-helpers.ts'

// A minimal, fully-specified MedicationRequest (mirrors the shell in the
// fhir-r4 resource test), encoded to valid FHIR wire so the fetch can decode
// it. The `{ malformed: true }` sibling is undecodable and must be dropped.
const sampleMedicationRequest: typeof MedicationRequest.Schema.Type = {
  resourceType: 'MedicationRequest',
  id: 'medreq-id',
  implicitRules: null,
  language: null,
  meta: null,
  contained: [],
  extension: [],
  modifierExtension: [],
  text: null,
  identifier: [],
  status: 'active',
  statusReason: null,
  intent: 'order',
  category: [],
  priority: null,
  doNotPerform: null,
  reportedBoolean: null,
  reportedReference: null,
  medicationCodeableConcept: null,
  medicationReference: null,
  subject: {
    id: null,
    extension: [],
    display: null,
    identifier: null,
    reference: null,
    type: null,
  },
  encounter: null,
  supportingInformation: [],
  authoredOn: null,
  requester: null,
  performer: null,
  performerType: null,
  recorder: null,
  reasonCode: [],
  reasonReference: [],
  instantiatesCanonical: [],
  instantiatesUri: [],
  basedOn: [],
  groupIdentifier: null,
  courseOfTherapyType: null,
  insurance: [],
  note: [],
  dosageInstruction: [],
  dispenseRequest: null,
  substitution: null,
  priorPrescription: null,
  detectedIssue: [],
  eventHistory: [],
}

const sampleWire: unknown = Schema.encodeSync(MedicationRequest.Schema)(sampleMedicationRequest)

/** Build a searchset Bundle wrapping `resources`, with an optional `next` link. */
const bundle = (resources: readonly unknown[], nextUrl?: string): unknown => ({
  resourceType: 'Bundle',
  type: 'searchset',
  entry: resources.map((resource) => ({ resource })),
  link: [
    { relation: 'self', url: 'https://fhir.example/MedicationRequest' },
    ...(nextUrl === undefined ? [] : [{ relation: 'next', url: nextUrl }]),
  ],
})

describe('fetchMedicationRequestPage', () => {
  test('scopes the first-page query to the patient, newest-authored first', async () => {
    const { runtime, urls } = smartRuntimeAnswering(bundle([]))

    await Effect.runPromise(
      fetchMedicationRequestPage({ patientId: 'pat/1' }).pipe(Effect.provide(runtime.runtimeLayer))
    )

    // The patientId is URL-encoded into the `patient=` search parameter, and the
    // page is sorted server-side so scroll paging can append without reordering.
    expect(urls).toEqual([
      `${STUB_FHIR_BASE}/MedicationRequest?patient=pat%2F1&_count=200&_sort=-authoredon`,
    ])
  })

  test('reads every MedicationRequest when no patient is in context (system launch)', async () => {
    const { runtime, urls } = smartRuntimeAnswering(bundle([]))

    await Effect.runPromise(
      fetchMedicationRequestPage({ patientId: null }).pipe(Effect.provide(runtime.runtimeLayer))
    )

    expect(urls).toEqual([`${STUB_FHIR_BASE}/MedicationRequest?_count=200&_sort=-authoredon`])
  })

  test('requests a later page by its cursor URL verbatim', async () => {
    const { runtime, urls } = smartRuntimeAnswering(bundle([]))
    const pageUrl = 'https://fhir.example/MedicationRequest?_getpages=abc&_getpagesoffset=20'

    await Effect.runPromise(
      fetchMedicationRequestPage({ pageUrl }).pipe(Effect.provide(runtime.runtimeLayer))
    )

    // The server's own `next` link is used as-is — no re-derivation of scope/sort.
    expect(urls).toEqual([pageUrl])
  })

  test('decodes returned resources and drops undecodable entries', async () => {
    const { runtime } = smartRuntimeAnswering(bundle([sampleWire, { malformed: true }]))

    const page = await Effect.runPromise(
      fetchMedicationRequestPage({ patientId: null }).pipe(Effect.provide(runtime.runtimeLayer))
    )

    expect(page.items).toHaveLength(1)
    expect(page.items[0]?.id).toBe('medreq-id')
    expect(page.droppedEntryCount).toBe(1)
  })

  test('drops an entry without an id, counting it', async () => {
    const withForbiddenId = Schema.encodeSync(MedicationRequest.Schema)({
      ...sampleMedicationRequest,
      id: null,
    })
    const { runtime } = smartRuntimeAnswering(bundle([sampleWire, withForbiddenId]))

    const page = await Effect.runPromise(
      fetchMedicationRequestPage({ patientId: null }).pipe(Effect.provide(runtime.runtimeLayer))
    )

    expect(page.items.map((request) => request.id)).toEqual(['medreq-id'])
    expect(page.droppedEntryCount).toBe(1)
  })

  test('reports the next-page cursor from the bundle `next` link', async () => {
    const nextUrl = 'https://fhir.example/MedicationRequest?_getpages=abc&_getpagesoffset=20'
    const { runtime } = smartRuntimeAnswering(bundle([sampleWire], nextUrl))

    const page = await Effect.runPromise(
      fetchMedicationRequestPage({ patientId: null }).pipe(Effect.provide(runtime.runtimeLayer))
    )

    expect(page.nextPageUrl).toBe(nextUrl)
  })

  test('reports no cursor on the last page (no `next` link)', async () => {
    const { runtime } = smartRuntimeAnswering(bundle([sampleWire]))

    const page = await Effect.runPromise(
      fetchMedicationRequestPage({ patientId: null }).pipe(Effect.provide(runtime.runtimeLayer))
    )

    expect(page.nextPageUrl).toBeNull()
  })

  test('fails with BundleDecodeError when the response is not a bundle', async () => {
    const { runtime } = smartRuntimeAnswering('not a bundle')

    const exit = await Effect.runPromiseExit(
      fetchMedicationRequestPage({ patientId: null }).pipe(Effect.provide(runtime.runtimeLayer))
    )

    expect(exit._tag).toBe('Failure')
    if (exit._tag === 'Failure') {
      const error = exit.cause._tag === 'Fail' ? exit.cause.error : undefined
      expect(error).toBeInstanceOf(BundleDecodeError)
    }
  })
})
