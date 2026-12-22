import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { RequestBody, SubmittedBundle } from '../index.ts'
import {
  bundleRequest,
  getRequest,
  identified,
  postRequest,
  putRequest,
  submittedEntryOf,
} from '../server.test-helpers.ts'

const patient = identified({ resourceType: 'Patient', id: 'p-1' })

describe('SubmittedBundle', () => {
  it.each(['batch', 'transaction'] as const)(
    'should read the entries of a %s as the requests they were made from',
    (type) => {
      const requests = [
        getRequest('Observation?patient=p-1'),
        putRequest(patient, Option.some('W/"3"')),
        postRequest(patient),
      ]

      const bundle = SubmittedBundle.ofRequest(
        bundleRequest(type, requests.map(submittedEntryOf))
      ).pipe(Option.getOrThrow)

      expect(bundle.type).toBe(type)
      expect(SubmittedBundle.entryRequestsOf(bundle)).toEqual(requests)
    }
  )

  it.each(['', '/', '?_format=json'])('should read a Bundle sent to the base as "%s"', (target) => {
    const request = { ...bundleRequest('batch', []), target }

    expect(SubmittedBundle.ofRequest(request)).toEqual(
      Option.some({ resourceType: 'Bundle', type: 'batch', entry: [] })
    )
  })

  it.each([
    {
      sent: 'a searchset',
      request: {
        ...bundleRequest('batch', []),
        body: Option.some(
          RequestBody.Json({ json: { resourceType: 'Bundle', type: 'searchset' } })
        ),
      },
    },
    { sent: 'a read', request: getRequest('Patient/p-1') },
    { sent: 'a create', request: postRequest(patient) },
    {
      sent: 'a Bundle sent to a type',
      request: { ...bundleRequest('batch', []), target: 'Bundle' },
    },
    { sent: 'a resource sent to the base', request: { ...postRequest(patient), target: '' } },
    {
      sent: 'the base with no body',
      request: { ...bundleRequest('batch', []), body: Option.none() },
    },
  ])('should read no Bundle from $sent', ({ request }) => {
    expect(SubmittedBundle.ofRequest(request)).toEqual(Option.none())
  })
})
