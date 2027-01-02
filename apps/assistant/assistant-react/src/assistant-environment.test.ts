import { Chat } from '@wildflowerhealthio/assistant-core-js'
import {
  EMPTY_IN_PROCESS_BASE_URL,
  IN_PROCESS_BASE_URL,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { STUB_FHIR_BASE } from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { Effect, Layer, Option } from 'effect'
import { afterEach, expect, it } from 'vite-plus/test'

import { browserEnvironmentFor } from './assistant-environment.ts'

afterEach(() => {
  window.sessionStorage.clear()
})

const CHAT = Chat.append(Chat.start('telehealth'), Chat.userEntryOf('Who is this?'))

it.each([
  { fhirBaseUrl: STUB_FHIR_BASE, keptInTheTab: 1 },
  { fhirBaseUrl: IN_PROCESS_BASE_URL.href, keptInTheTab: 0 },
  { fhirBaseUrl: EMPTY_IN_PROCESS_BASE_URL.href, keptInTheTab: 0 },
])(
  'should give a chat about $fhirBaseUrl back within the page, and leave $keptInTheTab in the tab for the next',
  ({ fhirBaseUrl, keptInTheTab }) => {
    const place: Chat.Place = { fhirBaseUrl, patient: { kind: 'all-patients' } }
    const run = <A, E>(effect: Effect.Effect<A, E, Chat.Store>): A =>
      Effect.runSync(
        effect.pipe(
          Effect.provide(Layer.provide(Chat.layer, browserEnvironmentFor(fhirBaseUrl).storage))
        )
      )

    run(Chat.write(place, CHAT))

    expect(run(Chat.read(place))).toEqual(Option.some(CHAT))
    expect(window.sessionStorage).toHaveLength(keptInTheTab)
  }
)
