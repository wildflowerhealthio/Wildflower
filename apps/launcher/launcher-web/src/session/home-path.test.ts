import {
  decodeFhirBaseUrl,
  EMPTY_IN_PROCESS_BASE_URL,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { inProcessServerAt } from '@wildflowerhealthio/smart-app-react'
import { Option } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import { homePathFor } from './home-path.ts'
import { ServerKind } from './server-kind.ts'

describe('homePathFor', () => {
  test('lands a Wildflower server’s session on the apps home', () => {
    expect(homePathFor(ServerKind.Wildflower())).toBe('/home')
  })

  test('lands a plain SMART server’s session on its own home', () => {
    const plainSmart = ServerKind.PlainSmart({
      fhirBaseUrl: 'https://launcher.smarthealthit.org/v/r4/fhir',
      patient: undefined,
    })

    expect(homePathFor(plainSmart)).toBe('/fhir-home')
  })

  test('lands on that home on a server inside the page too', () => {
    const emptyServer = Option.getOrThrow(
      inProcessServerAt(decodeFhirBaseUrl(EMPTY_IN_PROCESS_BASE_URL.href))
    )

    expect(homePathFor(ServerKind.InProcess(emptyServer))).toBe('/fhir-home')
  })
})
