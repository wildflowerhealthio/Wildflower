import { Either } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { hasWhatTheLauncherNeeds, readServerSupport } from './index.ts'
import { runAgainstServer, SERVER_ORIGIN, type StubAnswer } from './test-server.test-helpers.ts'

const SMART_CONFIGURATION = {
  issuer: SERVER_ORIGIN,
  registration_endpoint: `${SERVER_ORIGIN}/authorization/register`,
}
const CAPABILITY_STATEMENT = {
  resourceType: 'CapabilityStatement',
  rest: [
    {
      mode: 'server',
      operation: [
        {
          name: 'export',
          definition: 'http://hl7.org/fhir/uv/bulkdata/OperationDefinition/export',
        },
        {
          name: 'set-context',
          definition: 'http://fhir.infoway-inforoute.ca/io/HALO/OperationDefinition/set-context',
        },
      ],
    },
  ],
}

/** A server advertising `smartConfiguration` and `capabilityStatement`. */
const advertising =
  (smartConfiguration: object, capabilityStatement: object) =>
  ({ url }: { readonly url: string }): StubAnswer => ({
    status: 200,
    body: url.endsWith('/.well-known/smart-configuration')
      ? smartConfiguration
      : capabilityStatement,
  })

describe('readServerSupport', () => {
  it('reads both advertisements at the FHIR base, and finds what the launcher needs', async () => {
    const { outcome, requests } = await runAgainstServer(
      readServerSupport,
      advertising(SMART_CONFIGURATION, CAPABILITY_STATEMENT)
    )
    expect(outcome).toEqual(
      Either.right({ advertisesRegistration: true, advertisesSetContext: true })
    )
    expect(requests.map(({ url }) => url).toSorted()).toEqual([
      `${SERVER_ORIGIN}/.well-known/smart-configuration`,
      `${SERVER_ORIGIN}/metadata`,
    ])
  })

  it('finds each missing advertisement missing', async () => {
    const { registration_endpoint: _registration, ...withoutRegistration } = SMART_CONFIGURATION
    const withoutSetContext = {
      ...CAPABILITY_STATEMENT,
      rest: [{ mode: 'server', operation: [{ name: 'export' }] }],
    }
    const outcomes = await Promise.all([
      runAgainstServer(readServerSupport, advertising(withoutRegistration, CAPABILITY_STATEMENT)),
      runAgainstServer(readServerSupport, advertising(SMART_CONFIGURATION, withoutSetContext)),
      runAgainstServer(
        readServerSupport,
        advertising(SMART_CONFIGURATION, { resourceType: 'CapabilityStatement' })
      ),
    ])
    expect(outcomes.map(({ outcome }) => Either.map(outcome, hasWhatTheLauncherNeeds))).toEqual([
      Either.right(false),
      Either.right(false),
      Either.right(false),
    ])
  })
})
