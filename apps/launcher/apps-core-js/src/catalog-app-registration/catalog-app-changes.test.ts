import { HttpClient, HttpClientRequest, HttpClientResponse } from '@effect/platform'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Effect, Either, Layer, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { ClientRegistrationHttpApiClient } from '../clients/index.ts'
import type { ClientRegistration } from '../http-api-definition/index.ts'
import {
  addCatalogApp,
  CatalogAppStanding,
  readCatalogAppStanding,
  removeCatalogApp,
  standingOfStoredClient,
  startsFromItsOwnApp,
  RequestedRegistration,
  requestedRegistrationOf,
  WILDFLOWER_CATALOG_SOURCE,
} from '../index.ts'

const bundledApps = Schema.decodeUnknownSync(AppCatalog.Catalog)(
  Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
)

const appNamed = (name: string): AppCatalog.App => {
  const app = bundledApps.find((bundledApp) => bundledApp.name === name)
  if (app === undefined) throw new Error(`the bundled catalog has no ${name}`)
  return app
}

const medications = appNamed('Wildflower Medications')
const pebble = appNamed('FHIR Sync for Pebble')
const { preassignedCredentials: _medicationsCredentials, ...medicationsWithoutCredentialsFields } =
  medications
const medicationsWithoutCredentials: AppCatalog.App = {
  ...medicationsWithoutCredentialsFields,
  registrationModes: [],
}
/** Medications with credentials that list no redirect URI. */
const withoutRedirectUris: AppCatalog.App = {
  ...medications,
  preassignedCredentials: {
    clientId: 'no-redirects',
    grantTypes: ['refresh_token', 'authorization_code'],
    tokenEndpointAuthMethod: 'none',
  },
}
/** An app whose client id is URL-shaped, as trust on first use admits. */
const urlShapedClientIdApp: AppCatalog.App = {
  ...medications,
  preassignedCredentials: {
    clientId: 'https://app.example/cb',
    grantTypes: ['authorization_code'],
    tokenEndpointAuthMethod: 'none',
    redirectUris: ['https://app.example/cb'],
  },
}

/** The metadata `app`'s entry asks to be registered with; it must ask for some. */
function metadataOf(app: AppCatalog.App): ClientRegistration.ClientMetadata {
  return RequestedRegistration.$match(requestedRegistrationOf(app), {
    NoneInAdvance: () => {
      throw new Error(`${app.name} asks for no registration`)
    },
    Incomplete: () => {
      throw new Error(`${app.name}'s entry is incomplete`)
    },
    Requested: ({ clientMetadata }) => clientMetadata,
  })
}

/** Where the stub server answers: the launcher's transport sends every relative request there. */
const SERVER_ORIGIN = 'https://server.example'

/** A request the stub server saw: its method, URL and JSON body, if any. */
interface SeenRequest {
  readonly method: string
  readonly url: string
  readonly body: unknown
}

/**
 * Runs `effect` against a server answering every request with `answer`'s
 * status and JSON body (none for a `204`), and gives what it ended with and
 * every request it saw.
 */
const runAgainst = async <A, E>(
  effect: Effect.Effect<A, E, ClientRegistrationHttpApiClient>,
  answer: { readonly status: number; readonly body?: unknown }
): Promise<{
  readonly outcome: Either.Either<A, E>
  readonly requests: readonly SeenRequest[]
}> => {
  const requests: SeenRequest[] = []
  const server = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => {
      const body: unknown =
        request.body._tag === 'Uint8Array'
          ? JSON.parse(new TextDecoder().decode(request.body.body))
          : undefined
      requests.push({ method: request.method, url: request.url, body })
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          answer.body === undefined
            ? new Response(null, { status: answer.status })
            : Response.json(answer.body, { status: answer.status })
        )
      )
    }).pipe(HttpClient.mapRequest(HttpClientRequest.prependUrl(SERVER_ORIGIN)))
  )
  const outcome = await Effect.runPromise(
    effect.pipe(
      Effect.either,
      Effect.provide(ClientRegistrationHttpApiClient.layer.pipe(Layer.provide(server)))
    )
  )
  return { outcome, requests }
}

const clientInformation = (softwareId: string | undefined): Record<string, unknown> => ({
  client_id: '9769f8b274370708d0d3ebb2e3e59b7c',
  client_id_issued_at: 1_798_400_000,
  redirect_uris: ['https://medications.wildflowerhealth.io/'],
  grant_types: ['authorization_code', 'refresh_token'],
  token_endpoint_auth_method: 'none',
  client_name: 'Wildflower Medications',
  scope: 'launch openid',
  ...(softwareId === undefined ? {} : { software_id: softwareId }),
  registration_client_uri:
    'https://server.example/authorization/register/9769f8b274370708d0d3ebb2e3e59b7c',
})

/** The metadata Medications' entry asks to be registered with. */
const medicationsMetadata = metadataOf(medications)

const MEDICATIONS_CLIENT_URL = `${SERVER_ORIGIN}/authorization/register/9769f8b274370708d0d3ebb2e3e59b7c`

describe('startsFromItsOwnApp', () => {
  it('is true only for an entry whose scopes lack launch', () => {
    expect(bundledApps.filter(startsFromItsOwnApp).map(({ name }) => name)).toEqual([
      'FHIR Sync for Pebble',
    ])
    expect(startsFromItsOwnApp({ ...medications, scopes: undefined })).toBe(true)
  })
})

describe('standingOfStoredClient', () => {
  const stored = (
    softwareId: Option.Option<string>,
    whyServerKeepsIt: ClientRegistration.ClientInformation['wildflower_kept'] = Option.none()
  ): Option.Option<ClientRegistration.ClientInformation> =>
    Option.some({ software_id: softwareId, wildflower_kept: whyServerKeepsIt })

  it('reads each client the server may hold under the app’s client id', () => {
    expect([
      standingOfStoredClient(medicationsMetadata, Option.none()),
      standingOfStoredClient(medicationsMetadata, stored(Option.some(medications.id))),
      standingOfStoredClient(
        medicationsMetadata,
        stored(Option.some(medications.id), Option.some('server_defined'))
      ),
      standingOfStoredClient(medicationsMetadata, stored(Option.none())),
      standingOfStoredClient(medicationsMetadata, stored(Option.some(pebble.id))),
    ]).toEqual([
      CatalogAppStanding.NotAdded({ clientMetadata: medicationsMetadata }),
      CatalogAppStanding.Added({ clientMetadata: medicationsMetadata }),
      CatalogAppStanding.ComesWithServer(),
      CatalogAppStanding.AddedOutsideCatalog({ clientMetadata: medicationsMetadata }),
      CatalogAppStanding.HeldByAnotherApp({ softwareId: pebble.id }),
    ])
  })
})

describe('readCatalogAppStanding', () => {
  it('reads an app the server keeps a client for as coming with the server', async () => {
    const { outcome } = await runAgainst(readCatalogAppStanding(medications), {
      status: 200,
      body: { ...clientInformation(medications.id), wildflower_kept: 'server_defined' },
    })
    expect(outcome).toEqual(Either.right(CatalogAppStanding.ComesWithServer()))
  })

  it('reads the client under the app’s client id', async () => {
    const { outcome, requests } = await runAgainst(readCatalogAppStanding(medications), {
      status: 200,
      body: clientInformation(medications.id),
    })
    expect(outcome).toEqual(
      Either.right(CatalogAppStanding.Added({ clientMetadata: medicationsMetadata }))
    )
    expect(requests).toEqual([{ method: 'GET', url: MEDICATIONS_CLIENT_URL, body: undefined }])
  })

  it('reads a client with no software_id, or a null one, as added outside the catalog', async () => {
    const absent = await runAgainst(readCatalogAppStanding(medications), {
      status: 200,
      body: clientInformation(undefined),
    })
    const nulled = await runAgainst(readCatalogAppStanding(medications), {
      status: 200,
      body: { ...clientInformation(undefined), software_id: null },
    })
    expect([absent.outcome, nulled.outcome]).toEqual([
      Either.right(CatalogAppStanding.AddedOutsideCatalog({ clientMetadata: medicationsMetadata })),
      Either.right(CatalogAppStanding.AddedOutsideCatalog({ clientMetadata: medicationsMetadata })),
    ])
  })

  it('reads a stored client by its software_id alone, whatever else it lacks', async () => {
    const { outcome } = await runAgainst(readCatalogAppStanding(medications), {
      status: 200,
      body: { software_id: medications.id },
    })
    expect(outcome).toEqual(
      Either.right(CatalogAppStanding.Added({ clientMetadata: medicationsMetadata }))
    )
  })

  it.each(['.', '..'])(
    'sends nothing for a client id of %j, which would rewrite the path',
    async (clientId) => {
      const { outcome, requests } = await runAgainst(
        readCatalogAppStanding({
          ...medications,
          preassignedCredentials: {
            clientId,
            grantTypes: ['authorization_code'],
            tokenEndpointAuthMethod: 'none',
            redirectUris: ['https://app.example/cb'],
          },
        }),
        { status: 500 }
      )
      expect({ outcome, requests }).toEqual({
        outcome: Either.right(CatalogAppStanding.IncompleteEntry()),
        requests: [],
      })
    }
  )

  it('reads a 404 as not added', async () => {
    const { outcome } = await runAgainst(readCatalogAppStanding(medications), {
      status: 404,
      body: { error: 'ClientNotFound', clientId: '9769f8b274370708d0d3ebb2e3e59b7c' },
    })
    expect(outcome).toEqual(
      Either.right(CatalogAppStanding.NotAdded({ clientMetadata: medicationsMetadata }))
    )
  })

  it('fails with any other refusal, decoded', async () => {
    const insufficientScope = { error: 'InsufficientScope', missingScopes: ['wildflower/Client.r'] }
    const { outcome } = await runAgainst(readCatalogAppStanding(medications), {
      status: 403,
      body: insufficientScope,
    })
    expect(outcome).toEqual(Either.left(insufficientScope))
  })

  it('percent-encodes a client id into one path segment', async () => {
    const { requests } = await runAgainst(readCatalogAppStanding(urlShapedClientIdApp), {
      status: 404,
      body: { error: 'ClientNotFound', clientId: 'https://app.example/cb' },
    })
    expect(requests.map(({ url }) => url)).toEqual([
      `${SERVER_ORIGIN}/authorization/register/https%3A%2F%2Fapp.example%2Fcb`,
    ])
  })

  it('asks the server nothing about an app that starts from its own app, carries no credentials, or has an incomplete entry', async () => {
    const ownApp = await runAgainst(readCatalogAppStanding(pebble), { status: 500 })
    const noCredentials = await runAgainst(readCatalogAppStanding(medicationsWithoutCredentials), {
      status: 500,
    })
    const incomplete = await runAgainst(readCatalogAppStanding(withoutRedirectUris), {
      status: 500,
    })
    expect([ownApp, noCredentials, incomplete]).toEqual([
      { outcome: Either.right(CatalogAppStanding.StartsFromItsOwnApp()), requests: [] },
      { outcome: Either.right(CatalogAppStanding.ConfirmedAtFirstSignIn()), requests: [] },
      { outcome: Either.right(CatalogAppStanding.IncompleteEntry()), requests: [] },
    ])
  })
})

describe('addCatalogApp', () => {
  it.each([201, 200])('registers the app and reads it as added on a %i', async (status) => {
    const { outcome, requests } = await runAgainst(addCatalogApp(medicationsMetadata), {
      status,
      body: clientInformation(medications.id),
    })
    expect(outcome).toEqual(
      Either.right(CatalogAppStanding.Added({ clientMetadata: medicationsMetadata }))
    )
    expect(requests).toEqual([
      {
        method: 'POST',
        url: `${SERVER_ORIGIN}/authorization/register`,
        body: {
          client_id: '9769f8b274370708d0d3ebb2e3e59b7c',
          redirect_uris: ['https://medications.wildflowerhealth.io/'],
          grant_types: ['authorization_code', 'refresh_token'],
          token_endpoint_auth_method: 'none',
          client_name: 'Wildflower Medications',
          scope:
            'launch openid fhirUser system/MedicationRequest.rs system/Medication.rs system/Patient.rs',
          software_id: medications.id,
        },
      },
    ])
  })

  it.each([
    [400, { error: 'invalid_redirect_uri', error_description: 'each redirect_uri must be https' }],
    [400, { error: 'invalid_client_metadata', error_description: 'software_id differs' }],
    [403, { error: 'ServerDefinedClient', clientId: '9769f8b274370708d0d3ebb2e3e59b7c' }],
    [403, { error: 'InsufficientScope', missingScopes: ['wildflower/Client.c'] }],
  ])('fails with the server’s %i refusal, decoded, and sends it once', async (status, body) => {
    const { outcome, requests } = await runAgainst(addCatalogApp(medicationsMetadata), {
      status,
      body,
    })
    const decoded =
      'error_description' in body
        ? { ...body, error_description: Option.some(body.error_description) }
        : body
    expect(outcome).toEqual(Either.left(decoded))
    expect(requests).toHaveLength(1)
  })

  it('reads a refusal with no error_description as having none', async () => {
    const { outcome } = await runAgainst(addCatalogApp(medicationsMetadata), {
      status: 400,
      body: { error: 'invalid_client_metadata' },
    })
    expect(outcome).toEqual(
      Either.left({ error: 'invalid_client_metadata', error_description: Option.none() })
    )
  })
})

describe('removeCatalogApp', () => {
  it('deletes the client under the app’s client id', async () => {
    const { outcome, requests } = await runAgainst(removeCatalogApp(medicationsMetadata), {
      status: 204,
    })
    expect(outcome).toEqual(
      Either.right(CatalogAppStanding.NotAdded({ clientMetadata: medicationsMetadata }))
    )
    expect(requests).toEqual([{ method: 'DELETE', url: MEDICATIONS_CLIENT_URL, body: undefined }])
  })

  it('reads a client already gone as removed', async () => {
    const { outcome } = await runAgainst(removeCatalogApp(medicationsMetadata), {
      status: 404,
      body: { error: 'ClientNotFound', clientId: '9769f8b274370708d0d3ebb2e3e59b7c' },
    })
    expect(outcome).toEqual(
      Either.right(CatalogAppStanding.NotAdded({ clientMetadata: medicationsMetadata }))
    )
  })

  it.each([
    { error: 'ServerDefinedClient', clientId: '9769f8b274370708d0d3ebb2e3e59b7c' },
    { error: 'OwnClient', clientId: '9769f8b274370708d0d3ebb2e3e59b7c' },
  ])('fails with the server’s $error refusal, decoded', async (body) => {
    const { outcome } = await runAgainst(removeCatalogApp(medicationsMetadata), {
      status: 403,
      body,
    })
    expect(outcome).toEqual(Either.left(body))
  })
})

describe('a 404 that is not ClientNotFound', () => {
  it('is a failed read, not an app that isn’t added', async () => {
    const { outcome } = await runAgainst(readCatalogAppStanding(medications), {
      status: 404,
      body: { resourceType: 'OperationOutcome', issue: [] },
    })
    expect(Either.isLeft(outcome)).toBe(true)
  })
})
