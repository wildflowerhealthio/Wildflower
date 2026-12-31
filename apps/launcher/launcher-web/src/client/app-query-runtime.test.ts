import { HttpClient, HttpClientRequest, HttpClientResponse } from '@effect/platform'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import {
  RequestedRegistration,
  addCatalogApp,
  readCatalogAppStanding,
  removeCatalogApp,
  requestedRegistrationOf,
} from '@wildflowerhealthio/app-catalog-core-js/registration'
import {
  HomeScreen,
  HomeScreenText,
  launchCatalogApp,
  readHomeScreen,
  readServerSupport,
  saveHomeScreen,
  SignedInFhirBase,
  WILDFLOWER_CATALOG_SOURCE,
} from '@wildflowerhealthio/apps-core-js'
import { makeBearerAuthStateStore } from '@wildflowerhealthio/authorization-react'
import { FhirR4ResourcesHttpApiClient } from '@wildflowerhealthio/fhir-r4/clients'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Effect, FastCheck as fc, Layer, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { buildRunAuthed } from '../runtime-layer.ts'
import { apiTransport, type ApiSession } from './app-query-runtime.ts'

/**
 * Where the launcher's requests land. Only the transport is a stub: the real
 * `apiTransport` feeds the real `buildRunAuthed`, and the FHIR read goes
 * through the real typed client, so the URL each request reaches the wire with
 * is the one production sends.
 */

describe('apiTransport', () => {
  it("should address the FHIR slice's reads to the API origin's root, where FHIR is served", async () => {
    // Arrange
    const { runAuthed, recorded } = runnerOver('http://127.0.0.1:8080', undefined)

    // Act
    await runAuthed(searchPatients)

    // Assert
    expect(recorded.map((request) => request.url)).toEqual(['http://127.0.0.1:8080/Patient'])
  })

  it("should address every other slice's requests to the API origin's root", async () => {
    // Arrange
    const { runAuthed, recorded } = runnerOver('http://127.0.0.1:8080', undefined)

    // Act
    await runAuthed(getFromRoot('/authorization/clients'))

    // Assert
    expect(recorded.map((request) => request.url)).toEqual([
      'http://127.0.0.1:8080/authorization/clients',
    ])
  })

  it('should send nothing while no server is signed in to', async () => {
    // Arrange
    const { runAuthed, recorded } = runnerOver(undefined, undefined)

    // Act
    const outcome = await runAuthed(getFromRoot('/authorization/clients')).then(
      () => 'sent',
      () => 'refused'
    )

    // Assert
    expect(outcome).toBe('refused')
    expect(recorded).toEqual([])
  })

  it("should send a request to the session's server with the session's bearer", async () => {
    // Arrange — a sign-in writes the server and the bearer together.
    const session = makeBearerAuthStateStore(memoryStorage(), 'test.signed-in-server')
    session.writeSession({ serverUrl: 'https://lovelace.relay.example', bearer: 'owner-token' })
    const { runAuthed, recorded } = runnerOverSession(session)

    // Act
    await runAuthed(getFromRoot('/apps'))

    // Assert
    expect(recorded).toEqual([
      { url: 'https://lovelace.relay.example/apps', authorization: 'Bearer owner-token' },
    ])
  })

  it('should follow the session to the server a later sign-in names', async () => {
    // Arrange
    const session = makeBearerAuthStateStore(memoryStorage(), 'test.signed-in-server')
    const { runAuthed, recorded } = runnerOverSession(session)
    session.writeSession({ serverUrl: 'https://first.relay.example', bearer: 'first-token' })
    await runAuthed(getFromRoot('/apps'))

    // Act
    session.writeSession({ serverUrl: 'https://second.relay.example', bearer: 'second-token' })
    await runAuthed(getFromRoot('/apps'))

    // Assert
    expect(recorded).toEqual([
      { url: 'https://first.relay.example/apps', authorization: 'Bearer first-token' },
      { url: 'https://second.relay.example/apps', authorization: 'Bearer second-token' },
    ])
  })

  it('should carry the bearer on FHIR reads as well as on root requests', async () => {
    // Arrange
    const { runAuthed, recorded } = runnerOver('http://127.0.0.1:8080', 'owner-token')

    // Act
    await runAuthed(searchPatients)
    await runAuthed(getFromRoot('/authorization/clients'))

    // Assert
    expect(recorded.map((request) => request.authorization)).toEqual([
      'Bearer owner-token',
      'Bearer owner-token',
    ])
  })

  it("should send adding and removing a catalog app to the session's server with its bearer", async () => {
    // Arrange
    const { runAuthed, recorded } = runnerOver('https://ruth.relay.example', 'owner-token')
    const [catalogApp] = Schema.decodeUnknownSync(AppCatalog.Catalog)(
      Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
    )
    if (catalogApp === undefined) throw new Error('the bundled catalog lists no app')
    const registration = requestedRegistrationOf(catalogApp)
    if (!RequestedRegistration.$is('Requested')(registration)) {
      throw new Error('the bundled catalog’s first app asks for no registration')
    }
    const { clientMetadata } = registration
    const clientId = clientMetadata.client_id

    // Act — the stub answers none as the endpoint would; only where they went matters.
    await runAuthed(Effect.either(readCatalogAppStanding(catalogApp)))
    await runAuthed(Effect.either(addCatalogApp(clientMetadata)))
    await runAuthed(Effect.either(removeCatalogApp(clientMetadata)))

    // Assert
    expect(recorded).toEqual([
      {
        url: `https://ruth.relay.example/authorization/register/${clientId}`,
        authorization: 'Bearer owner-token',
      },
      {
        url: 'https://ruth.relay.example/authorization/register',
        authorization: 'Bearer owner-token',
      },
      {
        url: `https://ruth.relay.example/authorization/register/${clientId}`,
        authorization: 'Bearer owner-token',
      },
    ])
  })

  it("should send every home-screen read and write, and each launch, to the session's server with its bearer", async () => {
    // Arrange
    const { runAuthed, recorded } = runnerOver('https://ruth.relay.example', 'owner-token')
    const homeScreen = HomeScreen.make([])
    const storedHomeScreen = {
      id: 'home',
      versionId: '1',
      text: HomeScreenText.Readable({ homeScreen }),
      resource: { resourceType: 'Basic', id: 'home' },
    }

    // Act — the stub answers each with an empty searchset; only where they went matters.
    await runAuthed(Effect.either(readHomeScreen))
    await runAuthed(Effect.either(saveHomeScreen(Option.none(), homeScreen)))
    await runAuthed(Effect.either(saveHomeScreen(Option.some(storedHomeScreen), homeScreen)))
    await runAuthed(
      Effect.either(launchCatalogApp({ appId: 'an-app', launchUrl: 'https://app.example/launch' }))
    )
    await runAuthed(Effect.either(readServerSupport))

    // Assert
    // Each write here answers no stored resource, so the launcher reads the home screen again.
    expect(
      recorded
        .map(({ url, authorization }) => ({ url: url.split('?')[0], authorization }))
        .toSorted((left, right) => (left.url ?? '').localeCompare(right.url ?? ''))
    ).toEqual([
      {
        url: 'https://ruth.relay.example/.well-known/smart-configuration',
        authorization: 'Bearer owner-token',
      },
      { url: 'https://ruth.relay.example/$set-context', authorization: 'Bearer owner-token' },
      { url: 'https://ruth.relay.example/Basic', authorization: 'Bearer owner-token' },
      { url: 'https://ruth.relay.example/Basic', authorization: 'Bearer owner-token' },
      { url: 'https://ruth.relay.example/Basic', authorization: 'Bearer owner-token' },
      { url: 'https://ruth.relay.example/Basic', authorization: 'Bearer owner-token' },
      { url: 'https://ruth.relay.example/Basic/home', authorization: 'Bearer owner-token' },
      { url: 'https://ruth.relay.example/metadata', authorization: 'Bearer owner-token' },
    ])
  })

  it("should always send FHIR reads to the origin's root, whatever the origin", async () => {
    await fc.assert(
      fc.asyncProperty(originArb, async (origin) => {
        // Arrange
        const { runAuthed, recorded } = runnerOver(origin, undefined)

        // Act
        await runAuthed(searchPatients)

        // Assert
        expect(recorded.map((request) => request.url)).toEqual([`${origin}/Patient`])
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

// Helpers

interface RecordedRequest {
  readonly url: string
  readonly authorization: string | undefined
}

/** An in-memory stand-in for the tab's `sessionStorage`. */
const memoryStorage = (): Pick<Storage, 'getItem' | 'setItem'> => {
  const entries = new Map<string, string>()
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      entries.set(key, value)
    },
  }
}

/** A runner over a session that holds `serverUrl` and `bearer` as they are. */
const runnerOver = (
  serverUrl: string | undefined,
  bearer: string | undefined
): ReturnType<typeof runnerOverSession> =>
  runnerOverSession({ serverUrl: () => serverUrl, bearer: () => bearer })

/**
 * A runner over `session`, through a stub transport that records each request
 * and answers an empty searchset.
 */
const runnerOverSession = (
  session: ApiSession
): {
  readonly runAuthed: ReturnType<typeof buildRunAuthed>['runAuthed']
  readonly recorded: RecordedRequest[]
} => {
  const recorded: RecordedRequest[] = []
  const transport = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => {
      recorded.push({ url: request.url, authorization: request.headers['authorization'] })
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify({ resourceType: 'Bundle', type: 'searchset' }), {
            status: 200,
            headers: { 'content-type': 'application/fhir+json' },
          })
        )
      )
    })
  )
  const { runAuthed } = buildRunAuthed(
    apiTransport(transport, session),
    SignedInFhirBase.layerOf(session.serverUrl),
    Layer.empty
  )
  return { runAuthed, recorded }
}

/** A FHIR `Patient` search through the typed client — what the consent page's picker issues. */
const searchPatients = Effect.gen(function* () {
  const client = yield* FhirR4ResourcesHttpApiClient
  return yield* client.Patient.SearchByGet({ urlParams: {} })
})

/** A plain request to `path` on the root-mounted transport. */
const getFromRoot = (path: string): Effect.Effect<number, unknown, HttpClient.HttpClient> =>
  Effect.flatMap(HttpClient.HttpClient, (client) =>
    Effect.map(client.execute(HttpClientRequest.get(path)), (response) => response.status)
  )

/** An API origin: scheme, host and port, no path and no trailing slash. */
const originArb = fc
  .tuple(fc.constantFrom('http', 'https'), fc.domain(), fc.integer({ min: 1, max: 65535 }))
  .map(([scheme, host, port]) => `${scheme}://${host}:${port}`)
