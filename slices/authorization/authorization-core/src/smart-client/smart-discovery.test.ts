import { readFileSync } from 'node:fs'

import type { HttpClient } from '@effect/platform'

import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Effect, Either, FastCheck as fc, Layer, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { PageSecurity } from './sign-in-services.ts'
import { jsonResponse, stubTransport, type StubAnswer } from './sign-in.test-helpers.ts'
import {
  discoverSmartServer,
  DiscoveryFailed,
  endpointUrlFrom,
  fetchSmartConfiguration,
  insecureTargetReason,
  PlainSmartServer,
  ResponseIssuerAllowed,
  ResponseIssuerRequired,
  ResponseIssuerUnbound,
  SMART_CONFIGURATION_PATH,
  SmartConfigurationFetch,
  smartConfigurationUrl,
  discoveredSmartServerFrom,
  usableEndpointUrl,
  WILDFLOWER_SERVER_CAPABILITY,
  WildflowerServer,
} from './smart-discovery.ts'

/**
 * A discovery document shaped like the one `fhir-r4-rust`'s
 * `build_smart_configuration` serves, trimmed to the fields this client reads.
 */
const wildflowerDiscoveryDocument = (origin: string): Record<string, unknown> => ({
  issuer: origin,
  jwks_uri: `${origin}/.well-known/jwks.json`,
  authorization_endpoint: `${origin}/oauth/authorize`,
  token_endpoint: `${origin}/oauth/token`,
  management_endpoint: `https://authorization.wildflowerhealth.io/?iss=${encodeURIComponent(origin)}`,
  wildflower_authorization_api: `${origin}/authorization/`,
  grant_types_supported: ['authorization_code', 'refresh_token'],
  response_types_supported: ['code'],
  code_challenge_methods_supported: ['S256'],
  authorization_response_iss_parameter_supported: true,
  capabilities: ['launch-ehr', 'client-public', WILDFLOWER_SERVER_CAPABILITY],
})

/**
 * A plain SMART server's discovery document: the same, without the Wildflower
 * capability, management page or authorization API, and with no word on
 * whether its authorization responses name it.
 */
const plainSmartDiscoveryDocument = (origin: string): Record<string, unknown> => {
  const {
    management_endpoint: _management,
    wildflower_authorization_api: _api,
    authorization_response_iss_parameter_supported: _responseIssuer,
    ...document
  } = wildflowerDiscoveryDocument(origin)
  return { ...document, capabilities: ['launch-ehr', 'client-public'] }
}

const onSecurePage = { pageIsSecure: true }

describe('smartConfigurationUrl', () => {
  it('appends the SMART well-known path to the canonical FHIR base', () => {
    // Act / Assert
    expect(smartConfigurationUrl('https://salk.wildflowerhealth.io')).toBe(
      'https://salk.wildflowerhealth.io/.well-known/smart-configuration'
    )
    expect(smartConfigurationUrl('https://launch.smarthealthit.org/v/r4/fhir')).toBe(
      `https://launch.smarthealthit.org/v/r4/fhir${SMART_CONFIGURATION_PATH}`
    )
  })
})

describe('usableEndpointUrl', () => {
  it('accepts an absolute https endpoint', () => {
    // Act / Assert
    expect(usableEndpointUrl('https://example.test/oauth/authorize', onSecurePage)).toBe(
      'https://example.test/oauth/authorize'
    )
  })

  it('accepts a loopback http endpoint even from the published https page', () => {
    // A desktop host serves its API on loopback, which browsers treat as
    // potentially trustworthy — the same exception the client's own requests
    // rely on.
    expect(usableEndpointUrl('http://127.0.0.1:8080/oauth/token', onSecurePage)).toBe(
      'http://127.0.0.1:8080/oauth/token'
    )
    expect(usableEndpointUrl('http://localhost:8080/oauth/token', onSecurePage)).toBe(
      'http://localhost:8080/oauth/token'
    )
  })

  it('rejects a plain-http endpoint on a remote host while the page is secure', () => {
    fc.assert(
      fc.property(fc.domain(), (host) => {
        // Act
        const result = usableEndpointUrl(`http://${host}/oauth/token`, onSecurePage)

        // Assert
        expect(result).toBeUndefined()
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('accepts the same plain-http endpoint when the client itself is not secure', () => {
    // Act / Assert
    expect(usableEndpointUrl('http://server.test/oauth/token', { pageIsSecure: false })).toBe(
      'http://server.test/oauth/token'
    )
  })

  it('rejects anything that is not an absolute http(s) URL', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(
          'javascript:alert(1)',
          'data:text/html,x',
          '//example.test/oauth/token',
          '/oauth/token',
          'example.test/oauth/token',
          'ftp://example.test/token',
          'wss://example.test/token',
          '',
          '   '
        ),
        (candidate) => {
          // Act / Assert
          expect(usableEndpointUrl(candidate, onSecurePage)).toBeUndefined()
        }
      ),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  it('rejects an endpoint carrying credentials or a fragment', () => {
    // Credentials would ride into the address bar on redirect; a fragment would
    // strand the query parameters the authorize URL appends.
    expect(
      usableEndpointUrl('https://user:pw@example.test/authorize', onSecurePage)
    ).toBeUndefined()
    expect(usableEndpointUrl('https://example.test/authorize#here', onSecurePage)).toBeUndefined()
  })
})

describe('endpointUrlFrom', () => {
  it('is the URL itself for an endpoint usableEndpointUrl accepts', () => {
    // Act / Assert
    expect(endpointUrlFrom('https://example.test/oauth/authorize', onSecurePage)).toStrictEqual(
      Either.right('https://example.test/oauth/authorize')
    )
  })

  it.each([
    { candidate: 'not a url', reason: 'It is not an absolute URL.' },
    {
      candidate: 'javascript:alert(1)',
      reason: 'It is a javascript: URL, not an http or https one.',
    },
    {
      candidate: 'https://user:pw@example.test/authorize',
      reason: 'It carries a user name or password.',
    },
    {
      candidate: 'https://example.test/authorize#here',
      reason: 'It carries a fragment (#…), which would strand the parameters sign-in adds.',
    },
    {
      candidate: 'http://example.test/authorize',
      reason: 'It is plain http to a host off this computer, and this page is served over https.',
    },
  ])('names why $candidate is not usable', ({ candidate, reason }) => {
    // Act
    const result = endpointUrlFrom(candidate, onSecurePage)

    // Assert
    expect(Either.getLeft(result).pipe(Option.map((unusable) => unusable.reason))).toStrictEqual(
      Option.some(reason)
    )
  })
})

describe('discoveredSmartServerFrom', () => {
  it('should read a Wildflower server and both its endpoints out of its discovery document', () => {
    // Arrange
    const document = wildflowerDiscoveryDocument('https://salk.wildflowerhealth.io')

    // Act
    const result = discoveredSmartServerFrom(
      'https://salk.wildflowerhealth.io',
      document,
      onSecurePage
    )

    // Assert
    expect(result).toEqual(
      Either.right({
        smartServer: WildflowerServer.make({ fhirBaseUrl: 'https://salk.wildflowerhealth.io' }),
        endpoints: {
          authorizationEndpoint: 'https://salk.wildflowerhealth.io/oauth/authorize',
          tokenEndpoint: 'https://salk.wildflowerhealth.io/oauth/token',
        },
        responseIssuer: ResponseIssuerRequired.make({ issuer: 'https://salk.wildflowerhealth.io' }),
        managementEndpoint: Option.some(
          'https://authorization.wildflowerhealth.io/?iss=https%3A%2F%2Fsalk.wildflowerhealth.io'
        ),
        wildflowerAuthorizationApi: Option.some('https://salk.wildflowerhealth.io/authorization/'),
      })
    )
  })

  it('should read a plain SMART server out of a document without the Wildflower capability', () => {
    // Arrange — the SmartHealthIT demo: its base is the URL itself.
    const demo = 'https://launch.smarthealthit.org/v/r4/fhir'
    const document = plainSmartDiscoveryDocument('https://launch.smarthealthit.org')

    // Act
    const result = discoveredSmartServerFrom(demo, document, onSecurePage)

    // Assert
    expect(Either.map(result, (discovered) => discovered.smartServer)).toEqual(
      Either.right(PlainSmartServer.make({ fhirBaseUrl: demo }))
    )
  })

  it('should read a document that lists no capabilities at all as a plain SMART server', () => {
    // Arrange
    const { capabilities: _omitted, ...document } =
      wildflowerDiscoveryDocument('https://example.test')

    // Act
    const result = discoveredSmartServerFrom('https://example.test', document, onSecurePage)

    // Assert
    expect(Either.map(result, (discovered) => discovered.smartServer._tag)).toEqual(
      Either.right('PlainSmartServer')
    )
  })

  it('should read the document a Wildflower server serves as a Wildflower server', () => {
    // Arrange — the document `fhir-r4-rust` serves for this origin, as its
    // `smart_configuration_snapshot_is_up_to_date` test commits it.
    const servedDocument: unknown = JSON.parse(
      readFileSync(
        new URL(
          '../../../../../apps/host/wildflower-server/fhir-r4-rust/snapshots/smart-configuration.json',
          import.meta.url
        ),
        'utf8'
      )
    )

    // Act
    const result = discoveredSmartServerFrom(
      'https://salk.wildflowerhealth.io',
      servedDocument,
      onSecurePage
    )

    // Assert
    expect(Either.map(result, (discovered) => discovered.smartServer)).toEqual(
      Either.right(WildflowerServer.make({ fhirBaseUrl: 'https://salk.wildflowerhealth.io' }))
    )
  })

  it('should read the management page and authorization API the Wildflower server serves', () => {
    // Arrange — the committed document, as above.
    const servedDocument: unknown = JSON.parse(
      readFileSync(
        new URL(
          '../../../../../apps/host/wildflower-server/fhir-r4-rust/snapshots/smart-configuration.json',
          import.meta.url
        ),
        'utf8'
      )
    )

    // Act
    const result = discoveredSmartServerFrom(
      'https://salk.wildflowerhealth.io',
      servedDocument,
      onSecurePage
    )

    // Assert
    expect(
      Either.map(result, ({ managementEndpoint, wildflowerAuthorizationApi }) => ({
        managementEndpoint,
        wildflowerAuthorizationApi,
      }))
    ).toEqual(
      Either.right({
        managementEndpoint: Option.some(
          'https://authorization.wildflowerhealth.io/?iss=https%3A%2F%2Fsalk.wildflowerhealth.io'
        ),
        wildflowerAuthorizationApi: Option.some('https://salk.wildflowerhealth.io/authorization/'),
      })
    )
  })

  it('should hold the Wildflower server’s responses to the issuer it serves, which they must name', () => {
    // Arrange — the committed document, as above.
    const servedDocument: unknown = JSON.parse(
      readFileSync(
        new URL(
          '../../../../../apps/host/wildflower-server/fhir-r4-rust/snapshots/smart-configuration.json',
          import.meta.url
        ),
        'utf8'
      )
    )

    // Act
    const result = discoveredSmartServerFrom(
      'https://salk.wildflowerhealth.io',
      servedDocument,
      onSecurePage
    )

    // Assert
    expect(Either.map(result, (discovered) => discovered.responseIssuer)).toEqual(
      Either.right(ResponseIssuerRequired.make({ issuer: 'https://salk.wildflowerhealth.io' }))
    )
  })

  it('should keep an issuer on the FHIR base’s origin exactly as the document writes it', () => {
    fc.assert(
      fc.property(fc.constantFrom('', '/', '/fhir', '/oauth2', '/FHIR/'), (path) => {
        // Arrange — a document that does not advertise naming its issuer
        const issuer = `https://example.test${path}`
        const document = { ...plainSmartDiscoveryDocument('https://example.test'), issuer }

        // Act
        const result = discoveredSmartServerFrom(
          'https://example.test/fhir',
          document,
          onSecurePage
        )

        // Assert — compared as a string later (RFC 9207 §2.4), so never normalised
        expect(Either.map(result, (discovered) => discovered.responseIssuer)).toEqual(
          Either.right(ResponseIssuerAllowed.make({ issuer }))
        )
      }),
      { numRuns: numRunsFor({ base: 10 }) }
    )
  })

  it.each([
    { case: 'names no issuer', issuer: undefined },
    { case: 'gives its issuer as null', issuer: null },
    { case: 'names an issuer on another origin', issuer: 'https://other.example' },
    { case: 'names an issuer on another port', issuer: 'https://example.test:8443' },
    { case: 'names an issuer that is not a URL', issuer: 'example.test' },
  ])(
    'should hold responses to no issuer when a document that does not advertise naming one $case',
    ({ issuer }) => {
      // Arrange
      const { issuer: _issuer, ...withoutIssuer } =
        plainSmartDiscoveryDocument('https://example.test')
      const document = issuer === undefined ? withoutIssuer : { ...withoutIssuer, issuer }

      // Act
      const result = discoveredSmartServerFrom('https://example.test/fhir', document, onSecurePage)

      // Assert — a server's own document cannot vouch for another server's issuer
      expect(Either.map(result, (discovered) => discovered.responseIssuer)).toEqual(
        Either.right(ResponseIssuerUnbound.make({}))
      )
    }
  )

  it.each([
    { case: 'names no issuer', issuer: undefined },
    { case: 'names an issuer on another origin', issuer: 'https://other.example' },
  ])('should refuse a document that advertises naming its issuer but $case', ({ issuer }) => {
    // Arrange
    const { issuer: _issuer, ...withoutIssuer } =
      wildflowerDiscoveryDocument('https://example.test')
    const document = issuer === undefined ? withoutIssuer : { ...withoutIssuer, issuer }

    // Act
    const result = discoveredSmartServerFrom('https://example.test', document, onSecurePage)

    // Assert
    expect(result).toEqual(
      Either.left(
        new DiscoveryFailed({
          reason:
            'The server’s SMART configuration says its sign-ins name their issuer, but names ' +
            'no issuer at the server’s own address, so a sign-in there could not be completed.',
        })
      )
    )
  })

  it('should read a null where a document may advertise naming its issuer as not advertising it', () => {
    // Arrange
    const issuer = 'https://example.test'
    const document = {
      ...plainSmartDiscoveryDocument(issuer),
      issuer,
      authorization_response_iss_parameter_supported: null,
    }

    // Act
    const result = discoveredSmartServerFrom(issuer, document, onSecurePage)

    // Assert
    expect(Either.map(result, (discovered) => discovered.responseIssuer)).toEqual(
      Either.right(ResponseIssuerAllowed.make({ issuer }))
    )
  })

  it('should say a field may be of the wrong type when a document with both endpoints has one', () => {
    // Arrange
    const document = { ...plainSmartDiscoveryDocument('https://example.test'), issuer: 42 }

    // Act
    const result = discoveredSmartServerFrom('https://example.test', document, onSecurePage)

    // Assert
    expect(result).toEqual(
      Either.left(
        new DiscoveryFailed({
          reason:
            'The server’s SMART configuration is missing its authorization_endpoint or ' +
            'token_endpoint, or has a field of the wrong type.',
        })
      )
    )
  })

  it('should read no management page or authorization API from a document without them', () => {
    // Arrange
    const document = plainSmartDiscoveryDocument('https://example.test')

    // Act
    const result = discoveredSmartServerFrom('https://example.test', document, onSecurePage)

    // Assert
    expect(
      Either.map(result, ({ managementEndpoint, wildflowerAuthorizationApi }) => ({
        managementEndpoint,
        wildflowerAuthorizationApi,
      }))
    ).toEqual(
      Either.right({ managementEndpoint: Option.none(), wildflowerAuthorizationApi: Option.none() })
    )
  })

  it('should read an authorization API that is not a usable URL as none', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('/authorization/', 'http://remote.test/authorization/', 'not a url'),
        (api) => {
          // Arrange
          const document = {
            ...wildflowerDiscoveryDocument('https://example.test'),
            wildflower_authorization_api: api,
          }

          // Act
          const result = discoveredSmartServerFrom('https://example.test', document, onSecurePage)

          // Assert
          expect(Either.map(result, (discovered) => discovered.wildflowerAuthorizationApi)).toEqual(
            Either.right(Option.none())
          )
        }
      ),
      { numRuns: numRunsFor({ base: 10 }) }
    )
  })

  it('should read a Wildflower server wherever the capability sits among the others', () => {
    fc.assert(
      fc.property(fc.array(fc.string()), fc.array(fc.string()), (before, after) => {
        // Arrange
        const document = {
          ...plainSmartDiscoveryDocument('https://example.test'),
          capabilities: [...before, WILDFLOWER_SERVER_CAPABILITY, ...after],
        }

        // Act
        const result = discoveredSmartServerFrom('https://example.test', document, onSecurePage)

        // Assert
        expect(Either.map(result, (discovered) => discovered.smartServer._tag)).toEqual(
          Either.right('WildflowerServer')
        )
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('reports a document that advertises no usable endpoints', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<Record<string, unknown>>(
          {},
          { authorization_endpoint: 'https://example.test/authorize' },
          { token_endpoint: 'https://example.test/token' },
          { authorization_endpoint: 'not a url', token_endpoint: 'https://example.test/token' }
        ),
        (document) => {
          // Act
          const result = discoveredSmartServerFrom('https://example.test', document, onSecurePage)

          // Assert
          expect(Either.isLeft(result)).toBe(true)
        }
      ),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  it('reports a document whose endpoints are not strings', () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.integer(), fc.boolean(), fc.constant(null), fc.array(fc.string())),
        fc.constantFrom('authorization_endpoint', 'token_endpoint'),
        (endpoint, field) => {
          // Arrange
          const document = {
            ...wildflowerDiscoveryDocument('https://example.test'),
            [field]: endpoint,
          }

          // Act
          const result = discoveredSmartServerFrom('https://example.test', document, onSecurePage)

          // Assert
          expect(Either.isLeft(result)).toBe(true)
        }
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('reports a body that is not a JSON object at all', () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.string(), fc.integer(), fc.constant(null), fc.array(fc.jsonValue())),
        (document) => {
          // Act
          const result = discoveredSmartServerFrom('https://example.test', document, onSecurePage)

          // Assert
          expect(Either.isLeft(result)).toBe(true)
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('refuses a server that advertises PKCE without S256', () => {
    // Arrange
    const document = {
      ...wildflowerDiscoveryDocument('https://example.test'),
      code_challenge_methods_supported: ['plain'],
    }

    // Act
    const result = discoveredSmartServerFrom('https://example.test', document, onSecurePage)

    // Assert
    if (Either.isRight(result)) throw new Error('expected a plain-only server to be refused')
    expect(result.left._tag).toBe('DiscoveryFailed')
    expect(result.left.reason).toContain('S256')
  })

  it('accepts a document that says nothing about PKCE methods', () => {
    // Arrange
    const { code_challenge_methods_supported: _omitted, ...document } =
      wildflowerDiscoveryDocument('https://example.test')

    // Act
    const result = discoveredSmartServerFrom('https://example.test', document, onSecurePage)

    // Assert
    expect(Either.isRight(result)).toBe(true)
  })
})

describe('discoverSmartServer', () => {
  it('should find a Wildflower server’s configuration at its origin, its FHIR base', async () => {
    // Arrange
    const requested: string[] = []
    const fetchStub = respondingWith((url) => {
      requested.push(url)
      return jsonResponse(wildflowerDiscoveryDocument('https://salk.wildflowerhealth.io'))
    })

    // Act
    const result = await runToEither(
      discoverSmartServer('https://salk.wildflowerhealth.io'),
      discoveryServices(fetchStub)
    )

    // Assert
    expect(requested).toEqual(['https://salk.wildflowerhealth.io/.well-known/smart-configuration'])
    expect(Either.map(result, (discovered) => discovered.smartServer)).toEqual(
      Either.right(WildflowerServer.make({ fhirBaseUrl: 'https://salk.wildflowerhealth.io' }))
    )
  })

  it('should read the URL as a plain SMART server’s FHIR base when its document says so', async () => {
    // Arrange — the SmartHealthIT demo: its base is the URL itself.
    const demo = 'https://launch.smarthealthit.org/v/r4/sim/WzMsIiJd/fhir'
    const fetchStub = respondingWith(() =>
      jsonResponse(plainSmartDiscoveryDocument('https://launch.smarthealthit.org'))
    )

    // Act
    const result = await runToEither(discoverSmartServer(demo), discoveryServices(fetchStub))

    // Assert
    expect(Either.map(result, (discovered) => discovered.smartServer)).toEqual(
      Either.right(PlainSmartServer.make({ fhirBaseUrl: demo }))
    )
  })

  it('should name where it looked when there is no configuration there', async () => {
    // Arrange
    const fetchStub = respondingWith(() => new Response('not here', { status: 404 }))

    // Act
    const result = await runToEither(
      discoverSmartServer('https://nothing.test/base'),
      discoveryServices(fetchStub)
    )

    // Assert
    if (Either.isRight(result)) throw new Error('expected a 404 to be reported')
    expect(result.left.reason).toContain(
      'https://nothing.test/base/.well-known/smart-configuration'
    )
  })

  it('reports an unreachable server rather than throwing', async () => {
    // Arrange
    const fetchStub = respondingWith(() => {
      throw new TypeError('Failed to fetch')
    })

    // Act
    const result = await runToEither(
      discoverSmartServer('https://down.test'),
      discoveryServices(fetchStub)
    )

    // Assert
    if (Either.isRight(result)) throw new Error('expected an unreachable server to be reported')
    expect(result.left._tag).toBe('DiscoveryFailed')
    expect(result.left.reason).toContain('https://down.test')
  })

  it('reports a target that answers with an error status', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 400, max: 599 }), async (status) => {
        // Arrange
        const fetchStub = respondingWith(() => new Response('nope', { status }))

        // Act
        const result = await runToEither(
          discoverSmartServer('https://not-wildflower.test'),
          discoveryServices(fetchStub)
        )

        // Assert
        if (Either.isRight(result)) throw new Error('expected an error status to be reported')
        expect(result.left.reason).toContain(String(status))
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('reports a target that answers with something other than JSON', async () => {
    // Arrange
    const fetchStub = respondingWith(() => new Response('<html>hello</html>', { status: 200 }))

    // Act
    const result = await runToEither(
      discoverSmartServer('https://marketing-site.test'),
      discoveryServices(fetchStub)
    )

    // Assert
    expect(Either.isLeft(result)).toBe(true)
  })
})

describe('fetchSmartConfiguration', () => {
  const url = 'https://salk.wildflowerhealth.io/.well-known/smart-configuration'

  it('yields the document a 2xx JSON answer carries, unread', async () => {
    // Arrange
    const document = { anything: ['at', 'all'] }

    // Act
    const fetched = await Effect.runPromise(
      Effect.provide(
        fetchSmartConfiguration('https://salk.wildflowerhealth.io'),
        stubTransport(() => Promise.resolve(jsonResponse(document)))
      )
    )

    // Assert
    expect(fetched).toEqual(SmartConfigurationFetch.Document({ url, document }))
  })

  it('yields the status of an answer that is not ok', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 400, max: 599 }), async (status) => {
        // Act
        const fetched = await Effect.runPromise(
          Effect.provide(
            fetchSmartConfiguration('https://salk.wildflowerhealth.io'),
            stubTransport(() => Promise.resolve(new Response('nope', { status })))
          )
        )

        // Assert
        expect(fetched).toEqual(SmartConfigurationFetch.NotOk({ url, status }))
      }),
      { numRuns: numRunsFor({ base: 25 }) }
    )
  })

  it('says an ok answer that is not JSON is not JSON', async () => {
    // Act
    const fetched = await Effect.runPromise(
      Effect.provide(
        fetchSmartConfiguration('https://salk.wildflowerhealth.io'),
        stubTransport(() => Promise.resolve(new Response('<html>hello</html>', { status: 200 })))
      )
    )

    // Assert
    expect(fetched).toEqual(SmartConfigurationFetch.NotJson({ url }))
  })

  it('yields no response as unreachable, with the transport’s reason', async () => {
    // Act
    const fetched = await Effect.runPromise(
      Effect.provide(
        fetchSmartConfiguration('https://salk.wildflowerhealth.io'),
        stubTransport(() => Promise.reject(new TypeError('Failed to fetch')))
      )
    )

    // Assert
    expect(fetched).toEqual(SmartConfigurationFetch.Unreachable({ url, reason: 'Failed to fetch' }))
  })
})

describe('insecureTargetReason', () => {
  it('explains why a secure page cannot reach a plaintext server', () => {
    // Arrange / Act
    const reason = insecureTargetReason('http://fhir.example', onSecurePage)

    // Assert
    expect(reason).toContain('http://fhir.example')
    expect(reason).toContain('https')
  })

  it('says nothing about a loopback target, which browsers do allow', () => {
    // A desktop host's API on loopback is the published console's normal case,
    // not a downgrade — see `usableEndpointUrl`'s matching exception.
    expect(insecureTargetReason('http://127.0.0.1:8080', onSecurePage)).toBeUndefined()
    expect(insecureTargetReason('http://localhost:8080', onSecurePage)).toBeUndefined()
  })

  it('says nothing when the page itself is not secure', () => {
    // A dev server on http may talk to a plaintext server freely.
    expect(insecureTargetReason('http://fhir.example', { pageIsSecure: false })).toBeUndefined()
  })

  it('never objects to an https target', () => {
    fc.assert(
      fc.property(fc.domain(), fc.webPath(), (domain, path) => {
        // Act
        const reason = insecureTargetReason(`https://${domain}${path}`, onSecurePage)

        // Assert
        expect(reason).toBeUndefined()
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('always objects to exactly what discovery would go on to reject', () => {
    // The point of this function is to say early what `usableEndpointUrl` says
    // late, so the two must never disagree about the same target.
    fc.assert(
      fc.property(fc.domain(), fc.webPath(), (domain, path) => {
        // Arrange
        const target = `http://${domain}${path}`

        // Act
        const reason = insecureTargetReason(target, onSecurePage)

        // Assert
        expect(reason).toBeDefined()
        expect(usableEndpointUrl(target, onSecurePage)).toBeUndefined()
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

// Helpers

/**
 * Run a discovery Effect against `services` to its `Either`, so both channels
 * are assertable.
 */
const runToEither = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  services: Layer.Layer<R>
): Promise<Either.Either<A, E>> =>
  Effect.runPromise(Effect.either(Effect.provide(effect, services)))

/** What discovery runs against: `answer` behind the `HttpClient`, on a page that is secure or not. */
const discoveryServices = (
  answer: StubAnswer,
  pageIsSecure = true
): Layer.Layer<HttpClient.HttpClient | PageSecurity> =>
  Layer.mergeAll(stubTransport(answer), Layer.succeed(PageSecurity, { pageIsSecure }))

/** A stub answer built from a per-URL responder. */
const respondingWith =
  (respond: (url: string) => Response): StubAnswer =>
  (request) =>
    Promise.resolve(respond(request.url))
