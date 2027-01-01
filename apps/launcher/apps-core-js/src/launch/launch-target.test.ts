import { describe, expect, it } from 'vite-plus/test'

import { makeLaunchTarget } from '../index.ts'

const FHIR_BASE = 'https://ruth.wildflower.example'

describe('makeLaunchTarget', () => {
  it('adds iss and launch to a launch page with no query', () => {
    expect(
      makeLaunchTarget({
        launchPage: 'https://medications.wildflowerhealth.io/',
        fhirBaseUrl: FHIR_BASE,
        launchId: 'a1b2',
      })
    ).toBe(
      'https://medications.wildflowerhealth.io/?iss=https%3A%2F%2Fruth.wildflower.example&launch=a1b2'
    )
  })

  it('keeps the query a launch page already has, as written, before its fragment', () => {
    expect(
      makeLaunchTarget({
        launchPage: 'https://app.example/launch.html?mode=a%20b&x=1#start',
        fhirBaseUrl: FHIR_BASE,
        launchId: 'l&1',
      })
    ).toBe(
      'https://app.example/launch.html?mode=a%20b&x=1&iss=https%3A%2F%2Fruth.wildflower.example&launch=l%261#start'
    )
  })
})
