import { decodeFhirBaseUrl } from '@wildflowerhealthio/fhir-r4-react/smart'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { relativeReferenceOf } from './relative-reference.ts'

const ofThisServer = relativeReferenceOf(decodeFhirBaseUrl('https://fhir.example/r4'))

describe('relativeReferenceOf', () => {
  it('should read a relative reference, versioned or not, or one under the server’s own base, as the same resource', () => {
    const unversioned = Option.some({ resourceType: 'Device', id: 'abc', version: Option.none() })
    const atVersion2 = Option.some({ resourceType: 'Device', id: 'abc', version: Option.some('2') })
    expect(
      [
        'Device/abc',
        'Device/abc/_history/2',
        'https://fhir.example/r4/Device/abc',
        'https://fhir.example/r4/Device/abc/_history/2',
      ].map(ofThisServer)
    ).toEqual([unversioned, atVersion2, unversioned, atVersion2])
  })

  it('should refuse ids made only of dots, another server’s URL, and what is no reference to one resource', () => {
    expect(
      [
        'Device/.',
        'Device/..',
        'Device/...',
        'https://elsewhere.example/r4/Device/abc',
        'https://fhir.example/r4-admin/Device/abc',
        'urn:uuid:6f1c7a4e-1f2b-4c3d-8e9f-0a1b2c3d4e5f',
        '#the-rule',
        'Device/a/b',
        'device/abc',
        'Device/',
      ].map(ofThisServer)
    ).toEqual(Array.from({ length: 10 }, () => Option.none()))
  })
})
